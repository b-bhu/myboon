import type { Activity, Position } from '@polymarket/client';
import { assetId, exclusiveSlate, open, placeholder, type Market, type Match, type Side } from '../catalog/model';
import { confirmedFinish } from '../catalog/discoverHome';
import { contractRules } from '../catalog/marketRules';
import { isCurrentRound, isFastRound } from '../catalog/rounds';
import { parseInspectionTarget } from '../polymarket.navigation';
import type { PositionLink } from './positionLink';

const sides = ['yes', 'no'] as const;
const same = (a?: string | null, b?: string | null) => !!a && a.toLowerCase() === b?.toLowerCase();
const close = (a: number, b: number) => Math.abs(a - b) < 0.000001;

export function decimal(value?: string | null) {
  if (!value || !/^-?(?:\d+\.?\d*|\.\d+)$/.test(value)) return null;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

export function positionMarket(event: Match, target: PositionLink, root = event, direct?: Market) {
  const matches = event.markets.filter(m => same(m.conditionId, target.conditionId));
  const line = matches[0];
  if (matches.length !== 1 || !line.version || (event.version && event.version !== line.version)
    || (target.slug && target.slug !== line.slug && target.slug !== event.slug)) return null;
  const assets = sides.map(side => assetId(line, side));
  if (!assets[0] || !assets[1] || assets[0] === assets[1]) return null;
  const side = target.heldAsset ? sides.find(key => assetId(line, key) === target.heldAsset)
    : target.outcomeIndex === undefined ? undefined : sides[target.outcomeIndex];
  if (!side || (target.outcomeIndex !== undefined && side !== sides[target.outcomeIndex])) return null;
  const link = parseInspectionTarget({
    rootEventId: event.parentEventId ?? event.id, eventId: event.id, marketId: line.id,
    conditionId: line.conditionId, version: line.version, assetId: assetId(line, side), side,
    ...(isFastRound(event) ? { roundSlug: event.slug } : {}),
  });
  // For a live match Gamma can repeat kickoff in each endDate. Apply the
  // same rules as the ticket before merging the stricter independent read.
  const rules = contractRules(line, event, root);
  const other = direct && contractRules(direct, event, root);
  const cutoff = other?.cutoff == null ? rules.cutoff : Math.min(rules.cutoff ?? Infinity, other.cutoff);
  return link ? { event, root, line, side, link, label: line.outcomes[side].label, cutoff,
    sports: rules.sports || !!other?.sports } : null;
}

export type Selection = NonNullable<ReturnType<typeof positionMarket>>;

/** A legacy index is evidence only if both the raw account row and venue outcome agree. */
export function owns(row: Position, owner: string, selected: Selection, index?: 0 | 1) {
  return same(row.wallet, owner) && same(row.conditionId, selected.link.conditionId)
    && row.assetId === selected.link.assetId && (!row.eventId || row.eventId === selected.event.id)
    && (row.outcomeIndex === undefined || sides[row.outcomeIndex] === selected.side)
    && (index === undefined || row.outcomeIndex === index)
    && (!row.oppositeAssetId || row.oppositeAssetId === assetId(selected.line, selected.side === 'yes' ? 'no' : 'yes'))
    && !!row.outcome?.trim() && row.outcome.trim().toLowerCase() === selected.label?.trim().toLowerCase();
}

export function positionStatus(selected: Selection, row: Position, now: number) {
  if (row.status === 'REDEEMABLE' && row.redeemable) {
    return (decimal(row.currentValue) ?? 0) >= .01 ? 'Ready to collect' : 'Settled';
  }
  const { event, root, line } = selected;
  if (row.status !== 'OPEN' || row.redeemable || row.archived) return 'Unavailable';
  if (event.state.ended || event.state.closed || root.state.ended || root.state.closed ||
    (selected.sports && (confirmedFinish(event, now) || confirmedFinish(root, now))) ||
    line.state.closed || line.state.closedTime ||
    line.resolution.umaResolutionStatus || line.resolution.resolutionStatus === 'resolved' ||
    (selected.cutoff != null && selected.cutoff <= now)) return 'Awaiting settlement';
  if (event.state.active !== true || event.state.closed !== false || event.state.archived ||
    root.state.active !== true || root.state.closed !== false || root.state.archived || !open(line)
    || (isFastRound(event) && !isCurrentRound(event, new Date(now)))) return 'Trading unavailable';
  return 'Open';
}

export function ordinaryTrade(row: Activity) {
  return row.type === 'TRADE' && row.isCombo === false ? row : null;
}

type Fill = NonNullable<ReturnType<typeof ordinaryTrade>>;

export function slate(event: Match, line: Market) {
  const all = event.markets;
  // A winner slate must include every real candidate and both sides of each
  // contract. A shared event, title or cutoff alone never implies exclusivity.
  const grouped = !isFastRound(event) && exclusiveSlate(event, all) && all.every(m =>
    m.version === line.version && !placeholder(m) &&
    sides.map(s => m.outcomes[s].label.toLowerCase()).sort().join('/') === 'no/yes');
  return grouped ? all : [line];
}

/**
 * The activity page proves the ownership cycle, it is not a second ledger.
 * Reconcile shares against the SDK rows and reject truncated or ambiguous
 * evidence. Keep an exited side's realized result while another side is held.
 */
export function exposure(
  selected: Selection, owner: string, positions: Position[], closed: Position[], activity: Activity[],
  complete: boolean, prospective = false,
) {
  if (!complete) return null;
  const markets = slate(selected.event, selected.line);
  const unique = new Set(markets.map(m => m.conditionId?.toLowerCase()));
  if (unique.size !== markets.length) return null;
  const ids = new Map<string, { market: Market; side: Side }>();
  for (const market of markets) {
    for (const side of sides) {
      const id = assetId(market, side);
      if (!id || ids.has(id) || !market.outcomes[side].label?.trim()) return null;
      ids.set(id, { market, side });
    }
  }
  const inScope = (row: { conditionId: string }) => unique.has(row.conditionId.toLowerCase());
  const fills: Fill[] = [];
  for (const row of activity) {
    if ('conditionId' in row && row.conditionId && !inScope(row)) continue;
    const fill = ordinaryTrade(row);
    if (!fill || !same(fill.wallet, owner) || !same(ids.get(fill.assetId)?.market.conditionId, fill.conditionId)
      || !Number.isFinite(fill.timestamp)) return null;
    fills.push(fill);
  }

  const held = new Map<string, { shares: number; bought: number }>();
  let costs = 0;
  let sales = 0;
  let last: Fill | undefined;
  for (const fill of fills.sort((a, b) => a.timestamp - b.timestamp)) {
    // Transactions within the same timestamp do not prove the order of an
    // exit and re-entry. Multiple buys within a block are unambiguous.
    if (last?.timestamp === fill.timestamp && last.side !== fill.side) return null;
    last = fill;
    const qty = decimal(fill.shares);
    const amount = decimal(fill.amount);
    if (qty == null || qty <= 0 || amount == null || amount < 0) return null;
    const balance = held.get(fill.assetId) ?? { shares: 0, bought: 0 };
    if (fill.side === 'BUY') {
      balance.shares += qty;
      balance.bought += qty;
      costs += amount;
    } else if (fill.side === 'SELL') {
      balance.shares -= qty;
      if (balance.shares < -0.0000001) return null;
      sales += amount;
    } else return null;
    held.set(fill.assetId, balance);
    if ([...held.values()].every(v => close(v.shares, 0))) {
      held.clear();
      costs = sales = 0;
    }
  }

  const active = positions.filter(inScope);
  if ((!prospective && (!held.has(selected.link.assetId) || !active.some(p => p.assetId === selected.link.assetId)))
    || active.some(p => !held.has(p.assetId))) return null;
  let basis = 0;
  let realized = 0;
  let fees = 0;
  for (const [id, balance] of held) {
    const exited = close(balance.shares, 0);
    const rows = (exited ? closed : active).filter(p => p.assetId === id);
    const p = rows[0];
    const selection = p && positionMarket(selected.event, { conditionId: p.conditionId, heldAsset: id });
    if (rows.length !== 1 || !selection || !owns(p, owner, selection)
      || (exited ? p.status !== 'CLOSED' : p.status !== 'OPEN' || p.redeemable)
      || !close(decimal(p.currentSize) ?? -1, balance.shares)
      || !close(decimal(p.totalSize) ?? -1, balance.bought)) return null;
    const remaining = decimal(p.entryCostUsdc);
    const paid = decimal(p.entryFeesUsdc);
    const total = decimal(p.totalCostUsdc);
    const pnl = decimal(p.realizedPnl);
    if (remaining == null || remaining < 0 || paid == null || paid < 0 || total == null ||
      pnl == null || !close(total, remaining + paid) || (exited && !close(remaining, 0))) return null;
    basis += remaining;
    fees += paid;
    realized += pnl;
  }
  // SDK realizedPnl + unrealizedPnl = totalPnl. At settlement replace
  // currentValue with payoff. Attributed entry fees are disclosure only.
  const cases = markets.length === 1
    ? sides.map(side => ({ label: selected.line.outcomes[side].label, winner: assetId(selected.line, side) }))
    : markets.map(m => ({ label: m.groupItemTitle!, winner: m.id }));
  const scenarios = cases.map(({ label, winner }) => {
    let payout = 0;
    for (const [id, balance] of held) {
      const { market, side } = ids.get(id)!;
      const yes = /^yes$/i.test(market.outcomes[side].label);
      const wins = markets.length === 1 ? id === winner : (market.id === winner) === yes;
      if (wins) payout += balance.shares;
    }
    const wins = markets.length === 1 ? winner === selected.link.assetId :
      (selected.line.id === winner) === /^yes$/i.test(selected.label);
    return { label, payout, net: payout - basis + realized, ...(prospective ? { wins } : {}) };
  });
  return { grouped: markets.length > 1, costs, sales, fees, basis, realized, scenarios };
}
