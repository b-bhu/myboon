import type { EventContext, EventOutcomeMarket, GeopoliticsMarketDetail } from '../polymarket.types';
import { parseInspectionTarget } from '../polymarket.navigation';
import { client } from './client';
import { listEventChildren } from './family';
import { categoryFor } from './discoverHome';
import { contractRules } from './marketRules';
import { assetId, exclusiveSlate, kickoff, open, placeholder, type Market, type Match, type Side } from './model';
import { isCurrentRound, isFastRound } from './rounds';

function number(value: string | null | undefined) {
  return value && Number.isFinite(Number(value)) ? Number(value) : null;
}

// Gamma can return No first. Always pair the label, price and identifier
// from the same SDK outcome rather than independently sorting token arrays.
function orderedSides(m: Market): [Side, Side] {
  const { yes, no } = m.outcomes;
  const reversed = /^(no|down|lower)$/i.test(yes.label) && /^(yes|up|higher)$/i.test(no.label);
  return reversed ? ['no', 'yes'] : ['yes', 'no'];
}

function sides(m: Market) {
  const [a, b] = orderedSides(m);
  const first = assetId(m, a);
  const second = assetId(m, b);
  if (!m.conditionId || !first || !second || first === second) return null;
  return {
    outcomes: [m.outcomes[a], m.outcomes[b]],
    clobTokenIds: [first, second],
  };
}

// Display order is separate from the SDK side carried through inspection and
// draft handoff. A question with incomplete identifiers remains readable.
export function binaryDetail(m: Market, event: Match | null, linked?: Side) {
  if (m.sports.sportsMarketType || (event && (isFastRound(event) || event.parentEventId
    || event.markets.length !== 1 || event.markets[0].id !== m.id))) return null;
  return questionDetail(m, event, event, linked);
}

export function questionDetail(m: Market, event: Match | null, root: Match | null, linked?: Side) {
  const question = m.question?.trim();
  if (!question || (event?.version && m.version && event.version !== m.version)) return null;
  const order = orderedSides(m);
  const duplicate = assetId(m, 'yes') === assetId(m, 'no');
  const outcomes = order.map(side => {
    const outcome = m.outcomes[side];
    const label = outcome.label?.trim();
    const p = number(outcome.price);
    const target = !duplicate && label ? parseInspectionTarget({
      rootEventId: root?.id, eventId: event?.id, marketId: m.id, conditionId: m.conditionId,
      version: m.version, assetId: assetId(m, side), side,
    }) : null;
    return { side, label: label || 'Outcome unavailable', target, probability: p != null && p >= 0 && p <= 1 ? p : null };
  });
  if (linked && !outcomes.some(o => o.side === linked && o.target)) return null;
  const volume = number(m.metrics.volumeNum ?? m.metrics.volume);
  const rules = contractRules(m, event, root);
  const { resolutionStatus, umaResolutionStatus } = m.resolution;
  return {
    question, outcomes, initial: linked ?? order[0], conditionId: m.conditionId,
    ...(root ? { eventTitle: root.title || question, watchCategory: m.sports.sportsMarketType
      ? 'Sports' : root.category || m.category || categoryFor((root.tags ?? []).map(tag => tag.slug ?? '')) } : {}),
    category: m.category || event?.category, image: m.image || m.icon || event?.image || event?.icon,
    rules, terms: rules.terms, source: rules.source?.text,
    observedEnd: [m.state.closedTime, event?.schedule.finishedAt, root?.schedule.finishedAt,
      event?.schedule.closedTime, root?.schedule.closedTime].map(kickoff).find(Number.isFinite),
    volume: volume !== null && volume >= 0 ? volume : null,
    deadline: rules.cutoff,
    resolved: resolutionStatus === 'resolved' || umaResolutionStatus === 'resolved' || umaResolutionStatus === 'settled',
    closed: !!(m.state.closed || m.state.closedTime || event?.state.closed || event?.state.ended ||
      root?.state.closed || root?.state.ended),
    active: !!event && !!root && eventAvailable(event) && eventAvailable(root) && open(m) && !umaResolutionStatus,
  };
}

type Question = NonNullable<ReturnType<typeof questionDetail>>;
export type GroupedLine = { key: string; label: string; detail: Question };
export type QuestionGroup = { id: string; title: string; exclusive: boolean; lines: GroupedLine[] };
export type GroupedDetail = { title: string; groups: QuestionGroup[]; eventId: string; selected: string };
export type BinaryDetail = Question & { grouped?: GroupedDetail };
export type QuestionReader = Pick<typeof client, 'fetchEvent' | 'listEvents'>;

export function groupedQuestion(event: Match, market: Market) {
  return !market.sports.sportsMarketType && !isFastRound(event) &&
    (!!event.parentEventId || event.markets.length > 1 || !!market.groupItemTitle ||
      !!event.trading.negRisk || !!event.trading.cumulativeMarkets) && yesNo(market);
}

function yesNo(m: Market) {
  const [a, b] = orderedSides(m);
  return /^yes$/i.test(m.outcomes[a].label.trim()) && /^no$/i.test(m.outcomes[b].label.trim());
}

// The direct event read owns the requested line. Pagination supplies siblings,
// including closed groups. Neither the row index nor a repeated title is an ID.
export async function groupedDetail(
  event: Match, selected: Market, sdk: QuestionReader, linked?: Side, parent?: Match,
): Promise<BinaryDetail | null> {
  if (!groupedQuestion(event, selected) || placeholder(selected)) return null;
  const root = parent ?? (event.parentEventId ? await sdk.fetchEvent({ id: event.parentEventId }) : event);
  if (root.id !== (event.parentEventId ?? event.id) || root.parentEventId || isFastRound(root)) return null;
  const children = await listEventChildren(root, sdk);
  if (event.parentEventId) children.set(event.id, event);
  const groups: QuestionGroup[] = [];
  let requested: GroupedLine | undefined;
  const sorted = [...children.values()].sort((a, b) => a.id.localeCompare(b.id));
  for (const source of [root, ...sorted]) {
    if (isFastRound(source)) continue;
    const lines: GroupedLine[] = [];
    const markets = source.markets.filter(m => !m.sports.sportsMarketType && yesNo(m) && !placeholder(m));
    const seen = new Map<string, Market>();
    for (const m of markets) {
      const match = source.id === event.id && m.id === selected.id;
      const contract = m.conditionId?.toLowerCase() || m.id;
      const existing = seen.get(contract);
      if (existing) {
        if (existing.id !== m.id || existing.version !== m.version ||
          orderedSides(m).some(side => assetId(existing, side) !== assetId(m, side))) return null;
        continue;
      }
      seen.set(contract, m);
      const detail = questionDetail(m, source, root, match ? linked : undefined);
      if (!detail) continue;
      const key = JSON.stringify([root.id, source.id, m.id, contract, m.version, assetId(m, 'yes'), assetId(m, 'no')]);
      const line = { key, label: m.groupItemTitle?.trim() || detail.question, detail };
      if (match) {
        if (requested || selected.version !== m.version || selected.conditionId !== m.conditionId ||
          orderedSides(m).some(side => assetId(m, side) !== assetId(selected, side)
            || m.outcomes[side].label !== selected.outcomes[side].label)) return null;
        requested = line;
      }
      lines.push(line);
    }
    if (!lines.length) continue;
    lines.sort((a, b) => (a.detail.deadline ?? Infinity) - (b.detail.deadline ?? Infinity) || a.key.localeCompare(b.key));
    groups.push({
      id: source.id, title: source.title || source.slug || 'Questions',
      exclusive: lines.length === seen.size && exclusiveSlate(source, [...seen.values()]), lines,
    });
  }
  if (!requested) return null;
  return {
    ...requested.detail,
    grouped: { title: root.title || root.slug || 'Event', groups, eventId: event.id, selected: requested.key },
  };
}

/** Once a plain question is verified, a refresh must not retarget either side. */
export function sameBinaryTargets(previous: BinaryDetail, next: BinaryDetail) {
  if (previous.grouped && previous.grouped.selected !== next.grouped?.selected) return false;
  return previous.outcomes.every(({ side, target, label }) => {
    if (!target) return true;
    const current = next.outcomes.find(o => o.side === side);
    return current?.label === label && current.target?.assetId === target.assetId &&
      current.target.version === target.version && current.target.conditionId === target.conditionId &&
      current.target.marketId === target.marketId && current.target.eventId === target.eventId &&
      current.target.rootEventId === target.rootEventId;
  });
}

export async function fetchBinaryDetail(
  slug: string, sdk: QuestionReader & Pick<typeof client, 'fetchMarket'> = client,
): Promise<BinaryDetail | null> {
  const market = await sdk.fetchMarket({ slug });
  if (market.slug !== slug) return null;
  const id = market.events[0]?.id;
  if (!id) return binaryDetail(market, null);
  const event = await sdk.fetchEvent({ id });
  const line = event.markets.find(m => m.id === market.id);
  if (event.id !== id || !line || line.conditionId !== market.conditionId || line.version !== market.version ||
    orderedSides(market).some(side => assetId(line, side) !== assetId(market, side)
      || line.outcomes[side].label !== market.outcomes[side].label)) return null;
  // Respect a more restrictive state from either SDK read.
  const detail = questionDetail(market, event, event);
  const latest: BinaryDetail | null = groupedQuestion(event, line)
    ? await groupedDetail(event, line, sdk) : binaryDetail(line, event);
  if (!detail || !latest) return null;
  const deadline = detail.deadline == null ? latest.deadline
    : latest.deadline == null ? detail.deadline : Math.min(detail.deadline, latest.deadline);
  const verified = {
    ...detail, outcomes: latest.outcomes, deadline, active: detail.active && latest.active, closed: detail.closed || latest.closed,
    observedEnd: detail.observedEnd ?? latest.observedEnd,
    resolved: detail.resolved || latest.resolved,
    rules: { ...detail.rules, key: latest.rules.key, cutoff: deadline,
      active: detail.active && latest.active, closed: detail.closed || latest.closed,
      final: detail.resolved || latest.resolved, uma: detail.rules.uma || latest.rules.uma },
  };
  if (latest.grouped) {
    const grouped = latest.grouped;
    for (const group of grouped.groups) {
      const hit = group.lines.find(row => row.key === grouped.selected);
      if (hit) hit.detail = verified;
    }
    return { ...verified, grouped };
  }
  return verified;
}

function available(m: Market) {
  return open(m) && !['proposed', 'resolved', 'settled'].includes(m.resolution.umaResolutionStatus ?? '');
}

function eventAvailable(event: Match) {
  return event.state.active === true && event.state.closed === false && !event.state.archived
    && !event.state.ended && (!isFastRound(event) || isCurrentRound(event));
}

function candidates(event: Match, selected: Market): EventContext | null {
  // Independent thresholds can all resolve Yes. A winner ladder only
  // represents the mutually exclusive slate in a negative-risk event.
  if (!event.slug || !event.title || !(event.trading.negRisk || selected.state.negRisk)) return null;
  const active = eventAvailable(event);
  const seen = new Set<string>();
  const outcomes = event.markets.flatMap((m): EventOutcomeMarket[] => {
    if (!m.conditionId || seen.has(m.conditionId) || !m.slug || !m.groupItemTitle
      || (m.state.active === false && !m.state.closed)) return [];
    const pair = sides(m);
    if (!pair || pair.outcomes[0].label !== 'Yes' || pair.outcomes[1].label !== 'No') return [];
    seen.add(m.conditionId);
    const enabled = active && available(m);
    return [{
      id: m.conditionId, conditionId: m.conditionId, slug: m.slug,
      label: m.groupItemTitle, price: number(pair.outcomes[0].price),
      clobTokenIds: pair.clobTokenIds,
      endDate: m.state.endDate ?? null,
      active: enabled, closed: !enabled, volume24h: number(m.metrics.volume24hr),
    }];
  });
  if (outcomes.length < 2 || !outcomes.some(o => o.conditionId === selected.conditionId)) return null;
  return {
    slug: event.slug, title: event.title, description: event.description ?? null,
    endDate: event.schedule.endDate ?? null, active, negRisk: true,
    volume24h: number(event.metrics.volume24hr), outcomes,
  };
}

export async function fetchCuratedMarketDetail(slug: string): Promise<GeopoliticsMarketDetail> {
  const market = await client.fetchMarket({ slug });
  const pair = sides(market);
  if (!market.question || market.slug !== slug || !pair) throw Error('Invalid market detail');
  // A market can have a different slug from its election or tournament.
  // Follow the actual event reference and keep sibling questions out of unrelated events.
  const id = market.events[0]?.id;
  const parent = id ? await client.fetchEvent({ id }) : null;
  if (parent && (parent.id !== id || !parent.markets.some(m =>
    m.id === market.id && m.conditionId === market.conditionId))) throw Error('Market event mismatch');

  const prices = pair.outcomes.map(o => number(o.price));
  return {
    slug, question: market.question, description: market.description ?? null,
    category: market.category ?? null, image: market.image ?? null,
    endDate: market.state.endDate ?? null, negRisk: market.state.negRisk === true,
    active: available(market) && (!parent || eventAvailable(parent)),
    volume24h: number(market.metrics.volume24hr), volume: number(market.metrics.volumeNum ?? market.metrics.volume),
    liquidity: number(market.metrics.liquidityNum ?? market.metrics.liquidity),
    outcomes: pair.outcomes.map(o => o.label),
    outcomePrices: prices.every(p => p !== null) ? prices : [],
    clobTokenIds: pair.clobTokenIds,
    event: parent ? candidates(parent, market) : null,
  };
}
