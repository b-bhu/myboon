import type { SecureClient } from '@polymarket/client';
import { fetchBuilderFeeRates, fetchMarketInfo, fetchNegRisk } from '@polymarket/client/actions';
import { fetchWithTimeout } from '@/lib/api';
import { projectAccountOverview } from './accountOverview';
import type { AccessEvidence } from './accessReturn';
import { client } from './catalog/client';
import { contractRules, readResolution, resolutionAllowsEntry } from './catalog/marketRules';
import { assetId } from './catalog/model';
import { isCurrentRound, isFastRound } from './catalog/rounds';
import { POLYMARKET_BUILDER_CODE } from './polymarket.signing';
import { readBuyExposure } from './position/buyExposure';
import { missingPermissions, type PermissionScope } from './tradePermissions';
import { fetchClobBalance, fetchOpenOrders, fetchPortfolio } from './polymarket.api';
import { parseInspectionTarget, type PolymarketInspectionTarget } from './polymarket.navigation';

type SlugSelection = { slug: string; assetId: string; conditionId: string; roundSlug?: string };
export type RequestedSelection = PolymarketInspectionTarget | SlugSelection;

// Legacy fixture and fast cards know the contract and asset, but not always
// the SDK protocol or side. Verify both from this event only.
export async function resolveDraftSelection(request: RequestedSelection, sdk = client) {
  const event = await sdk.fetchEvent('slug' in request ? { slug: request.slug } : { id: request.eventId });
  if ('slug' in request && event.slug !== request.slug) return null;
  const matches = event.markets.flatMap(m => {
    if (m.conditionId !== request.conditionId || !m.version) return [];
    return (['yes', 'no'] as const).filter(side => assetId(m, side) === request.assetId).map(side => ({ m, side }));
  });
  if (matches.length !== 1) return null;
  const { m, side } = matches[0];
  const target = parseInspectionTarget({
    eventId: event.id, rootEventId: event.parentEventId ?? event.id,
    marketId: m.id, version: m.version, assetId: request.assetId, conditionId: m.conditionId, side,
    roundSlug: request.roundSlug,
  });
  if (!target || ('eventId' in request && (event.id !== request.eventId || target.rootEventId !== request.rootEventId
    || target.marketId !== request.marketId || target.version !== request.version || target.side !== request.side))) return null;
  const parent = event.parentEventId ? await sdk.fetchEvent({ id: event.parentEventId }) : event;
  if (parent.id !== target.rootEventId || parent.parentEventId) return null;
  const rules = contractRules(m, event, parent);
  const { cutoff } = rules;
  if ((event.version && event.version !== m.version) || (parent.version && parent.version !== m.version) ||
      (!!request.roundSlug !== isFastRound(event)) || (request.roundSlug &&
        (request.roundSlug !== event.slug || !isCurrentRound(event) || !cutoff || !rules.target))) return null;
  const accepting = resolutionAllowsEntry(rules, null, Date.now()) && !m.resolution.umaResolutionStatus;
  return { target, cutoff, accepting, rules, event, negRisk: m.state.negRisk,
    title: parent.title || event.title || rules.question };
}

export async function readVenueAccess(secure: SecureClient | null, wallet: string | null,
  scope?: PermissionScope): Promise<AccessEvidence & { current?(): boolean }> {
  const denied = (venue: AccessEvidence['venue']): AccessEvidence => ({
    venue, fresh: true, availableCash: null, approved: null,
  });
  // The venue's published check is authoritative. Do not retain IP or region
  // fields or try to reconstruct regional policy on the device.
  const response = await fetchWithTimeout('https://polymarket.com/api/geoblock', { cache: 'no-store' });
  if (!response.ok) return denied(response.status === 403 ? 'restricted' : 'unknown');
  const { blocked } = await response.json();
  if (blocked !== false) return denied(blocked === true ? 'restricted' : 'unknown');
  if (!secure) return denied('open');
  if (!wallet || wallet.toLowerCase() !== secure.account.wallet.toLowerCase()) return denied('unknown');
  const closeOnly = await secure.fetchClosedOnlyMode();
  if (closeOnly !== false) return denied(closeOnly === true ? 'close-only' : 'unknown');
  const approved = scope ? (await missingPermissions(wallet, scope)).length === 0
    : (await secure.fetchTradingApprovalsState()).isFullyApproved;
  if (approved !== true) {
    return { ...denied('open'), approved: approved === false ? false : null };
  }
  const orders = await fetchOpenOrders(secure);
  const [portfolio, cash] = await Promise.all([fetchPortfolio(secure), fetchClobBalance(secure)]);
  if (orders.current && !orders.current()) throw Error('Orders changed');
  const projection = projectAccountOverview({
    wallet, portfolio, openOrders: orders, cashBalance: cash?.balance ?? null, fresh: true,
  });
  return { venue: 'open', fresh: true, approved: true, availableCash: projection.spendableCash,
    ...(orders.current && { current: orders.current }) };
}

export async function readDraft(
  request: RequestedSelection, secure: SecureClient | null, wallet: string | null,
) {
  const selection = await resolveDraftSelection(request);
  if (!selection?.accepting) return null;
  const { event, negRisk, ...selected } = selection;
  const { assetId, conditionId, version } = selected.target;
  if (version === 'v1' && typeof negRisk !== 'boolean') return null;
  const [market, tokenRisk, v2Access, builder, resolution] = await Promise.all([
    fetchMarketInfo(client, { conditionId }),
    // SDK 0.24 normalizes an omitted market nr to false. The token-specific
    // CLOB read requires an explicit answer. V2 uses one exchange regardless.
    version === 'v1' ? fetchNegRisk(client, { assetId }) : null,
    version === 'v2' ? readVenueAccess(secure, wallet, 'v2') : null,
    fetchBuilderFeeRates(client, { builderCode: POLYMARKET_BUILDER_CODE }).catch(() => null),
    readResolution(selection.rules, new AbortController().signal),
  ]);
  if (!resolutionAllowsEntry(selected.rules, resolution, Date.now()) ||
      market.tokens.filter(t => t.assetId === assetId).length !== 1 ||
      (version === 'v1' && (market.negRisk !== negRisk || tokenRisk !== negRisk))) return null;
  const permissionScope: PermissionScope = version === 'v2' ? 'v2' : market.negRisk ? 'v1-neg-risk' : 'v1';
  const access = v2Access ?? await readVenueAccess(secure, wallet, permissionScope);
  const fees = market.feeInfo && builder?.taker != null ? {
    ...market.feeInfo, builder: builder.taker, maker: builder.maker,
    builderCode: POLYMARKET_BUILDER_CODE, tickSize: market.tickSize,
  } : null;
  const exposure = secure && wallet && access.venue === 'open' && access.approved
    ? await readBuyExposure(secure, wallet, event, selected.target).catch(() => null) : null;
  if (access.current && !access.current()) throw Error('Orders changed');
  return { ...selected, permissionScope, access, fees, exposure };
}
