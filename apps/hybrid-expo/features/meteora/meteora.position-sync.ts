import type { MeteoraPhaseTwoPreview } from './meteora.form';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';

// The P&L and wallet feeds may lag a confirmed on-chain mutation. Keep the
// chain result across navigation until indexing catches up. Suppress older
// snapshots for a bounded window after the wallet feed confirms the update.
type Target = { wallet: string; pool: string; address: string };
type Change = Target & { state: 'opened' | 'closed'; signature?: string };
type Movement = { x: string; y: string };
export type PortfolioPosition = WalletMeteoraPosition & {
  syncing?: { action: 'opened' | 'add' | 'remove' | 'claim'; reviewed?: Movement };
};
type Update = Target & { state: 'add' | 'remove' | 'claim'; before: WalletMeteoraPosition; expected?: Movement };
type Row = Pick<WalletMeteoraPosition, 'address'> & Partial<Pick<WalletMeteoraPosition,
  'poolAddress' | 'balances' | 'unclaimedFees' | 'lowerBinId' | 'upperBinId'>>;

export const positionRefreshDelays = [2_000, 5_000, 10_000, 20_000, 30_000, 60_000];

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

const catchUpMs = 120_000;
type Receipt = {
  until: number;
  provisional?: PortfolioPosition;
  verified?: WalletMeteoraPosition;
  indexed?: boolean;
};

function hasAmounts(value: Row['balances']) {
  return (['x', 'y'] as const).every(side => difference(value?.[side].amount, '0') !== null);
}

export function createPositionSync(now = Date.now) {
  const listeners = new Set<(change: Change) => void>();
  const recent = new Map<string, (Change | Update) & Receipt>();

  function accepts(row: Row, change: Update & Receipt, fromServer = false) {
    if (row === change.verified || reflectsUpdate(row, change)) return true;
    // Fee accrual can obscure a claim. If a pre-mutation balance was
    // unavailable, a token delta can never prove a deposit or withdrawal.
    // Only a new complete server observation after the catch-up window may
    // resolve those cases. Rendering held data cannot release a receipt.
    if (!fromServer || now() < change.until || row.poolAddress !== change.pool ||
        row.lowerBinId !== change.before.lowerBinId || row.upperBinId !== change.before.upperBinId ||
        !hasAmounts(row.balances)) return false;
    return change.state === 'claim' ? hasAmounts(row.unclaimedFees) : !hasAmounts(change.before.balances);
  }

  function prune() {
    const time = now();
    for (const [key, change] of recent) {
      if (time < change.until) continue;
      // A missing record is not proof of closure. Retain a non-signable
      // receipt for unresolved mutations, never stale, actionable balances.
      if (change.provisional && !change.indexed) change.verified = undefined;
      else recent.delete(key);
    }
  }

  function record(change: Change | Update, provisional?: PortfolioPosition) {
    if (!change.address || !change.wallet || !change.pool) return;
    prune();
    const key = `${change.wallet}:${change.pool}:${change.address}`;
    const prior = recent.get(key);
    // Recovery can replay a create receipt without its preview after the user
    // has already managed or closed that same account.
    if (change.state === 'opened' && prior && (prior.state !== 'opened' || prior.provisional)) return;
    recent.set(key, { ...change, provisional, until: now() + catchUpMs });
    if (!('before' in change)) for (const listener of listeners) listener(change);
  }

  return {
    subscribe(listener: (change: Change) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    confirmed(change: Change) { record(change); },
    created(target: Target & { signature?: string }, poolName: string, preview: MeteoraPhaseTwoPreview) {
      if (preview.kind !== 'position' || preview.walletAddress !== target.wallet ||
        (preview.poolState && preview.poolState.poolAddress !== target.pool)) return;
      const { minBinId, maxBinId, requiredAmountX: x, requiredAmountY: y } = preview;
      const change = { ...target, state: 'opened' as const };
      if (minBinId == null || maxBinId == null || !Number.isInteger(minBinId) ||
        !Number.isInteger(maxBinId) || maxBinId < minBinId) return record(change);
      const price = (value?: string) => value && Number.isFinite(+value) && +value > 0 ? +value : null;
      record(change, {
        address: target.address, poolAddress: target.pool, poolName,
        lowerBinId: minBinId, upperBinId: maxBinId,
        minPrice: price(preview.executableMinPrice), maxPrice: price(preview.executableMaxPrice),
        outOfRange: null, pnlUsd: null, pnlPct: null, feeTvl24hPct: null, poolUnclaimedFeesUsd: null,
        syncing: { action: 'opened', reviewed: x && y ? { x, y } : undefined },
      });
    },
    managed(wallet: string, position: WalletMeteoraPosition, option: Update['state'] | 'close', signature?: string, expected?: Movement) {
      const target = { wallet, pool: position.poolAddress, address: position.address };
      if (option === 'close') record({ ...target, state: 'closed', signature });
      else record({ ...target, state: option, before: position, expected }, {
        ...position, balances: option === 'claim' ? position.balances : undefined,
        unclaimedFees: undefined, pnlUsd: null, pnlPct: null, poolUnclaimedFeesUsd: null,
        activePrice: null, activeBinId: null, outOfRange: null,
        syncing: { action: option, reviewed: expected },
      });
    },
    wasClosed(wallet: string, pool?: string, address?: string) {
      prune();
      return Array.from(recent.values()).some(change => change.wallet === wallet && change.state === 'closed'
        && (pool === undefined || pool === change.pool)
        && (address === undefined ? !!pool : address === change.address));
    },
    missingRows(wallet: string, rows: WalletMeteoraPosition[]) {
      prune();
      const addresses = new Set(rows.map(row => row.address));
      const missing: PortfolioPosition[] = [];
      for (const change of recent.values()) {
        if (change.wallet === wallet && change.provisional && !addresses.has(change.address)) {
          missing.push(change.provisional);
        }
      }
      return missing;
    },
    needsUpdate(wallet: string, row: WalletMeteoraPosition) {
      prune();
      const change = recent.get(`${wallet}:${row.poolAddress}:${row.address}`);
      return !!change && 'before' in change && !accepts(row, change);
    },
    hasRecentChange(wallet: string) {
      prune();
      return Array.from(recent.values()).some(change => change.wallet === wallet);
    },
    // Only presentation surfaces may synthesize rows. Signing and add-mode
    // lookups continue to use reconcile() with real upstream records.
    portfolio(wallet: string, pool: string | null, items: PortfolioPosition[], fromServer = false, walletRows = items) {
      const clean = items.some(row => row.syncing) ? items.filter(row => !row.syncing) : items;
      const result = this.reconcile(wallet, pool, clean, fromServer);
      let visible = result.visible;
      let updating = false;
      for (const change of recent.values()) {
        const draft = change.provisional;
        if (!draft || change.wallet !== wallet || (pool !== null && pool !== change.pool)) continue;
        const row = clean.find(item => item.address === change.address);
        const samePosition = row && row.poolAddress === change.pool &&
          row.lowerBinId === draft.lowerBinId && row.upperBinId === draft.upperBinId;
        const matched = samePosition && hasAmounts(row.balances) &&
          (!('before' in change) || accepts(row, change, fromServer));
        if (matched) {
          if (fromServer) {
            change.verified = row;
            // A direct pool lookup is enough to display this position, but
            // cannot prove a delayed wallet feed will include it on navigation.
            if (!change.indexed) {
              if (pool === null && walletRows.includes(row)) change.indexed = true;
              change.until = now() + catchUpMs;
            }
          }
          continue;
        }
        // A claim does not burn liquidity. Keep the matching real row that
        // reconcile() stripped of unverified fees, including its active bin,
        // so the user can still manage the position while fees catch up.
        if (samePosition && change.state === 'claim' && !change.verified) {
          updating = true;
          continue;
        }
        // A lagging feed must never replace already verified data with an
        // older amount, even when opening another surface during catch-up.
        const replacement = change.verified ?? draft;
        if (!change.verified) updating = true;
        visible = [replacement, ...visible.filter(item => item.address !== change.address)];
      }
      return { visible, pending: result.pending || updating, updating };
    },
    reconcile<T extends Row>(wallet: string, pool: string | null, items: T[], fromServer = false) {
      prune();
      let pending = false;
      let updating = false;
      let visible = items;
      for (const change of recent.values()) {
        if (change.wallet !== wallet || (pool !== null && change.pool !== pool)) continue;
        const row = items.find(item => item.address === change.address &&
          (item.poolAddress === undefined || item.poolAddress === change.pool));
        if ('before' in change) {
          if (row && accepts(row, change, fromServer)) continue;
          updating = true;
        } else if (!!row === (change.state === 'opened')) continue;
        pending = true;
        // Claim does not change liquidity. Keep the position usable even when
        // freshly earned fees obscure the drop in the indexer's fee balance.
        if (row && change.state === 'claim') {
          visible = visible.map(item => item === row ? { ...row, unclaimedFees: undefined, poolUnclaimedFeesUsd: null } : item);
        } else if (row) visible = visible.filter(item => item !== row);
      }
      return { visible, pending, ...(updating && { updating }) };
    },
  };
}

export const meteoraPositionSync = createPositionSync();
