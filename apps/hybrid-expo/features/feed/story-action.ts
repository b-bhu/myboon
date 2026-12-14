import { coinIdentity, eligibleActionKinds, type TimelineAsset } from '@myboon/shared/latest-updates';
import type { StoryMarket } from '@myboon/shared/stories';

/** Only the selected global coin can scope an action. Slugs, display
 * tickers and related perpetuals are never evidence of asset ownership. */
export function storyActionAsset(market?: StoryMarket | null): TimelineAsset | undefined {
  if (!market?.symbol.startsWith('coin:')) return;
  const key = market.symbol.slice(5);
  const identity = coinIdentity(key);
  if (!identity) return;
  return {
    assetKey: key, name: market.displayName, symbol: identity.symbol,
    displaySymbol: market.displaySymbol, mint: identity.mint,
    instrumentId: market.symbol, chart: null, actions: eligibleActionKinds(key),
  };
}
