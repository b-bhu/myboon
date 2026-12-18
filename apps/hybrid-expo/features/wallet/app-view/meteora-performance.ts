import type {
  LedgerFeeEvidence, LedgerMark, PositionLedger, PositionLedgerEvent, PositionLedgerInput,
} from '@myboon/shared/meteora';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';

export type PositionReference = {
  wallet: string;
  pool: string;
  address: string;
  state: 'opened' | 'closed';
  signature?: string;
};

type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};

function reference(value: PositionReference): PositionReference {
  const { wallet, pool, address, state } = value;
  return { wallet, pool, address, state, ...(state === 'closed' && value.signature ? { signature: value.signature } : {}) };
}

export function createPositionHistory(storage: Storage) {
  const key = (wallet: string) => 'meteora.history.v1.' + wallet;
  const subscribers = new Set<(wallet: string) => void>();
  let queue = Promise.resolve();
  async function list(wallet: string): Promise<PositionReference[]> {
    const raw = await storage.getItem(key(wallet));
    if (!raw) return [];
    const items: unknown = JSON.parse(raw);
    if (!Array.isArray(items)) throw new Error('Could not read position references.');
    return items.filter(row => row && row.wallet === wallet &&
      typeof row.pool === 'string' && row.pool && typeof row.address === 'string' && row.address &&
      (row.state === 'opened' || (row.state === 'closed' && typeof row.signature === 'string' && row.signature)))
      .map(reference);
  }
  return {
    async list(wallet: string) { await queue; return list(wallet); },
    subscribe(callback: (wallet: string) => void) {
      subscribers.add(callback);
      return () => { subscribers.delete(callback); };
    },
    record(item: PositionReference) {
      if (!item.wallet || !item.pool || !item.address || (item.state === 'closed' && !item.signature)) return queue;
      const update = queue.then(async () => {
        const records = await list(item.wallet);
        const same = (row: PositionReference) => row.pool === item.pool && row.address === item.address;
        const previous = records.find(same);
        if (previous && (previous.state === 'closed' || item.state === 'opened')) return;
        const next = [reference(item), ...records.filter(row => !same(row))];
        await storage.setItem(key(item.wallet), JSON.stringify(next));
        subscribers.forEach(callback => callback(item.wallet));
      });
      queue = update.catch(() => {});
      return update;
    },
  };
}

export function performanceInput(
  ref: PositionReference, ledger: PositionLedger, feeEvidence: LedgerFeeEvidence[],
  position: WalletMeteoraPosition | undefined, mints: [string, string] | undefined, at: number,
): PositionLedgerInput {
  const events = ledger.events.map(e => e.eventType === 'reward' ? e : {
    ...e, mintX: e.mintX ?? mints?.[0] ?? null, mintY: e.mintY ?? mints?.[1] ?? null,
  });
  const marks: LedgerMark[] = [];
  function mark(mint: string | null, time: number | null, units: string | null, usd: string | number | null) {
    if (!mint || time === null || usd == null || !units || !(Number(units) > 0)) return;
    const price = Number(usd) / Number(units);
    if (Number.isFinite(price) && price > 0) marks.push({ mint, blockTime: time, usd: String(price) });
  }
  for (const e of events) {
    if (e.walletAddress !== ref.wallet || e.poolAddress !== ref.pool || e.positionAddress !== ref.address) continue;
    mark(e.mintX, e.blockTime, e.amountX, e.amountXUsd);
    mark(e.mintY, e.blockTime, e.amountY, e.amountYUsd);
  }
  const current = ref.state === 'opened' && position?.address === ref.address && position.poolAddress === ref.pool
    ? position : undefined;
  if (current?.balances && mints && !events.some(event => event.blockTime === at)) {
    mark(mints[0], at, current.balances.x.amount, current.balances.x.usd);
    mark(mints[1], at, current.balances.y.amount, current.balances.y.usd);
  }
  const closeIndexed = events.some(e => e.eventType === 'close' && e.signature === ref.signature);
  const pendingClose = ref.state === 'closed' && !closeIndexed;
  return {
    events, coverage: pendingClose ? 'partial' : ledger.coverage, marks, feeEvidence,
    wallet: ref.wallet, pool: ref.pool, position: ref.address,
    remaining: current ? {
      principalUsd: current.balances?.totalUsd == null ? null : String(current.balances.totalUsd),
      unclaimedUsd: current.unclaimedFees?.totalUsd == null ? null : String(current.unclaimedFees.totalUsd),
      blockTime: at,
    } : ref.state === 'closed' ? { principalUsd: '0', unclaimedUsd: '0', blockTime: at } : null,
  };
}

export function performanceStatus(ref: PositionReference, events: PositionLedgerEvent[], live: boolean) {
  if (ref.state === 'closed' || events.some(e => e.eventType === 'close' && e.walletAddress === ref.wallet &&
    e.poolAddress === ref.pool && e.positionAddress === ref.address && !!e.signature)) return 'Closed';
  return live ? 'Open' : 'Status unavailable';
}

/** A complete signature walk must reach creation and explain every successful
 * transaction that mentioned the position, including its most recent one. */
export function verifiedCoverage(ledger: PositionLedger, signatures: string[] | null,
  creation: string | null): PositionLedger['coverage'] {
  if (!signatures || !signatures.length || !creation || signatures.at(-1) !== creation ||
      ledger.coverage === 'partial') return ledger.coverage;
  const indexed = new Set(ledger.events.map(event => event.signature));
  if (indexed.size !== signatures.length || signatures.some(signature => !indexed.has(signature))) return 'partial';
  return 'complete';
}
