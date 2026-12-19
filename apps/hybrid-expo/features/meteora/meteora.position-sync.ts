import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';

// The P&L and wallet feeds may lag a confirmed on-chain mutation. Keep the
// chain result across navigation for a short, bounded catch-up period.
type Target = { wallet: string; pool: string; address: string };
type Change = Target & { state: 'opened' | 'closed'; signature?: string };
type Movement = { x: string; y: string };
type Update = Target & { state: 'add' | 'remove' | 'claim'; before: WalletMeteoraPosition; expected?: Movement };
type Row = Pick<WalletMeteoraPosition, 'address'> & Partial<Pick<WalletMeteoraPosition,
  'poolAddress' | 'balances' | 'unclaimedFees' | 'lowerBinId' | 'upperBinId'>>;

export const positionRefreshDelays = [2_000, 5_000, 10_000, 20_000];

// Compare decimal token amounts exactly. USD repricing and changes in
// formatting do not establish that a transaction has reached the indexer.
function difference(after: string | null | undefined, before: string | null | undefined) {
  if (!after || !before || !/^\d+(\.\d+)?$/.test(after) || !/^\d+(\.\d+)?$/.test(before)) return null;
  const [a, x = ''] = after.split('.');
  const [b, y = ''] = before.split('.');
  const scale = Math.max(x.length, y.length);
  const left = BigInt(a + x.padEnd(scale, '0'));
  const right = BigInt(b + y.padEnd(scale, '0'));
  return Number(left - right) / 10 ** scale;
}

function reflectsUpdate(row: Row, update: Update) {
  const { before, state } = update;
  if (row.lowerBinId !== before.lowerBinId || row.upperBinId !== before.upperBinId) return false;
  const field = state === 'claim' ? 'unclaimedFees' : 'balances';
  // The claim can collect fees earned since the list was loaded, or only rewards.
  // A zero balance after confirmation is valid even when the list also showed zero.
  if (state === 'claim' && (['x', 'y'] as const).every(side =>
    difference(row.unclaimedFees?.[side].amount, '0') === 0)) return true;
  const [dx, dy] = (['x', 'y'] as const).map(side =>
    difference(row[field]?.[side].amount, before[field]?.[side].amount));
  if (dx == null || dy == null) return false;
  if (state === 'claim') return dx < 0 || dy < 0;
  const direction = state === 'add' ? 1 : -1;
  const price = before.activePrice;
  if (!update.expected || !price || !Number.isFinite(price) || price <= 0) {
    return direction * dx >= 0 && direction * dy >= 0 && (dx !== 0 || dy !== 0);
  }
  // An unrelated swap can move both reserves in opposite directions. At a
  // single reference price, require the change to be closer to the reviewed
  // deposit/withdrawal than to no change. Never use this for signing.
  const expected = Number(update.expected.x) * price + Number(update.expected.y);
  const movement = direction * (dx * price + dy);
  return expected > 0 && Math.abs(movement - expected) < Math.abs(movement);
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
    managed(wallet: string, position: WalletMeteoraPosition, option: Update['state'] | 'close', signature?: string, expected?: Movement) {
      const target = { wallet, pool: position.poolAddress, address: position.address };
      if (option === 'close') record({ ...target, state: 'closed', signature });
      else record({ ...target, state: option, before: position, expected });
    },
    wasClosed(wallet: string, pool?: string, address?: string) {
      prune();
      return Array.from(recent.values()).some(change => change.wallet === wallet && change.state === 'closed'
        && (pool === undefined || pool === change.pool)
        && (address === undefined ? !!pool : address === change.address));
    },
    needsUpdate(wallet: string, row: WalletMeteoraPosition) {
      prune();
      const change = recent.get(`${wallet}:${row.poolAddress}:${row.address}`);
      return !!change && 'before' in change && !reflectsUpdate(row, change);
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
        // Claim does not change liquidity. Keep the position usable even when
        // freshly earned fees obscure the drop in the indexer's fee balance.
        if (row && change.state === 'claim') {
          visible = visible.map(item => item === row ? { ...row, unclaimedFees: undefined } : item);
        } else if (row) visible = visible.filter(item => item !== row);
      }
      return { visible, pending, ...(updating && { updating }) };
    },
  };
}

export const meteoraPositionSync = createPositionSync();
