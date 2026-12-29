import type { OpenOrder, PortfolioPosition } from '../polymarket.api';
import type { PolymarketInspectionTarget } from '../polymarket.navigation';
import { positionMarket } from '../position/exposure';
import type { WatchSave } from '../watchlistState';
import { client, protocolVersions } from './client';
import { sourceTags } from './civic';
import type { PersonalScope } from './following';
import { categories, includesCategory } from './moreDirectory';
import { assetId, type Match, type Market } from './model';
import { inScope } from './universalSearch';

export type PersonalItem = {
  key: string; kind: 'Positions' | 'Open orders' | 'Saved events' | 'Saved outcomes' | 'Alerts';
  asset: string; condition: string; hint: string; target?: PolymarketInspectionTarget;
};

// Neither ownership nor activity membership comes from Following. An order
// survives removal of a follow, and two orders on one side are still two rows.
type Held = Pick<PortfolioPosition, 'asset' | 'proxyWallet' | 'size' | 'conditionId'>;
type Order = Pick<OpenOrder, 'id' | 'market' | 'asset_id' | 'status' | 'side' | 'original_size' | 'size_matched' | 'price'>;
export function walletActivity(owner: string, portfolio: { address: string; positions: Held[]; openOutcomes?: Held[] } | null,
  orders: Order[]) {
  const rows = new Map<string, PersonalItem>();
  if (!owner || portfolio?.address.toLowerCase() !== owner.toLowerCase()) return [];
  for (const p of portfolio.openOutcomes ?? portfolio.positions) {
    if (p.proxyWallet.toLowerCase() !== owner.toLowerCase() || !p.asset || !(p.size > 0)) continue;
    const key = 'held:' + p.asset;
    rows.set(key, { key, kind: 'Positions', asset: p.asset, condition: p.conditionId, hint: p.size + ' shares' });
  }
  for (const o of orders) {
    const remaining = Number(o.original_size) - Number(o.size_matched);
    if (!o.id || !o.asset_id || !Number.isFinite(remaining) || remaining <= 0 ||
        !['BUY', 'SELL'].includes(o.side.toUpperCase()) ||
        ['CANCELED', 'CANCELLED', 'MATCHED', 'EXPIRED'].includes(o.status.toUpperCase())) continue;
    const key = 'order:' + o.id;
    const price = Number(o.price);
    rows.set(key, { key, kind: 'Open orders', asset: o.asset_id, condition: o.market,
      hint: o.side.toUpperCase() + '   ' + Number(remaining.toFixed(6)) + ' shares remaining' +
        (price > 0 && price <= 1 ? ' at ' + Number((price * 100).toFixed(3)) + '¢' : '') });
  }
  return [...rows.values()];
}

export function savedActivity(items: WatchSave[]): PersonalItem[] {
  return items.flatMap(item => {
    if (item.kind === 'rolling') return [];
    const { target } = item;
    const event = item.kind === 'event';
    return [{
      key: event ? 'event:' + target.rootEventId : 'save:' + target.marketId,
      kind: event ? 'Saved events' : 'Saved outcomes', asset: target.assetId,
      condition: target.conditionId, target, hint: event ? 'Whole event' : '',
    }];
  });
}

// CLOB order rows have no category. Resolve conditions in batches through the
// public venue, and verify both the event and its exact versioned asset. Never
// send a wallet address, order ID, position or amount to the catalog.
export async function readActivityEvents(items: Pick<PersonalItem, 'condition' | 'target'>[], signal: AbortSignal, sdk = client) {
  const conditions = [...new Set(items.flatMap(item => item.target ? [] : [item.condition.toLowerCase()]))];
  const markets = new Map<string, Market>();
  const events = new Map<string, Match>();
  const ids = new Set(items.flatMap(item => item.target ? [Number(item.target.eventId)] : []));
  const version = protocolVersions();
  for (let i = 0; i < conditions.length; i += 20) {
    const conditionIds = conditions.slice(i, i + 20);
    const page = await sdk.listMarkets({ conditionIds, closed: 'any', version, pageSize: 50 }, { signal }).firstPage();
    if (signal.aborted || page.hasMore || page.limitReached) throw Error('Incomplete questions');
    for (const id of conditionIds) {
      const matches = page.items.filter(m => m.conditionId?.toLowerCase() === id);
      if (matches.length !== 1 || matches[0].events.length !== 1) continue;
      ids.add(Number(matches[0].events[0].id));
      markets.set(id, matches[0]);
    }
  }
  const requested = [...ids].filter(id => Number.isSafeInteger(id) && id > 0);
  for (let i = 0; i < requested.length; i += 20) {
    const batch = requested.slice(i, i + 20);
    const page = await sdk.listEvents({ ids: batch, closed: 'any', version, pageSize: 50 }, { signal }).firstPage();
    if (signal.aborted || page.hasMore || page.limitReached) throw Error('Incomplete events');
    for (const e of page.items) if (batch.includes(Number(e.id))) events.set(e.id, e);
  }
  return { markets, events };
}

export function personalRows(items: PersonalItem[], scope: PersonalScope, reads: Awaited<ReturnType<typeof readActivityEvents>>) {
  let incomplete = false;
  const rows = items.flatMap(item => {
    const target = item.target;
    const direct = reads.markets.get(item.condition.toLowerCase());
    const event = reads.events.get(target?.eventId ?? direct?.events[0].id ?? '');
    const selected = event && positionMarket(event, { conditionId: item.condition, heldAsset: item.asset });
    if (!event || !selected || !selected.label?.trim() ||
      (target ? target.rootEventId !== selected.link.rootEventId || target.marketId !== selected.link.marketId ||
        target.version !== selected.link.version || target.side !== selected.side || target.roundSlug !== selected.link.roundSlug
        : !direct || direct.version !== selected.link.version || direct.id !== selected.link.marketId ||
          assetId(direct, selected.side) !== item.asset)) {
      incomplete = true;
      return [];
    }
    if (scope !== 'Discover' && !inScope(event, scope) &&
        !(scope === 'More' && categories.some(c => includesCategory(c, sourceTags(event))))) return [];
    return [{ ...item, target: selected.link, title: item.kind === 'Saved events' ? event.title :
      selected.line.question || event.title, label: selected.label }];
  });
  return { rows, incomplete };
}
