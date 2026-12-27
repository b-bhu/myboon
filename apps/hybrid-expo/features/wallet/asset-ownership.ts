import type {
  Holding,
  WalletHoldings,
  WalletSummary,
  WalletMeteoraPosition,
} from '@myboon/shared/wallet-summary';
import { phoenixCash } from './phoenix-cash';
import type { MeteoraPoolMeta } from './app-view/meteora-positions-view';
import type { WalletProtocolId } from './wallet.types';

export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export type Contribution = {
  id: WalletProtocolId;
  quantityRaw: string;
  availableRaw: string | null;
  usd: number | null;
  position?: WalletMeteoraPosition;
};
export type Asset = {
  item: Holding;
  sources: Contribution[];
  wallet?: Holding;
  partial: boolean;
};
export function atomic(value: string | null, decimals: number) {
  if (!value || !/^\d+(\.\d+)?$/.test(value) || !Number.isInteger(decimals) || decimals < 0 || decimals > 255)
    return null;
  const [whole, frac = ''] = value.split('.');
  if (/[1-9]/.test(frac.slice(decimals))) return null;
  return BigInt(whole + frac.slice(0, decimals).padEnd(decimals, '0')).toString();
}
export function units(raw: string, decimals: number) {
  const digits = raw.padStart(decimals + 1, '0');
  return decimals
    ? (digits.slice(0, -decimals) + '.' + digits.slice(-decimals)).replace(/0+$/, '').replace(/\.$/, '')
    : digits;
}
function synthetic(mint: string, symbol: string | null, decimals: number): Holding {
  return {
    assetKey: mint === 'pUSD' ? 'polygon:polymarket:pUSD' : 'solana:spl:' + mint,
    kind: 'spl',
    mint,
    symbol,
    decimals,
    quantityRaw: '0',
    valueUsd: null,
    priceUsd: null,
    move24hPct: null,
    quoteAt: null,
    freshness: 'missing',
    source: 'Protocol',
  };
}
const close = (a: number, b: number) => Math.abs(a - b) < 0.000001;
// Keys are the original rows of this exact snapshot. A display mark must
// never change token identity, transferable units or the input to an action.
export function spotProjection(spot: WalletSummary['apps']['spot'] | undefined, holdings: WalletHoldings | null) {
  // The summary owns Helius valuation. The detail read can price the
  // same inventory at another instant. Match by unique mint and exact units before
  // preferring summary marks, never scale unrelated quotes to fit the total.
  const tokens = spot?.status === 'ok' ? spot.summary?.tokens : undefined;
  const byMint = new Map(tokens?.map((token) => [token.mint, token]));
  const matched =
    !!tokens &&
    !!holdings &&
    tokens.length === holdings.items.length &&
    byMint.size === tokens.length &&
    new Set(holdings.items.map((item) => item.mint)).size === tokens.length &&
    holdings.items.every((item) => {
      const token = byMint.get(item.mint);
      return (
        token?.balance != null &&
        Number.isFinite(token.balance) &&
        atomic(String(token.balance), item.decimals) === item.quantityRaw
      );
    });
  let marked = 0;
  const values = new Map<Holding, string | null>();
  const seen = new Set<string>();
  for (const item of holdings?.items ?? []) {
    if (
      seen.has(item.assetKey) ||
      item.assetKey !== 'solana:' + item.kind + ':' + item.mint ||
      !/^\d+$/.test(item.quantityRaw)
    )
      continue;
    // A positions read can outlive its summary. Keep units, but never add
    // stale Spot marks to an allocation that excludes Spot equity.
    seen.add(item.assetKey);
    const mark = matched ? byMint.get(item.mint)?.valueUsd : item.valueUsd;
    const usd =
      spot?.status === 'ok' && spot.valueUsd != null && mark != null && Number.isFinite(+mark)
        ? +mark
        : null;
    marked += usd ?? 0;
    values.set(item, usd === null ? null : String(usd));
  }
  const mismatch = spot?.status === 'ok' && (!holdings || !close(marked, spot.valueUsd ?? 0));
  if (mismatch) {
    for (const item of values.keys()) values.set(item, null);
  }
  return { values, mismatch };
}

export function assetOwnership(
  summary: WalletSummary,
  holdings: WalletHoldings | null,
  positions: WalletMeteoraPosition[] | null,
  meta: ReadonlyMap<string, MeteoraPoolMeta>,
  truncated = false,
  stale: ReadonlySet<WalletProtocolId> = new Set(),
) {
  const assets = new Map<string, Asset>();
  const residuals: { id: WalletProtocolId; usd: number | null; reason: string }[] = [];
  const apps = summary.apps;
  function add(item: Holding, source: Contribution) {
    const key = item.assetKey;
    const row: Asset = assets.get(key) ?? {
      item: { ...item, quantityRaw: '0', valueUsd: null },
      sources: [],
      partial: stale.has(source.id),
    };
    if (item.decimals !== row.item.decimals) return false;
    if (source.id === 'spot') row.wallet = item;
    row.sources.push(source);
    row.item.quantityRaw = (BigInt(row.item.quantityRaw) + BigInt(source.quantityRaw)).toString();
    if (source.usd !== null) row.item.valueUsd = String(Number(row.item.valueUsd) + source.usd);
    else row.partial = true;
    assets.set(key, row);
    return true;
  }
  const { values, mismatch } = spotProjection(apps.spot, holdings);
  const partial = apps.spot.status === 'ok' && (mismatch || holdings?.partial);
  for (const [item, value] of values) {
    add(item, {
      id: 'spot',
      quantityRaw: item.quantityRaw,
      availableRaw: mismatch || stale.has('spot') || apps.spot.status !== 'ok' ? null : item.quantityRaw,
      usd: value === null ? null : Number(value),
    });
  }
  if (partial) {
    residuals.push({
      id: 'spot',
      usd: mismatch ? apps.spot.valueUsd : null,
      reason: mismatch ? 'Spot total · token values out of sync' : 'Incomplete token or market coverage',
    });
    for (const asset of assets.values()) asset.partial = true;
  }
  // Reconcile the entire LP snapshot before attributing either leg. Never infer
  // quantities from a pool value or repeat pool-wide fees for each position.
  const lp = apps.meteora;
  let meteoraOutOfSync = false;
  if (lp.status === 'ok' && (lp.valueUsd || positions?.length || lp.summary?.totalPools)) {
    const legs: { item: Holding; source: Contribution }[] = [];
    const seen = new Set<string>();
    const pools = new Map<string, number>();
    const valid =
      !stale.has('meteora') &&
      !truncated &&
      !lp.summary?.hasMore &&
      positions?.every((position) => {
        const { poolAddress, address, balances } = position;
        const m = meta.get(poolAddress);
        if (!address || seen.has(address) || !balances || !m) return false;
        seen.add(address);
        for (const side of ['x', 'y'] as const) {
          const mint = side === 'x' ? m.base : m.quote;
          const decimals = side === 'x' ? m.baseDecimals : m.quoteDecimals;
          const symbol = side === 'x' ? m.tokenXSymbol : m.tokenYSymbol;
          const { amount, usd } = balances[side];
          if (!mint || decimals === undefined || usd === null || !Number.isFinite(usd) || usd < 0)
            return false;
          const quantityRaw = atomic(amount, decimals);
          if (quantityRaw === null || (quantityRaw === '0' && usd !== 0)) return false;
          const item = synthetic(mint, symbol, decimals);
          if (
            (assets.get(item.assetKey)?.item.decimals ?? decimals) !== decimals ||
            legs.some((l) => l.item.mint === mint && l.item.decimals !== decimals)
          )
            return false;
          pools.set(poolAddress, (pools.get(poolAddress) ?? 0) + usd);
          if (quantityRaw !== '0')
            legs.push({ item, source: { id: 'meteora', position, usd, quantityRaw, availableRaw: null } });
        }
        return true;
      });
    const overview = lp.summary;
    let reconciled = false;
    if (
      valid &&
      lp.valueUsd !== null &&
      overview?.totalPools === pools.size &&
      overview.pools.length === pools.size &&
      new Set(overview.pools.map((p) => p.poolAddress)).size === pools.size &&
      overview.pools.every((p) => p.poolAddress && pools.has(p.poolAddress) && p.valueUsd !== null)
    ) {
      // Independently cached reads can have the same positions but different marks.
      // Signal a retry instead of relaxing reconciliation or inventing a split.
      meteoraOutOfSync =
        !overview.pools.every((p) => close(pools.get(p.poolAddress!)!, p.valueUsd!)) ||
        !close([...pools.values()].reduce((a, b) => a + b, 0), lp.valueUsd);
      reconciled = !meteoraOutOfSync;
    }
    if (reconciled) legs.forEach(({ item, source }) => add(item, source));
    else
      residuals.push({ id: 'meteora', usd: lp.valueUsd, reason: 'Liquidity · token split unavailable' });
  }
  for (const id of ['phoenix', 'polymarket'] as const) {
    const app = apps[id];
    if (app.status !== 'ok') continue;
    const phoenix = id === 'phoenix';
    const cash = phoenix ? apps.phoenix.summary?.quoteCollateralUsdc : apps.polymarket.summary?.cashUsd;
    const amount = cash != null && cash > 0 ? atomic(String(cash), 6) : null;
    const remainder = phoenix
      ? apps.phoenix.summary?.unrealizedPnlUsd
      : (apps.polymarket.summary?.openPositionsValueUsd ?? NaN) +
        (apps.polymarket.summary?.readyToCollectUsd ?? NaN);
    // Only split components reported by the same summary when they reconcile.
    if (
      !stale.has(id) &&
      amount &&
      cash != null &&
      app.valueUsd != null &&
      // A negative P&L cannot occupy a positive bar segment. Keep the
      // net account as a single residual instead of double counting collateral.
      remainder != null &&
      remainder >= 0 &&
      close(cash + remainder, app.valueUsd) &&
      add(synthetic(phoenix ? USDC : 'pUSD', phoenix ? 'USDC' : 'pUSD', 6), {
        id,
        quantityRaw: amount,
        availableRaw: phoenix ? atomic(String(phoenixCash(summary)), 6) : amount,
        usd: cash,
      })
    ) {
      if (
        remainder ||
        (phoenix ? apps.phoenix.summary?.positionCount : apps.polymarket.summary?.openPositionCount)
      )
        residuals.push({ id, usd: remainder, reason: phoenix ? 'Unrealized P&L' : 'Outcomes and winnings' });
    } else if (app.valueUsd || app.valueUsd === null || cash)
      residuals.push({ id, usd: app.valueUsd, reason: 'Account equity' });
  }
  if (apps.pacifica.status === 'ok' && apps.pacifica.valueUsd !== 0)
    residuals.push({ id: 'pacifica', usd: apps.pacifica.valueUsd, reason: 'Account equity' });
  for (const id of Object.keys(apps) as WalletProtocolId[])
    if (apps[id].status === 'unavailable') residuals.push({ id, usd: null, reason: 'Unavailable' });
  return {
    assets: [...assets.values()].sort((a, b) => Number(b.item.valueUsd) - Number(a.item.valueUsd)),
    residuals,
    meteoraOutOfSync,
  };
}
