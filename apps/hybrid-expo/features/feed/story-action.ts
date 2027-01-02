import { allowsEntry } from '@/lib/app-availability';
import { coinIdentity, editorialIdentities, eligibleActionKinds, type TimelineAsset } from '@myboon/shared/latest-updates';
import type { MarketAction } from '@myboon/shared/market-data';
import type { StoryAssetInstrument, StoryAssetLink, StoryMarket } from '@myboon/shared/stories';
import { isCurrentStoryAsset, storyAssetKey } from './feed-market';
import { shortcuts, type Destinations } from './latest-destination-model';
import { catalog } from '../home/apps-catalog';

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

/** V5 binds a registry asset to an exact instrument. The older destination
 * endpoint takes a reviewed global coin ID, never the registry UUID. */
export function reviewedStoryAsset(context?: StoryActionContext): TimelineAsset | undefined {
  if (!context || context.selectionKey !== storyAssetKey(context.link) ||
      !isCurrentStoryAsset(context.link, Date.now())) return;
  const instrument = context.link.instrument;
  if (instrument.provider !== 'coingecko' || instrument.market !== 'spot' || instrument.currency !== 'USD') return;
  const id = editorialIdentities.find(row => row.coinId === instrument.instrumentId);
  if (!id || id.symbol !== instrument.baseUnit || context.link.symbol !== id.symbol) return;
  if ((instrument.network !== undefined || instrument.contract !== undefined) &&
      (!id.mint || instrument.network !== 'solana' || instrument.contract !== id.mint)) return;
  return { ...id, actions: eligibleActionKinds(id.assetKey), chart: null };
}

export type StoryAccess = { solana: boolean; polygon: boolean };
export type StoryTarget = ReturnType<typeof shortcuts>[number] & { expires: number };

/** The destination service verifies the curated pool pair or the open
 * question and its two distinct outcome tokens. Only neutral market review
 * is routable. Never silently discard an outcome from a richer payload. */
function neutral(action: MarketAction) {
  return action && typeof action === 'object' &&
    ['swap', 'spot', 'perps', 'pool', 'prediction'].includes(action.kind) &&
    Object.keys(action).every(key =>
      ['kind', 'label', 'mint', 'symbol', 'id', 'conditionId', 'endDate', 'pairMint'].includes(key));
}

export function storyTargets(asset: TimelineAsset | undefined, data: Destinations, access: StoryAccess): StoryTarget[] {
  // A group with two candidate instruments cannot identify a single route.
  const actions = data.actions.filter(action => neutral(action) &&
    data.actions.filter(row => row?.kind === action.kind).length === 1);
  return shortcuts(asset, { ...data, actions }).flatMap(target => {
    if (!allowsEntry(target.app)) return [];
    if (!catalog.some(entry => entry.id === target.app) || data.failed.includes(target.group)) return [];
    if (target.app === 'polymarket') {
      if (!access.polygon) return [];
      const question = actions.find(action => action.kind === 'prediction');
      return [{ ...target, expires: Date.parse(question?.endDate ?? '') }];
    }
    return access.solana && asset ? [{ ...target, expires: Infinity }] : [];
  }).filter(target => target.expires > Date.now());
}
