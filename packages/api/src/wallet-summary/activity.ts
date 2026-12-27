import type { WalletActivityEvent as Event, WalletLeg } from '@myboon/shared/wallet-summary';
import { MeteoraDataApiClient } from '@myboon/shared/meteora/data-api';
import { DEFAULT_PACIFICA_API_BASE } from '../pacifica/client.js';
import { DATA_API_V2_HOST } from '../polymarket/read/data-api-v2.js';
import { COINGECKO_ATTRIBUTION } from '../coingecko/helpers.js';
import { validMint } from '../coingecko/market-reads.js';
import { readLedger, mergeEvents } from './wallet-history.js';
import { asset, native, trader } from './value-history.js';
import { helius, json, iso, type Query } from './source-history.js';
import { phoenixCollateral } from './phoenix-collateral.js';

type Row = Record<string, any>;
type PhoenixStream = 'cash' | 'trades';
type Cursor = {
  history?: string | null;
  transfers?: string | null;
  trades?: string | null;
  cash?: string | null;
  checkpoints?: Partial<Record<PhoenixStream, { page: number; token: string }>>;
  gaps?: string[];
  pool?: number;
  page?: number;
  position?: number;
  index?: number;
};
const client = new MeteoraDataApiClient();
const id = (v: unknown) =>
  (typeof v === 'string' && v.trim()) || (Number.isSafeInteger(v) && String(v)) || undefined;
function leg(assetKey: string, value: unknown, scale?: number, negative = false): WalletLeg | null {
  if (
    (typeof value !== 'string' && typeof value !== 'number') ||
    !/^-?\d{1,60}(\.\d{1,36})?$/.test(String(value))
  )
    return null;
  const [whole, frac = ''] = String(value).replace('-', '').split('.');
  const decimals = scale ?? frac.length;
  if (!Number.isInteger(decimals) || decimals < frac.length || decimals > 255) return null;
  const amount = BigInt(whole + frac.padEnd(decimals, '0'));
  if (!amount || (typeof value === 'number' && amount > BigInt(Number.MAX_SAFE_INTEGER))) return null;
  return { assetKey, deltaRaw: (negative || String(value).startsWith('-') ? '-' : '') + amount, decimals };
}
const time = (r: Row) => Number(r.timestamp ?? r.created_at ?? r.blockTime);
function stamp(r: Row) {
  const t = time(r);
  return Number.isSafeInteger(t) ? (t < 1e11 ? t * 1000 : t) : Date.parse(r.timestamp);
}
function owner(r: Row, wallet: string) {
  return [r.authority, r.owner, r.account, r.userAddress, r.walletAddress, r.wallet].every(
    (x) => !x || x === wallet,
  );
}
function pagination(p: Row, prior: string | undefined | null, gaps: string[]) {
  const meta = p.pagination ?? p;
  const next = id(meta.next_cursor ?? meta.nextCursor);
  if (meta.has_more === false || meta.hasMore === false) return null;
  if (!next || next === prior) {
    gaps.push('Incomplete provider pagination');
    return null;
  }
  return next;
}

// Helius history returns integer lamports, unlike balanceChanges.amount.
// Its documented fractional SOL example is valid only down to whole lamports.
function historyFeeLamports(value: unknown): bigint | null {
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value)) return value >= 0 ? BigInt(value) : null;
    if (!(value >= 1e-9 && value < 1)) return null;
    // JS stringifies small numbers such as one lamport as 1e-9. Expand
    // that decimal exactly, without accepting exponents in provider strings.
    const [digits, exponent] = String(value).split('e-');
    value = exponent ? '0.' + '0'.repeat(Number(exponent) - 1) + digits.replace('.', '') : digits;
  }
  if (typeof value !== 'string' || value.length > 64) return null;
  if (/^\d+$/.test(value)) {
    const lamports = BigInt(value);
    return lamports <= 0xffff_ffff_ffff_ffffn ? lamports : null;
  }
  const fraction = /^0+\.(\d{1,9})0*$/.exec(value);
  return fraction ? BigInt(fraction[1].padEnd(9, '0')) : null;
}

export function spotEvents(
  r: Row,
  wallet: string,
  transfer: boolean,
  gaps: string[],
  feeEvidence?: Map<string, bigint | null>,
): Event[] {
  const tx = id(r.signature);
  if (
    !tx ||
    !owner(r, wallet) ||
    !Number.isFinite(stamp(r)) ||
    r.error != null ||
    r.status === 'failed' ||
    (!transfer && r.error !== null)
  )
    return [];
  const base = { at: iso(stamp(r)), tx, sources: ['Helius'], venue: 'Solana', status: 'confirmed' as const };
  if (transfer) {
    const outgoing = r.direction === 'out' || r.direction === 'sent';
    if (
      (!outgoing && !['in', 'received'].includes(r.direction)) ||
      !validMint(r.mint) ||
      !/^\d+$/.test(r.amountRaw) ||
      typeof r.amountRaw !== 'string' ||
      !Number.isInteger(r.decimals) ||
      r.decimals < 0 ||
      r.decimals > 255 ||
      ((outgoing ? r.from : r.to) && (outgoing ? r.from : r.to) !== wallet)
    )
      return [];
    const key = asset(r.mint),
      amount = (outgoing ? '-' : '') + r.amountRaw;
    const evidence = id(r.transferId ?? r.instructionIndex ?? r.ixIndex) ?? [r.from, r.to].join(':');
    return [
      {
        ...base,
        id: [tx, 'transfer', key, amount, evidence].join(':'),
        kind: 'transfer',
        legs: [{ assetKey: key, deltaRaw: amount, decimals: r.decimals }],
      },
    ];
  }
  const events: Event[] = [];
  const legs: WalletLeg[] = [];
  for (const c of Array.isArray(r.balanceChanges) ? r.balanceChanges : []) {
    const l =
      validMint(c.mint) &&
      owner(c, wallet) &&
      Number.isInteger(c.decimals) &&
      leg(asset(c.mint), c.amount, c.decimals);
    if (l) legs.push(l);
    else gaps.push('Missing exact balance changes');
  }
  if (legs.length) events.push({ ...base, id: tx + ':net', kind: 'unknown', legs });
  else gaps.push('Incomplete balance changes');
  if (r.feePayer) {
    const feeId = tx + ':fee';
    const lamports = r.feePayer === wallet ? historyFeeLamports(r.fee) : 0n;
    const prior = feeEvidence?.get(feeId);
    // Once observations disagree, no later duplicate can restore the charge.
    const agreed = prior === undefined || prior === lamports ? lamports : null;
    feeEvidence?.set(feeId, agreed);
    if (agreed === null) gaps.push('Network fee unavailable');
    else if (agreed > 0n) {
      const fee = { assetKey: asset(native), deltaRaw: String(-agreed), decimals: 9 };
      events.push({ ...base, id: feeId, kind: 'fee', legs: [fee] });
    }
  }
  return events;
}
async function spot(q: Query, pos: Cursor, gaps: string[]) {
  const rows: Event[] = [];
  const feeEvidence = new Map<string, bigint | null>();
  const next: Cursor = {};
  for (const key of ['history', 'transfers'] as const) {
    const cursor = pos[key];
    next[key] = null;
    if (cursor === null) continue;
    const data = await helius(q, key, {
      limit: '100',
      ...(cursor ? { cursor } : {}),
      ...(key === 'history' ? { tokenAccounts: 'balanceChanged' } : {}),
    });
    if (!Array.isArray(data.data)) throw new Error();
    for (const r of data.data) {
      const parsed = spotEvents(r, q.wallet, key === 'transfers', gaps, feeEvidence);
      if (!parsed.length) gaps.push('Unverified changes omitted');
      rows.push(...parsed);
    }
    if (!data.data.length || data.data.some((r: Row) => stamp(r) >= q.from))
      next[key] = pagination(data, cursor, gaps);
  }
  const ledger = q.io.coingecko
    ? await readLedger({ solana: q.wallet, from: iso(q.from), to: iso(q.to) }, q.io.coingecko).catch(
        () => null,
      )
    : null;
  if (!ledger) gaps.push('Trade labels unavailable');
  else
    gaps.push(
      ...ledger.gaps.filter(
        (g) => !g.startsWith('Chain') && !g.startsWith('Venue') && !g.startsWith('Transfers without'),
      ),
    );
  const evidence = (ledger?.events ?? []).flatMap((e) =>
    e.tx && (e.kind === 'swap' || e.kind === 'transfer') ? [{ ...e, tx: e.tx, kind: e.kind }] : [],
  );
  const verified = mergeEvents(rows, evidence).filter(
    (e) => e.status === 'confirmed' && (e.kind !== 'fee' || feeEvidence.get(e.id) !== null),
  );
  const events = verified.filter(
    (e) =>
      !e.id.endsWith(':net') ||
      !verified.some(
        (t) =>
          t.tx === e.tx &&
          t.kind === 'transfer' &&
          t !== e &&
          e.legs.length === 1 &&
          t.legs[0].assetKey === e.legs[0].assetKey &&
          t.legs[0].deltaRaw === e.legs[0].deltaRaw &&
          t.legs[0].decimals === e.legs[0].decimals,
      ),
  );
  return { events, next: next.history || next.transfers ? next : null };
}

export function venueEvent(q: Query, r: Row, key?: string): Event | null {
  const { source, wallet } = q;
  const t = stamp(r);
  if (
    !Number.isFinite(t) ||
    r.confirmed === false ||
    r.success === false ||
    ['pending', 'failed', 'requested'].includes(String(r.status).toLowerCase())
  )
    return null;
  let executionId: string | undefined,
    action = '',
    trade = false,
    kind: Event['kind'] = 'unknown';
  let change: WalletLeg | null = null;
  const tx = id(r.signature ?? r.txSignature ?? r.transaction_hash);
  if (source === 'polymarket') {
    if ((r.proxy_wallet ?? r.user)?.toLowerCase() !== wallet.toLowerCase() || !id(r.type)) return null;
    executionId =
      id(r.id ?? r.activity_id ?? r.trade_id) ?? (tx && id(r.log_index) ? tx + ':' + r.log_index : undefined);
    trade = r.type === 'TRADE';
    action = r.type + (r.side ? ' · ' + r.side : '');
    if (r.type === 'REWARD' || r.type === 'YIELD') kind = 'reward';
    if (trade && id(r.asset ?? r.asset_id) && ['BUY', 'SELL'].includes(r.side))
      change = leg('Outcome ' + (r.asset ?? r.asset_id), r.size, undefined, r.side === 'SELL');
    if (kind === 'reward') change = leg('pUSD', r.usdc_size ?? r.size);
  } else {
    if (!owner(r, wallet)) return null;
    if (source === 'pacifica') {
      if (!['fulfill_maker', 'fulfill_taker'].includes(r.event_type)) return null;
      executionId = id(r.history_id);
      action = 'Trade · ' + r.symbol;
      trade = true;
      if (['open_long', 'close_short', 'open_short', 'close_long', 'bid', 'ask'].includes(r.side))
        change = leg(
          r.symbol + ' perp',
          r.amount,
          undefined,
          ['open_short', 'close_long', 'ask'].includes(r.side),
        );
    } else if (source === 'phoenix') {
      if (
        !key ||
        [r.traderPubkey, r.trader].some((v) => v && v !== key) ||
        Number(r.subaccountIndex ?? r.traderSubaccountIndex ?? 0) !== 0
      )
        return null;
      executionId = id(r.fillId);
      action = 'Trade · ' + (r.marketSymbol ?? r.symbol ?? 'Phoenix');
      trade = true;
      if (['buy', 'sell', 'bid', 'ask'].includes(r.side))
        change = leg(
          (r.marketSymbol ?? r.symbol) + ' perp',
          r.baseAmount ?? r.size,
          undefined,
          ['sell', 'ask'].includes(r.side),
        );
    } else if (source === 'meteora') {
      if (!tx || !id(r.instructionIndex) || !r.positionAddress || !r.eventType || r.eventType === 'unknown')
        return null;
      executionId = [r.positionAddress, tx, r.instructionIndex, r.eventId ?? r.eventType].join(':');
      action = r.eventType === 'claim' ? 'Claim LP fees' : 'Liquidity · ' + r.eventType;
    }
  }
  if (!executionId) return null;
  return {
    id: [source, wallet, executionId].join(':'),
    at: iso(t),
    tx,
    executionId,
    trade,
    action,
    kind,
    legs: change ? [change] : [],
    status: 'confirmed',
    venue: source,
    sources: [source],
  };
}

async function meteora(q: Query, pos: Cursor, gaps: string[]) {
  const { page = 1, pool = 0, index = 0, position = 1 } = pos;
  const data = await json(
    q,
    'https://dlmm.datapi.meteora.ag/portfolio?user=' + q.wallet + '&page=' + page + '&page_size=50',
  );
  const events: Event[] = [];
  if (!Array.isArray(data.pools)) throw new Error();
  const poolAddress = data.pools[pool]?.poolAddress;
  if (!poolAddress) {
    if (data.hasNext) gaps.push('Missing pool page');
    return { events, next: null };
  }
  const list = await client.getPositions(poolAddress, q.wallet, {
    status: 'all',
    page: position,
    pageSize: 50,
    signal: q.signal,
  });
  const items = list.data.items.slice(index, index + 3);
  for (const item of items) {
    if (
      (item.closedAt && Date.parse(item.closedAt) < q.from) ||
      (item.createdAt && Date.parse(item.createdAt) >= q.to)
    )
      continue;
    const ledger = await client.getPositionLedger(item.address);
    if (ledger.data.coverage !== 'complete') gaps.push('Incomplete LP history');
    for (const r of ledger.data.events) {
      const e =
        r.walletAddress === q.wallet &&
        r.poolAddress === poolAddress &&
        r.positionAddress === item.address &&
        venueEvent(q, r);
      if (e) {
        for (const [mint, amount] of [
          [r.mintX, r.amountX],
          [r.mintY, r.amountY],
        ])
          if (mint && validMint(mint)) {
            const change = leg(asset(mint), amount, undefined, r.eventType === 'add');
            if (change) e.legs.push(change);
          }
        events.push(e);
      } else gaps.push('Unverified LP action omitted');
    }
  }
  const next =
    index + items.length < list.data.items.length
      ? { ...pos, index: index + items.length }
      : list.data.hasNext
        ? { page, pool, position: position + 1 }
        : pool + 1 < data.pools.length
          ? { page, pool: pool + 1 }
          : data.hasNext
            ? { page: page + 1 }
            : null;
  return { events, next };
}

async function trades(q: Query, key: string | undefined, prior: string | undefined, gaps: string[]) {
  const events: Event[] = [];
  const params = new URLSearchParams({ limit: '100', ...(prior ? { cursor: prior } : {}) });
  const page = key
    ? await q.phoenix.fetchJson<Row>('/trader/' + q.wallet + '/trades-history?pdaIndex=0&' + params)
    : q.source === 'pacifica'
      ? await json(
          q,
          DEFAULT_PACIFICA_API_BASE +
            '/trades/history?account=' +
            q.wallet +
            '&start_time=' +
            q.from +
            '&end_time=' +
            (q.to - 1) +
            '&' +
            params,
        )
      : await json(q, DATA_API_V2_HOST + '/v2/activity?user=' + q.wallet + '&' + params);
  if (!Array.isArray(page.data) || page.success === false) throw new Error();
  for (const r of page.data) {
    const event = venueEvent(q, r, key);
    if (event) events.push(event);
    else gaps.push('Unverified events omitted');
  }
  const next = !page.data.length || page.data.some((r: Row) => stamp(r) >= q.from)
    ? pagination(page, prior, gaps) : null;
  return { events, next };
}

async function venue(q: Query, pos: Cursor, gaps: string[]) {
  const key = q.source === 'phoenix' ? await trader(q) : undefined;
  const events: Event[] = [];
  const next: Cursor = { ...pos };
  const streams = key ? ['trades', 'cash'] as const : ['trades'] as const;
  // Wallet merges the events but replaces the coverage on every page.
  // Preserve gaps from completed reads, never the transient failure of a
  // stream whose offset is still pending or the "More history" notice.
  const permanent = new Set(pos.gaps);
  gaps.push(...permanent);
  let failed = false;
  for (const stream of streams) {
    const prior = pos[stream];
    if (prior === null) continue;
    const notes: string[] = [];
    try {
      const page = stream === 'cash' && key
        ? await phoenixCollateral(q, key, prior, notes)
        : await trades(q, key, prior, notes);
      events.push(...page.events);
      if ('retry' in page && page.retry) {
        failed = true;
        continue;
      }
      next[stream] = page.next;
      if (key && page.next) {
        // Keep one checkpoint at pages 1, 2, 4, 8... to catch longer
        // cycles independently for each stream, in constant space.
        const priorCheck = pos.checkpoints?.[stream];
        if (page.next === priorCheck?.token) {
          notes.push('Incomplete provider pagination');
          next[stream] = null;
        } else {
          const count = (priorCheck?.page ?? 0) + 1;
          const token = !priorCheck || Number.isInteger(Math.log2(count)) ? page.next : priorCheck.token;
          next.checkpoints = { ...next.checkpoints, [stream]: { page: count, token } };
        }
      }
      if (key) for (const gap of notes) permanent.add(gap);
    } catch {
      failed = true;
      gaps.push('Source unavailable. Retry later.');
    } finally {
      gaps.push(...notes);
    }
  }
  if (permanent.size) next.gaps = [...permanent];
  // Keep an interrupted stream at its previous offset while the other can
  // advance. Otherwise let Retry repeat this page, without issuing a new cursor.
  const advanced = streams.some((stream) => next[stream] && next[stream] !== pos[stream]);
  if (failed && !events.length && !advanced) throw new Error('Source unavailable');
  return { events, next: advanced ? next : null };
}

export async function readActivity(q: Query, cursor?: string) {
  const pos: Cursor = cursor ? JSON.parse(cursor) : {};
  const gaps: string[] = [];
  const result = await (q.source === 'spot' ? spot : q.source === 'meteora' ? meteora : venue)(q, pos, gaps);
  const events = [
    ...new Map(
      result.events
        .filter((e) => Date.parse(e.at) >= q.from && Date.parse(e.at) < q.to)
        .map((e) => [e.id, e]),
    ).values(),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id));
  if (result.next) gaps.push('More history available');
  return {
    events,
    gaps: [...new Set(gaps)],
    nextCursor: result.next ? JSON.stringify(result.next) : null,
    attribution: q.source === 'spot' && q.io.coingecko ? COINGECKO_ATTRIBUTION : undefined,
    coverage: gaps.length ? ('partial' as const) : ('complete' as const),
  };
}
