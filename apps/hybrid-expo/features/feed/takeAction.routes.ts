import { allowsEntry } from '@/lib/app-availability';
import bs58 from 'bs58';
import { editorialIdentities, reviewedPhoenixSymbol, type TimelineAsset } from '@myboon/shared/latest-updates';
import type { MarketAction } from '@myboon/shared/market-data';

/**
 * Routes used by the feed's Take Action cards.
 *
 * Keep this mapping pure so the story-to-market contract can be verified
 * without importing React Native or Expo Router.
 */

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
  return routes.filter(item => item.label === 'Spot' || allowsEntry(item.label === 'Swap' ? 'swap' : 'phoenix'));
}

type ExactRoute = TokenTradeRoute['route']
  | { pathname: '/markets/meteora/[poolAddress]'; params: { poolAddress: string } }
  | { pathname: '/markets/polymarket/market/[slug]'; params: { slug: string } };

function validAddress(value: unknown): value is string {
  return typeof value === 'string' && MINT_RE.test(value) && bs58.decode(value).length === 32;
}

export function resolveActions(asset: TimelineAsset | undefined, actions: MarketAction[]) {
  const matches: { label: string; route: ExactRoute }[] = [];
  if (!Array.isArray(actions)) return matches;
  const identity = editorialIdentities.find(row => row.assetKey === asset?.assetKey);
  for (const action of actions) {
    if (typeof action?.label !== 'string' || !action.label.trim()) continue;
    const { kind, label, mint, symbol, pairMint, id, conditionId, endDate } = action;
    if (kind === 'prediction') {
      if (mint != null || symbol != null || pairMint != null) continue;
      if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,255}$/.test(id)
        || typeof conditionId !== 'string' || !/^0x[a-fA-F0-9]{64}$/.test(conditionId)
        || typeof endDate !== 'string' || !(Date.parse(endDate) > Date.now())) continue;
      matches.push({ label: label + ' · Ends ' + new Date(endDate).toLocaleDateString(),
        route: { pathname: '/markets/polymarket/market/[slug]', params: { slug: id } } });
      continue;
    }
    if (!asset || !identity || asset.symbol !== identity.symbol || identity.mint !== (asset.mint ?? null)
      || conditionId != null || endDate != null) continue;
    if (kind === 'pool') {
      if (symbol == null && mint === identity.mint && mint && validAddress(id) && validAddress(pairMint)
        && new Set([mint, pairMint, id]).size === 3) {
        matches.push({ label, route: { pathname: '/markets/meteora/[poolAddress]', params: { poolAddress: id } } });
      }
      continue;
    }
    if (id != null || pairMint != null || !asset.actions.includes(kind)) continue;
    if (kind === 'perps') {
      const contract = reviewedPhoenixSymbol(identity.assetKey);
      if (mint == null && contract && symbol === contract + '-PERP') {
        matches.push({ label, route: { pathname: '/markets/phoenix/[symbol]', params: { symbol } } });
      }
    } else if (symbol == null && mint && mint === identity.mint) {
      const target = tokenTradeRoutes({ address: mint, symbol: '' }).find(entry => entry.label.toLowerCase() === kind);
      if (target) matches.push({ label, route: target.route });
    }
  }
  return matches;
}
