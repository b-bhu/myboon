import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';

// The P&L and wallet feeds may lag a confirmed on-chain mutation. Keep the
// chain result across navigation for a short, bounded catch-up period.
type Target = { wallet: string; pool: string; address: string };
type Change = Target & { state: 'opened' | 'closed'; signature?: string };
type Update = Target & { state: 'add' | 'remove' | 'claim'; before: WalletMeteoraPosition };
type Row = Pick<WalletMeteoraPosition, 'address'> & Partial<Pick<WalletMeteoraPosition,
  'poolAddress' | 'balances' | 'unclaimedFees' | 'lowerBinId' | 'upperBinId'>>;

export const positionRefreshDelays = [2_000, 5_000, 10_000, 20_000];

// Compare decimal token amounts exactly. USD repricing and changes in
// formatting do not establish that a transaction has reached the indexer.
function compare(after: string | null | undefined, before: string | null | undefined) {
  if (!after || !before || !/^\d+(\.\d+)?$/.test(after) || !/^\d+(\.\d+)?$/.test(before)) return null;
  const [a, x = ''] = after.split('.');
  const [b, y = ''] = before.split('.');
  const scale = Math.max(x.length, y.length);
  const left = BigInt(a + x.padEnd(scale, '0'));
  const right = BigInt(b + y.padEnd(scale, '0'));
  return left > right ? 1 : left < right ? -1 : 0;
}

function reflectsUpdate(row: Row, update: Update) {
  const { before, state } = update;
  if (row.lowerBinId !== before.lowerBinId || row.upperBinId !== before.upperBinId) return false;
  const field = state === 'claim' ? 'unclaimedFees' : 'balances';
  const changes = (['x', 'y'] as const).map(side =>
    compare(row[field]?.[side].amount, before[field]?.[side].amount));
  return !changes.includes(null) && changes.includes(state === 'add' ? 1 : -1);
}

export function createPositionSync(now = Date.now) {
  const listeners = new Set<(change: Change) => void>();
  const recent = new Map<string, (Change | Update) & { until: number }>();
  function prune() {
    const time = now();
    for (const [key, change] of recent) {
      if (time >= change.until) recent.delete(key);
    }
  }

  function record(change: Change | Update) {
    prune();
    recent.set(`${change.wallet}:${change.pool}:${change.address}`, { ...change, until: now() + 120_000 });
    if (!('before' in change)) for (const listener of listeners) listener(change);
  }

  return {
    subscribe(listener: (change: Change) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    confirmed(change: Change) { record(change); },
    managed(wallet: string, position: WalletMeteoraPosition, option: Update['state'] | 'close', signature?: string) {
      const target = { wallet, pool: position.poolAddress, address: position.address };
      if (option === 'close') record({ ...target, state: 'closed', signature });
      else record({ ...target, state: option, before: position });
    },
    wasClosed(wallet: string, pool?: string, address?: string) {
      prune();
      return Array.from(recent.values()).some(change => change.wallet === wallet && change.state === 'closed'
        && (pool === undefined || pool === change.pool)
        && (address === undefined ? !!pool : address === change.address));
    },
    hasRecentChange(wallet: string) {
      prune();
      return Array.from(recent.values()).some(change => change.wallet === wallet);
    },
    reconcile<T extends Row>(wallet: string, pool: string | null, items: T[]) {
      prune();
      let pending = false;
      let updating = false;
      let visible = items;
      for (const change of recent.values()) {
        if (change.wallet !== wallet || (pool !== null && change.pool !== pool)) continue;
        const row = items.find(item => item.address === change.address &&
          (item.poolAddress === undefined || item.poolAddress === change.pool));
        if ('before' in change) {
          if (row && reflectsUpdate(row, change)) continue;
          updating = true;
        } else if (!!row === (change.state === 'opened')) continue;
        pending = true;
        // Withhold stale balances and chart until a matching update lands.
        if (row) visible = visible.filter(item => item !== row);
      }
      return { visible, pending, ...(updating && { updating }) };
    },
  };
}

export const meteoraPositionSync = createPositionSync();
