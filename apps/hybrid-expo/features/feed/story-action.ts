import { coinIdentity, eligibleActionKinds, type TimelineAsset } from '@myboon/shared/latest-updates';
import type { StoryAssetInstrument, StoryAssetLink, StoryMarket } from '@myboon/shared/stories';
import { isCurrentStoryAsset, storyAssetKey } from './feed-market';

export interface StoryActionContext {
  entityId: string;
  itemId?: string;
  selectionKey: string;
  link: StoryAssetLink & { instrument: StoryAssetInstrument };
}

/** This identifies the selected current instrument, independent of whether
 * a quote loaded. The action resolver still has to verify venue eligibility. */
export function storyActionContext(entityId: string | undefined, itemId: string | undefined,
  link: StoryAssetLink | undefined, now: number): StoryActionContext | undefined {
  if (!entityId || !link?.instrument || !isCurrentStoryAsset(link, now)) return;
  return { entityId, itemId, selectionKey: storyAssetKey(link), link: { ...link, instrument: link.instrument } };
}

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
