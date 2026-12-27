import {
  CollateralAssetMetadataSchema,
  CollateralEventV2Schema,
  type CollateralEventV2,
} from '@ellipsis-labs/rise';
import { isSignature } from '@solana/kit';
import { z } from 'zod';
import { asRecord } from '@myboon/shared/guards';
import type { WalletActivityEvent } from '@myboon/shared/wallet-summary';
import type { Query } from './source-history.js';

type Row = Record<string, unknown>;
const instant = z.iso.datetime({ offset: true });
const index = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const accounts = ['authority', 'owner', 'account', 'userAddress', 'walletAddress', 'wallet', 'userPubkey'];

function belongsTo(row: Row, wallet: string, trader: string) {
  return (
    accounts.every((k) => row[k] == null || row[k] === wallet) &&
    [row.traderPubkey, row.trader].every((v) => v == null || v === trader)
  );
}

// Parse each V2 record separately. The SDK's whole-page decoder drops extra
// identity evidence and a single malformed amount would suppress all siblings.
function decode(row: Row, wallet: string, trader: string): CollateralEventV2 | null {
  if (
    !belongsTo(row, wallet, trader) ||
    (row.subaccountIndex != null && row.subaccountIndex !== 0) ||
    (row.pdaIndex != null && row.pdaIndex !== 0) ||
    (row.status != null &&
      (typeof row.status !== 'string' ||
        !['confirmed', 'finalized', 'settled', 'success'].includes(row.status.toLowerCase()))) ||
    row.error != null ||
    (row.confirmed != null && row.confirmed !== true) ||
    (row.success != null && row.success !== true) ||
    (typeof row.timestamp === 'string' &&
      !/^\d+$/.test(row.timestamp) &&
      !instant.safeParse(row.timestamp).success)
  )
    return null;
  const sig = row.signature;
  const signature =
    typeof sig === 'string' &&
    /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(sig) &&
    !/^1+$/.test(sig) &&
    isSignature(sig)
      ? sig
      : undefined;
  const parsed = CollateralEventV2Schema.safeParse({ ...row, signature });
  if (!parsed.success) return null;
  const flow = parsed.data;
  if (
    !index(flow.timestamp) ||
    flow.timestamp > 8640000000000000 ||
    !index(flow.traderPdaIndex) ||
    !index(flow.traderSubaccountIndex) ||
    (flow.category === 'deposit' && flow.amount <= 0) ||
    (flow.category === 'withdrawal' && flow.amount >= 0)
  )
    return null;
  return flow;
}

async function registry(q: Query) {
  const response = await q.phoenix.fetchJson<Row>('/v1/collateral/assets');
  if (!Array.isArray(response.assets) || response.success === false) throw new Error('Missing registry');
  const scales = new Map<number, { symbol: string; decimals: number } | null>();
  for (const asset of response.assets) {
    const id = asRecord(asset)?.assetIndex;
    if (!index(id)) continue;
    const parsed = CollateralAssetMetadataSchema.safeParse(asset);
    scales.set(
      id,
      !scales.has(id) &&
        parsed.success &&
        parsed.data.decimals <= 255 &&
        /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(parsed.data.symbol)
        ? parsed.data
        : null,
    );
  }
  return scales;
}

export async function phoenixCollateral(
  q: Query,
  trader: string,
  cursor: string | undefined,
  gaps: string[],
) {
  const params = new URLSearchParams({ limit: '100', ...(cursor ? { nextCursor: cursor } : {}) });
  const page = await q.phoenix.fetchJson<Row>('/v1/users/' + q.wallet + '/collateral-history-v2?' + params);
  if (
    !Array.isArray(page.data) ||
    page.data.length > 100 ||
    typeof page.hasMore !== 'boolean' ||
    !belongsTo(page, q.wallet, trader) ||
    page.success === false
  )
    throw new Error('Invalid collateral history');

  // Compare normalized records, including the asset and optional signature.
  // A conflict permanently retires the coordinates for this response.
  const verified = new Map<string, CollateralEventV2 | null>();
  for (const raw of page.data) {
    const row = asRecord(raw);
    if (!row || !index(row.slot) || !index(row.slotIndex) || !index(row.eventIndex)) {
      gaps.push('Unverified collateral omitted');
      continue;
    }
    const id = ['collateral', row.slot, row.slotIndex, row.eventIndex].join(':');
    const flow = decode(row, q.wallet, trader);
    const prior = verified.get(id);
    if (!flow || (prior !== undefined && JSON.stringify(prior) !== JSON.stringify(flow))) {
      gaps.push('Unverified collateral omitted');
      verified.set(id, null);
    } else verified.set(id, flow);
  }
  const relevant = [...verified.entries()].filter((entry): entry is [string, CollateralEventV2] => {
    const flow = entry[1];
    return (
      !!flow &&
      flow.traderPdaIndex === 0 &&
      flow.traderSubaccountIndex === 0 &&
      (flow.category === 'deposit' || flow.category === 'withdrawal') &&
      flow.timestamp >= q.from &&
      flow.timestamp < q.to
    );
  });
  const scales = relevant.length ? await registry(q).catch(() => null) : null;
  const events: WalletActivityEvent[] = relevant.map(([executionId, flow]) => {
    const scale = scales?.get(flow.assetIndex);
    const legs =
      scale && scale.symbol === flow.symbol
        ? [{ assetKey: flow.symbol, deltaRaw: String(flow.amount), decimals: scale.decimals }]
        : [];
    if (!legs.length) gaps.push('Collateral units unavailable');
    return {
      id: ['phoenix', q.wallet, executionId].join(':'),
      at: new Date(flow.timestamp).toISOString(),
      tx: flow.signature,
      executionId,
      trade: false,
      action: 'Collateral · ' + flow.category,
      kind: 'unknown',
      legs,
      status: 'confirmed',
      venue: 'phoenix',
      sources: ['phoenix'],
    };
  });
  let next: string | null = null;
  if (page.hasMore) {
    if (typeof page.nextCursor === 'string' && page.nextCursor.trim() && page.nextCursor !== cursor)
      next = page.nextCursor;
    else gaps.push('Incomplete provider pagination');
  }
  // A failed lookup can recover by rereading this page. A successful
  // registry with no unique scale permanently leaves that event unpriced.
  return { events, next, retry: relevant.length > 0 && scales === null };
}
