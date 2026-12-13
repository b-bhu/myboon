import { editorialIdentities, type TimelineAsset } from '@myboon/shared/latest-updates';
import type { MarketAction } from '@myboon/shared/market-data';

/**
 * Routes used by the feed's Take Action cards.
 *
 * Keep this mapping pure so the story-to-market contract can be verified
 * without importing React Native or Expo Router.
 */

export type PhoenixActionRoute =
  | '/markets/phoenix'
  | {
      pathname: '/markets/phoenix/[symbol]';
      params: {
        symbol: 'BTC-PERP';
      };
    };

/**
 * Bitcoin stories open the BTC-PERP detail route. Every other story keeps the
 * generic venue route used by the rest of the feed.
 */
export function getPhoenixActionRoute(storySlug?: string): PhoenixActionRoute {
  const normalizedSlug = storySlug?.trim().toLowerCase();
  if (normalizedSlug === 'bitcoin') {
    return {
      pathname: '/markets/phoenix/[symbol]',
      params: {
        symbol: 'BTC-PERP',
      },
    };
  }

  return '/markets/phoenix';
}

/**
 * Trade targets for a token sheet (issue #500, #655): Swap is always first and
 * buys the token from the feed; Spot deep-links the Jupiter terminal with the
 * canonical mint and appears only for mint-shaped addresses so the link never
 * dead-ends; the Phoenix perps route appears only for the exact symbols SOL,
 * BTC and ETH (case-insensitive, no derivatives like WSOL). Keep this mapping
 * pure so it can be verified without React Native.
 */
export type TokenTradeRoute = {
  label: 'Swap' | 'Spot' | 'Perps';
  route:
    | { pathname: '/swap'; params: { mode: 'buy'; token: string; caller: 'feed' } }
    | { pathname: '/spot'; params: { token: string } }
    | { pathname: '/markets/phoenix/[symbol]'; params: { symbol: string } };
};

const PERPS_SYMBOLS = new Set(['sol', 'btc', 'eth']);

/** Canonical Solana mint shape; SpotScreen.tsx:17 gates its `token` param on the same pattern. */
const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function tokenTradeRoutes(token: { address: string; symbol: string }): TokenTradeRoute[] {
  const symbol = token.symbol.toLowerCase();
  const routes: TokenTradeRoute[] = [
    {
      label: 'Swap',
      route: { pathname: '/swap', params: { mode: 'buy', token: token.address, caller: 'feed' } },
    },
  ];
  // /spot preselection (issue #655) takes a mint, never a symbol; a non-mint
  // address would only land on "Linked token could not be resolved.", so the
  // surface stays on Swap rather than dead-ending.
  if (MINT_RE.test(token.address)) {
    routes.push({
      label: 'Spot',
      route: { pathname: '/spot', params: { token: token.address } },
    });
  }
  if (PERPS_SYMBOLS.has(symbol)) {
    routes.push({
      label: 'Perps',
      route: { pathname: '/markets/phoenix/[symbol]', params: { symbol: `${symbol.toUpperCase()}-PERP` } },
    });
  }
  return routes;
}

type ExactRoute = TokenTradeRoute['route']
  | { pathname: '/markets/meteora/[poolAddress]'; params: { poolAddress: string } }
  | { pathname: '/markets/polymarket/market/[slug]'; params: { slug: string } };

export function resolveActions(asset: TimelineAsset | undefined, actions: MarketAction[]) {
  const matches: { label: string; route: ExactRoute }[] = [];
  if (!Array.isArray(actions)) return matches;
  for (const action of actions) {
    if (!action || !action.label?.trim()) continue;
    if (action.kind === 'prediction' && action.id && /^[a-z0-9-]+$/.test(action.id)
      && /^0x[a-fA-F0-9]{64}$/.test(action.conditionId ?? '') && action.endDate && Date.parse(action.endDate) > Date.now()) {
      matches.push({ label: action.label + ' · Ends ' + new Date(action.endDate).toLocaleDateString(), route: { pathname: '/markets/polymarket/market/[slug]', params: { slug: action.id } } });
      continue;
    }
    if (!asset || action.kind === 'prediction') continue;
    const identity = editorialIdentities.find(row => row.assetKey === asset.assetKey);
    if (!identity || asset.symbol !== identity.symbol || identity.mint !== (asset.mint ?? null)) continue;
    if (action.kind === 'pool') {
      if (action.mint === asset.mint && action.mint && MINT_RE.test(action.mint) && action.id && MINT_RE.test(action.id) && action.pairMint && action.pairMint !== action.mint && MINT_RE.test(action.pairMint))
        matches.push({ label: action.label, route: { pathname: '/markets/meteora/[poolAddress]', params: { poolAddress: action.id } } });
      continue;
    }
    if (!asset.actions.includes(action.kind)) continue;
    const target = tokenTradeRoutes({ address: asset.mint ?? '', symbol: asset.symbol })
      .find(entry => entry.label.toLowerCase() === action.kind);
    if (!target) continue;
    if (target.route.pathname === '/markets/phoenix/[symbol]') {
      if (target.route.params.symbol !== action.symbol) continue;
    } else if (!action.mint || !MINT_RE.test(action.mint) || action.mint !== asset.mint) continue;
    matches.push({ label: action.label, route: target.route });
  }
  return matches;
}
