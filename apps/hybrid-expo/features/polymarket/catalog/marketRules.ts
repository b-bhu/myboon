import { client } from './client';
import { confirmedFinish } from './discoverHome';
import { assetId, kickoff, open, type Match, type Market } from './model';
import { isFastRound } from './rounds';

type Resolution = Awaited<ReturnType<typeof client.fetchResolutions>>[number];
export type RuleSource = { text: string; href?: string };

// Only link an explicit public HTTPS address. Never construct a URL from
// a venue name or turn an arbitrary passage of market rules into a link.
export function publicSource(raw?: string | null): RuleSource | null {
  const text = raw?.trim();
  if (!text || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(text)) return null;
  if (!/^(?:[a-z][a-z0-9+.-]*:|[\\/]|www\.)/i.test(text)) return { text };
  if (!/^https:\/\/[a-z\d.-]+(?:[/?#]|$)/i.test(text) || /[\s\\<>"\x60]|%(?![\da-f]{2})/i.test(text)) return null;
  try {
    const url = new URL(text);
    const host = url.hostname;
    const labels = host.split('.');
    if (url.protocol !== 'https:' || url.username || url.password || url.port || labels.length < 2 ||
      !/^[a-z]{2,63}$/i.test(labels.at(-1)!) ||
      labels.some(part => !/^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(part)) ||
      /(?:^|\.)(?:local|localhost|localdomain|internal|intranet|invalid|example|test|onion|arpa|home|lan)$/i.test(host)) return null;
    return { text, href: url.href };
  } catch {
    return null;
  }
}

function timestamp(raw?: string | null) {
  const t = raw && /[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d(?::?\d\d)?)$/i.test(raw)
    ? kickoff(raw) : NaN;
  return Number.isFinite(t) ? t : null;
}

// Sports providers often repeat kickoff as the end date. Match detail,
// search and saved outcomes must agree on any distinct closing deadline.
export function marketTiming(m: Market, event: Match | null, root = event) {
  const sports = !!(m.sports.sportsMarketType || m.sports.gameId || root?.sports.gameId || root?.sports.sportsradarMatchId);
  const start = timestamp(m.sports.gameStartTime) ?? timestamp(event?.schedule.startTime) ?? timestamp(root?.schedule.startTime);
  const end = timestamp(event?.schedule.endDate);
  const live = event?.state.live || root?.state.live;
  const repeatedKickoff = (at: number) => sports && (start == null ? live : at === start && (!live || open(m)));
  const ends = [timestamp(m.state.endDate), end, timestamp(root?.schedule.endDate)]
    .filter((t): t is number => t != null && !repeatedKickoff(t));
  return { start, end, sports, cutoff: ends.length ? Math.min(...ends) : null };
}

export function contractRules(m: Market, event: Match | null, root = event) {
  const condition = m.conditionId?.toLowerCase();
  const labels = [m.outcomes.yes.label, m.outcomes.no.label];
  const ids = [assetId(m, 'yes'), assetId(m, 'no')];
  // Never lend a sibling's terms or source to an independent question.
  const parent = event?.markets.length === 1 && event.markets[0].id === m.id &&
    event.markets[0].conditionId?.toLowerCase() === condition ? event : null;
  const terms = m.description?.trim();
  const source = m.resolution.source?.trim();
  const fast = !!event && isFastRound(event);
  const { start, cutoff, end, sports } = marketTiming(m, event, root);
  const target = fast ? Number(event.metadata?.priceToBeat) : NaN;
  const key = JSON.stringify([root?.id, event?.id, m.id, condition, m.version, ids, labels, fast && event.slug]);
  return {
    key, condition, questionId: m.resolution.questionId, eventId: event?.id, marketId: m.id, labels, ids,
    question: m.question?.trim() || event?.title || 'Question unavailable',
    terms: terms || parent?.description?.trim(), parentTerms: !terms && !!parent?.description?.trim(),
    source: publicSource(source || parent?.resolution.source), parentSource: !source && !!parent?.resolution.source,
    start, cutoff,
    windowEnd: fast ? end : null, target: Number.isFinite(target) && target > 0 ? target : null,
    fast, sports, gameFinished: sports && !!root && (confirmedFinish(root, Date.now()) || !!event && confirmedFinish(event, Date.now())),
    active: !!event && !!root && [event, root].every(e => e.state.active && e.state.closed === false && !e.state.archived)
      && open(m),
    closed: !!(m.state.closed || m.state.closedTime || event?.state.closed || event?.state.ended ||
      root?.state.closed || root?.state.ended),
    final: m.resolution.resolutionStatus === 'resolved' || ['resolved', 'settled'].includes(m.resolution.umaResolutionStatus ?? ''),
    uma: m.resolution.umaResolutionStatus,
  };
}

export type ContractRules = ReturnType<typeof contractRules>;

/** Labels, the protocol and both original asset IDs are identity, including
 * a No-first question or reversed Up and Down outcomes. */
export async function refreshRules(original: ContractRules, signal: AbortSignal, sdk = client) {
  if (!original.eventId) return original;
  const event = await sdk.fetchEvent({ id: original.eventId }, { signal });
  const selected = event.markets.filter(m => m.id === original.marketId);
  if (selected.length !== 1 || event.id !== original.eventId) throw Error('Question changed');
  const root = event.parentEventId ? await sdk.fetchEvent({ id: event.parentEventId }, { signal }) : event;
  const fresh = contractRules(selected[0], event, root);
  if (fresh.key !== original.key || root.parentEventId ||
    (original.questionId && fresh.questionId && original.questionId.toLowerCase() !== fresh.questionId.toLowerCase()) ||
    (event.version && selected[0].version !== event.version)) throw Error('Question changed');
  // A slug read may have supplied a stricter cutoff than the event's
  // embedded market. Opening the disclosure cannot extend that cutoff.
  return {
    ...fresh, questionId: fresh.questionId ?? original.questionId,
    cutoff: original.cutoff == null ? fresh.cutoff : Math.min(original.cutoff, fresh.cutoff ?? original.cutoff),
    closed: fresh.closed || original.closed, final: fresh.final || original.final,
    active: fresh.active && original.active, gameFinished: fresh.gameFinished || original.gameFinished,
    uma: fresh.uma ?? original.uma,
    ...(!original.parentTerms && original.terms && (!fresh.terms || fresh.parentTerms) &&
      { terms: original.terms, parentTerms: false }),
    ...(!original.parentSource && original.source && fresh.parentSource &&
      { source: original.source, parentSource: false }),
  };
}

function identifies(rules: ContractRules, row: Resolution) {
  return !!rules.condition && row.conditionId?.toLowerCase() === rules.condition &&
    (!rules.questionId || !row.questionId || rules.questionId.toLowerCase() === row.questionId.toLowerCase());
}

/** Empty is a supported state on the SDK. It is not evidence of settlement. */
export async function readResolution(rules: ContractRules, signal: AbortSignal, sdk = client): Promise<Resolution | null> {
  const { condition } = rules;
  if (!condition || !/^0x[0-9a-f]{64}$/.test(condition)) return null;
  const rows = await sdk.fetchResolutions({ conditionIds: [condition] }, { signal });
  if (!rows.length) return null;
  const row = rows[0];
  if (rows.length !== 1 || !identifies(rules, row)) {
    throw Error('Resolution does not identify this question');
  }
  return row;
}

export function lifecycle(rules: ContractRules, resolution: Resolution | null, now: number) {
  if (resolution && !identifies(rules, resolution)) return 'Suspended';
  const state = resolution?.status;
  if (state === 'resolved') return 'Resolved';
  if (['challenged', 'disputed', 'arbitration'].includes(state ?? '') || rules.uma === 'disputed') return 'Disputed';
  if (['proposed', 'reproposed'].includes(state ?? '') || resolution?.extendedReview || rules.uma === 'proposed') return 'Proposed';
  if (rules.final) return 'Resolved';
  if (rules.closed || rules.gameFinished || rules.uma === 'requested' || (rules.cutoff != null && now >= rules.cutoff)) {
    return 'Closed, awaiting resolution';
  }
  if (!rules.active) return 'Suspended';
  if (rules.fast && rules.start != null && now < rules.start) return 'Upcoming';
  return 'Open';
}

// One additional gate, never authorization for an order. The caller must
// still establish venue access, current book and all signing conditions.
export function resolutionAllowsEntry(rules: ContractRules, resolution: Resolution | null, now: number) {
  return /^0x[0-9a-f]{64}$/.test(rules.condition ?? '') && rules.ids.every(id => /^[1-9]\d*$/.test(id ?? '')) &&
    rules.ids[0] !== rules.ids[1] && rules.labels.every(label => !!label?.trim()) && rules.labels[0] !== rules.labels[1] &&
    lifecycle(rules, resolution, now) === 'Open';
}

export function settlement(rules: ContractRules, candidate: Resolution | null) {
  const resolution = candidate && identifies(rules, candidate) ? candidate : null;
  const resolved = resolution?.status === 'resolved';
  const values = resolved && resolution.payouts?.map(v => /^\d+(?:\.\d+)?$/.test(v) ? Number(v) : NaN);
  const payouts = values && values.length === 2 && values.every(v => v >= 0 && v <= 1) && values[0] + values[1] === 1
    && rules.labels.every(label => !!label?.trim()) && rules.labels[0] !== rules.labels[1]
    ? values.map((value, i) => ({ label: rules.labels[i], value })) : null;
  return {
    payouts, winner: payouts?.find(p => p.value === 1)?.label,
    expected: !resolved && !rules.final ? timestamp(resolution?.expectedSettlementTime) : null,
    resolvedAt: resolved ? timestamp(resolution.resolvedAt) : null,
  };
}
