import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import { meteoraPoolPositionToWallet } from './meteora.pool-positions';
import { meteoraClient } from './meteora.client';

export async function getAllPoolPositions(pool: string, wallet: string) {
  const items = [];
  const seen = new Set<string>();
  for (let page = 1; ; page++) {
    const result = await meteoraClient.getPositions(pool, wallet, { status: 'open', page, pageSize: 100, refresh: true });
    const { data, freshness } = result;
    if (freshness.state === 'stale' || data.page !== page || (data.hasNext && !data.items.length)) {
      throw new Error('Refresh this position to continue.');
    }
    for (const row of data.items) {
      if (!row.address || seen.has(row.address)) throw new Error('Refresh this position to continue.');
      seen.add(row.address);
      if (!row.isClosed) items.push(row);
    }
    if (!data.hasNext) return { data: { ...data, items, hasNext: false }, freshness };
  }
}

export function needsPositionDetails(row: WalletMeteoraPosition) {
  return row.activeBinId == null || !row.activePrice || row.balances?.totalUsd == null
    || row.unclaimedFees?.totalUsd == null || row.balances.x.amount == null || row.balances.y.amount == null;
}

// Older wallet summaries identify positions but omit individual amounts and active bins.
// Keep the wallet's order and membership. Read once per incomplete pool, never per row.
export async function fillPositionDetails(rows: WalletMeteoraPosition[], wallet: string, signal: AbortSignal,
  refresh?: (row: WalletMeteoraPosition) => boolean) {
  const needsRead = (row: WalletMeteoraPosition) => needsPositionDetails(row) || refresh?.(row);
  const pools = [...new Set(rows.filter(needsRead).map(row => row.poolAddress))];
  if (!pools.length) return rows;
  const result = [...rows];
  async function run() {
    while (!signal.aborted && pools.length) {
      const pool = pools.shift()!;
      try {
        const { data } = await getAllPoolPositions(pool, wallet);
        const byAddress = new Map(data.items.map(item => [item.address, item]));
        rows.forEach((row, index) => {
          if (row.poolAddress !== pool || !needsRead(row)) return;
          const item = byAddress.get(row.address);
          if (!item || item.lowerBinId !== row.lowerBinId || item.upperBinId !== row.upperBinId) return;
          const fresh = meteoraPoolPositionToWallet(item, pool, row.poolName);
          result[index] = {
            ...row, activeBinId: fresh.activeBinId, activePrice: fresh.activePrice, outOfRange: fresh.outOfRange,
            balances: fresh.balances ?? row.balances, unclaimedFees: fresh.unclaimedFees ?? row.unclaimedFees,
          };
        });
      } catch {
        // Preserve the known rows. Missing details stay unavailable until a successful retry.
      }
    }
  }
  await Promise.all([run(), run()]);
  return result;
}
