import type { Holding, WalletSummary } from '@myboon/shared/wallet-summary';
import { type Asset, USDC } from './asset-ownership';
import { SOL_ADDRESS, tokenInstrument } from './token-history';
import type { WalletActionMode } from './wallet-mode';
import type { WalletProtocolId } from './wallet.types';

const venues = ['spot', 'meteora', 'phoenix', 'polymarket'] as const;
export type Venue = (typeof venues)[number];
export const venueLabels = {
  spot: 'Wallet',
  meteora: 'Meteora',
  phoenix: 'Phoenix',
  polymarket: 'Polymarket',
};
export const polymarketCash = (item: Holding) => item.assetKey === 'polygon:polymarket:pUSD';
export const assetIdentity = (item: Holding) =>
  JSON.stringify([item.assetKey, item.kind, item.mint, item.decimals]);

export function sourceGroups(asset: Asset) {
  const total = BigInt(asset.item.quantityRaw);
  return venues.flatMap((id) => {
    const legs = asset.sources.filter((source) => source.id === id);
    if (!legs.length) return [];
    const raw = legs.reduce((sum, leg) => sum + BigInt(leg.quantityRaw), 0n);
    const marked = legs.flatMap((leg) => (leg.usd === null ? [] : [leg.usd]));
    return [
      {
        id,
        legs,
        quantityRaw: raw.toString(),
        availableRaw: legs.length === 1 ? legs[0].availableRaw : null,
        usd: marked.length ? marked.reduce((sum, value) => sum + value, 0) : null,
        partial: marked.length !== legs.length,
        share: total > 0n ? Number((raw * 1_000_000_000_000n) / total) / 1_000_000_000_000 : 0,
      },
    ];
  });
}
export type SourceGroup = ReturnType<typeof sourceGroups>[number];

export function walletActions(item: Holding, items: Holding[]): WalletActionMode[] {
  const matches = items.filter((h) => h.assetKey === item.assetKey);
  if (
    matches.length !== 1 ||
    assetIdentity(matches[0]) !== assetIdentity(item) ||
    matches[0].quantityRaw !== item.quantityRaw ||
    item.assetKey !== 'solana:' + item.kind + ':' + item.mint ||
    !tokenInstrument(item.mint, item.kind === 'native') ||
    !/^\d+$/.test(item.quantityRaw) ||
    BigInt(item.quantityRaw) <= 0n ||
    !Number.isInteger(item.decimals) ||
    item.decimals < 0 ||
    item.decimals > 255 ||
    (item.mint === SOL_ADDRESS && item.decimals !== 9) ||
    (item.mint === USDC && item.decimals !== 6)
  )
    return [];
  const actions: WalletActionMode[] = [];
  const wrapped = item.kind === 'spl' && item.mint === SOL_ADDRESS;
  if (!wrapped) actions.push('swap');
  // Move resolves a mint-keyed balance feed. A matching holding key alone cannot
  // distinguish native SOL and its wrapped token in that feed.
  if (!wrapped && !items.some((h) => h.mint === item.mint && h.assetKey !== item.assetKey)) {
    actions.push('move');
  }
  if (item.kind === 'spl' && item.mint === USDC) actions.push('send');
  actions.push('receive');
  return actions;
}

export type SourceContext = {
  summary: WalletSummary | null;
  items: Holding[];
  solana: string | null;
  evm: string | null;
  stale: ReadonlySet<WalletProtocolId>;
  refreshing: ReadonlySet<WalletProtocolId>;
};

export function sourceState(asset: Asset, group: SourceGroup, context: SourceContext) {
  const { summary, items, solana, evm, stale, refreshing } = context;
  const { id, availableRaw } = group;
  const ownerMatches =
    id === 'polymarket'
      ? evm && evm.toLowerCase() === summary?.evm?.toLowerCase()
      : solana && solana === summary?.solana;
  const actions: WalletActionMode[] =
    id === 'spot' && asset.wallet
      ? walletActions(asset.wallet, items)
      : id === 'phoenix' || id === 'polymarket'
        ? ['move']
        : [];
  const exactCash =
    id === 'polymarket'
      ? polymarketCash(asset.item)
      : id !== 'phoenix' || asset.item.assetKey === 'solana:spl:' + USDC;
  const problem = !ownerMatches
    ? 'Not connected'
    : refreshing.has(id)
      ? 'Refreshing…'
      : stale.has(id)
        ? 'Stale'
        : summary?.apps[id].status !== 'ok' ||
            !exactCash ||
            BigInt(group.quantityRaw) <= 0n ||
            (id === 'spot' && (!actions.length || !availableRaw))
          ? 'Unavailable'
          : null;
  const enabled =
    !problem &&
    (id === 'meteora' ||
      (availableRaw !== null &&
        BigInt(availableRaw) > 0n &&
        BigInt(availableRaw) <= BigInt(group.quantityRaw)));
  return { actions, problem, enabled };
}
