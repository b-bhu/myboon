/** The publication bar: novelty, source traceability, numbers, periods and current wording. */
import { checkPeriods } from './periods.js';
import { checkStaleTimeframe } from './timeframe.js';
import type { Bundle, CheckFailure, Claim, Draft } from './types.js';
import { allSourcesText, draftText, extractNumericTokens, maskIgnoredSpans, MONTH_WORDS, newSourcesText } from './text.js';

const STOP_ACTORS = new Set([
  'the', 'and', 'but', 'for', 'with', 'from', 'after', 'before', 'while', 'when', 'where', 'this', 'that', 'these', 'those', 'its', 'his', 'her', 'their',
  'new', 'one', 'two', 'three', 'now', 'also', 'still', 'more', 'most', 'some', 'many', 'last', 'next', 'over', 'into', 'than', 'then', 'have', 'has',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'note', 'reason', 'reported', 'per', 'any', 'all', 'not', 'who', 'what',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
]);
const DATE_PATTERNS = [
  new RegExp(`\\b(${MONTH_WORDS})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'gi'),
  new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_WORDS})\\b`, 'gi'),
];
const monthKey = (word: string) => word.toLowerCase().replace(/\./g, '').slice(0, 3);

/** Number, calendar date and named-actor keys used for novelty/repeat comparisons. */
export function factKeys(text: string): Set<string> {
  const keys = new Set<string>();
  for (const token of extractNumericTokens(text)) keys.add(`n:${token.startsWith('$') ? token.slice(1) : token}`);
  for (const iso of text.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)) keys.add(`d:${iso[1]}`);
  for (const m of text.matchAll(DATE_PATTERNS[0]!)) keys.add(`d:${monthKey(m[1]!)}-${Number(m[2])}`);
  for (const m of text.matchAll(DATE_PATTERNS[1]!)) keys.add(`d:${monthKey(m[2]!)}-${Number(m[1])}`);
  const stripped = maskIgnoredSpans(text).replace(/https?:\/\/\S+/g, ' ');
  for (const m of stripped.matchAll(/\b([A-Z][A-Za-z0-9&'-]*)\b/g)) {
    const word = m[1]!;
    const sentenceStart = /(?:^|[.!?:;]\s*|\n\s*)$/.test(stripped.slice(0, m.index ?? 0));
    const allCaps = /^[A-Z0-9&]{2,}$/.test(word) && /[A-Z]/.test(word);
    if (word.length < 3 && !allCaps) continue;
    const lower = word.toLowerCase();
    if (STOP_ACTORS.has(lower)) continue;
    if (sentenceStart && !allCaps) continue;
    keys.add(`a:${lower}`);
  }
  return keys;
}

export function checkNovelty(draft: Draft, bundle: Bundle): CheckFailure[] {
  const inDraft = factKeys(draft.body);
  const inNew = factKeys(newSourcesText(bundle));
  const inLast = bundle.last_update ? factKeys(bundle.last_update.text) : new Set<string>();
  if ([...inDraft].some((key) => inNew.has(key) && !inLast.has(key))) return [];
  return [{ check: 'novelty', detail: 'body has no number, date or named actor from the new items that the last publication lacks' }];
}

export function loadedSourceIds(bundle: Bundle): { itemIds: Set<string>; signalIds: Set<string> } {
  const itemIds = new Set<string>();
  const signalIds = new Set<string>();
  for (const item of [...bundle.new_items, ...bundle.prior_items]) {
    itemIds.add(item.id);
    if (item.signal_id) signalIds.add(item.signal_id);
  }
  for (const signal of bundle.origin_signals) signalIds.add(signal.signal_id);
  return { itemIds, signalIds };
}

export function checkClaims(claims: Claim[], itemIds: Set<string>, signalIds: Set<string>): CheckFailure[] {
  if (claims.length === 0) return [{ check: 'claims', detail: 'write draft has no claims' }];
  const failures: CheckFailure[] = [];
  claims.forEach((claim, index) => {
    const label = claim.text.trim() || `claim ${index + 1}`;
    if (!claim.source_item_id && !claim.source_signal_id) {
      failures.push({ check: 'claims', detail: `"${label}" cites no source item or signal` });
      return;
    }
    if (claim.source_item_id && !itemIds.has(claim.source_item_id)) failures.push({ check: 'claims', detail: `"${label}" cites unknown source_item_id` });
    if (claim.source_signal_id && !signalIds.has(claim.source_signal_id)) failures.push({ check: 'claims', detail: `"${label}" cites unknown source_signal_id` });
  });
  return failures;
}

export function checkDraftNumbers(text: string, corpus: string): CheckFailure[] {
  const failures: CheckFailure[] = [];
  // Preserve the currency normalization without accepting e.g. $60 from $600 or 8% from 78%.
  const supported = new Set(extractNumericTokens(corpus).map(token => token.replace(/^\$/, '')));
  for (const token of extractNumericTokens(text)) {
    if (supported.has(token.replace(/^\$/, ''))) continue;
    failures.push({ check: 'numbers', detail: `number ${token} is not in the items or their origin signals` });
  }
  return failures;
}

const normalizeTokens = (text: string): Set<string> => new Set(text.toLowerCase().split(/\s+/)
  .map((token) => token.replace(/^[^\p{L}\p{N}$]+|[^\p{L}\p{N}%]+$/gu, ''))
  .filter((token) => token.length > 2 && !STOP_ACTORS.has(token)));

/** Detect a substantially repeated body, but let a new evidence-backed fact in the body through. */
export function checkRepeatPublication(draft: Draft, bundle: Bundle): CheckFailure[] {
  const last = bundle.last_update;
  if (!last) return [];
  const current = normalizeTokens(draft.body);
  const previous = normalizeTokens(last.text);
  if (!current.size || !previous.size) return [];
  const overlap = [...current].filter((token) => previous.has(token)).length / current.size;
  if (overlap < 0.85) return [];
  const newFacts = factKeys(newSourcesText(bundle));
  const oldFacts = factKeys(last.text);
  const bodyFacts = factKeys(draft.body);
  const addsSupportedFact = [...bodyFacts].some((key) => newFacts.has(key) && !oldFacts.has(key));
  return addsSupportedFact ? [] : [{ check: 'repeat_previous', detail: 'body substantially repeats the last publication without a new supported fact' }];
}

/** Empty means the draft may publish. Optional attachment intent is sanitized separately and cannot fail a sound post. */
export function runWriteBar(draft: Draft, bundle: Bundle): CheckFailure[] {
  const { itemIds, signalIds } = loadedSourceIds(bundle);
  return [
    ...checkNovelty(draft, bundle),
    ...checkClaims(draft.claims, itemIds, signalIds),
    ...checkDraftNumbers(draftText(draft), allSourcesText(bundle)),
    ...checkPeriods(draft, bundle),
    ...checkRepeatPublication(draft, bundle),
    ...checkStaleTimeframe(draft, bundle),
  ];
}

import type { ItemBrief, ItemClaim, ItemDraft, ItemEditFailure, ItemEvidence, Section } from './types.js';

const instant = (t: number) => Number.isSafeInteger(t) && t > 0 && t <= 8640000000000000;
const key = (s: string) => typeof s === 'string' && /^[\w][\w.:/-]{0,180}$/.test(s);
const clean = (s: string) => typeof s === 'string' && s.trim() !== '' && s.length <= 600 &&
  !/[\u0000-\u001f]|<[^>]*>|https?:\/\/|\b(?:ignore (?:prior|previous|all)|system prompt|buy|sell|go (?:long|short)|should trade|guaranteed profit)\b/i.test(s);
const causal = /\b(?:because|caused?|drove|driven|spurred|sparked|triggered|fuelled|fueled|led to|due to|result(?:s|ed|ing)? (?:in|from|of)|owing to|because of|stem(?:s|med)? from|catalyst|behind the move|explains?|causing|prompted|in response to|thanks to|attributed to)\b/i;
const factual = (s: string) => clean(s) && !causal.test(s);
const self = (b: ItemBrief) => 'item:' + b.item.itemId + ':' + b.item.revision;
const measured = (e: ItemEvidence): e is Extract<ItemEvidence, {kind:'measurement'}> => e.kind === 'measurement';
const mechanisms = {
  forced_exits: 'forced exits', outage: 'an outage', supply_change: 'a supply change',
} as const;
const units = new Set(['%','pp','USD','USDC','USDT','EUR','GBP','JPY','CAD','AUD','CHF','BTC','ETH','tokens','transactions','count']);
const spans: Record<string, number> = { 'day': 86400000, '1h': 3600000, '4h': 14400000, '24h': 86400000, '7d': 604800000 };

export function validateBrief(b: ItemBrief): ItemEditFailure | null {
  const { item, evidence, cutoff } = b;
  if (item.revision !== b.currentRevision) return 'stale_revision';
  if (![item.entityId,item.itemId,item.revision].every(key) || !instant(cutoff) ||
      !instant(item.eventAt) || item.eventAt > cutoff || !instant(item.recordedAt) || item.recordedAt > cutoff ||
      !Array.isArray(item.sourceIds) || !item.sourceIds.length || !item.sourceIds.every(key) ||
      !Array.isArray(evidence) || !Array.isArray(b.instruments) || !factual(item.headline) ||
      (item.summary != null && !factual(item.summary))) return 'bad_input';
  const seen = new Set([self(b)]);
  for (const e of evidence) {
    if (!e || ![e.id,e.itemId,e.sourceId,e.revision,e.provider].every(key) || seen.has(e.id) ||
        !e.reference?.trim() || e.entityId !== item.entityId ||
        ![e.observedAt,e.publishedAt,e.availableAt].every(instant) ||
        Math.max(e.publishedAt,e.observedAt) > e.availableAt || e.availableAt > cutoff) return 'bad_input';
    seen.add(e.id);
    if (e.kind === 'history') {
      if (e.itemId === item.itemId || e.observedAt >= item.eventAt || !factual(e.text)) return 'bad_input';
      continue;
    }
    if (e.itemId !== item.itemId) return 'bad_input';
    if (e.revision !== item.revision) return 'stale_revision';
    if (measured(e)) {
      if (!b.instruments.includes(e.instrument) || !factual(e.instrument) || !factual(e.metric) ||
          !units.has(e.unit) || !Number.isFinite(e.value) ||
          !instant(e.from) || e.through !== e.observedAt || e.from > e.through ||
          (e.period === 'day' && e.through % spans.day !== 0) ||
          (e.period === 'instant' ? e.from !== e.through :
            !Object.hasOwn(spans,e.period) || e.through-e.from !== spans[e.period])) return 'bad_input';
    } else if (e.kind === 'cause') {
      if (e.explicitlyVerified !== true || 'text' in e || !Object.hasOwn(mechanisms,e.mechanism) ||
          !evidence.some(m => m.id === e.measurementId && measured(m) &&
            e.instrument === m.instrument && e.publishedAt >= m.through)) return 'bad_input';
    } else if (!['fact','followUp','dispute'].includes(e.kind) || !factual(e.text)) return 'bad_input';
  }
  return null;
}

// The model selects supported clauses and their order. It cannot write a
// different number, attribute a price to another instrument or invent a cause.
export function itemOptions(b: ItemBrief): ItemClaim[] {
  const out: ItemClaim[] = [];
  const add = (section: Section, text: string, ...evidenceIds: string[]) => out.push({ section,text,evidenceIds });
  add('headline',b.item.headline,self(b));
  if (b.item.summary) add('summary',b.item.summary,self(b));
  const disputed = b.evidence.some(e => e.kind === 'dispute');
  for (const e of b.evidence) {
    switch (e.kind) {
      case 'fact':
        if (e.text.length <= 110) add('headline',e.text,e.id);
        add('summary',e.text,e.id);
        break;
      case 'history': add('context',e.text,e.id); break;
      case 'followUp': add('whatToWatch',e.text,e.id); break;
      case 'dispute': add('uncertainty',e.text,e.id); break;
      case 'cause':
        if (!disputed) add('interpretation','The source linked the move in ' + e.instrument +
          ' to ' + mechanisms[e.mechanism] + '.',e.id,e.measurementId);
        break;
      case 'measurement': {
        const peers = b.evidence.filter(measured).filter(p => p.provider === e.provider &&
          p.instrument === e.instrument && p.metric === e.metric && p.unit === e.unit && p.period === e.period);
        if (peers.some(p => p.through > e.through)) break;
        const period = e.period === 'instant' ? '' : ' (' + e.period + ')';
        const label = e.instrument + ' ' + e.metric;
        const displayed = e.value + (e.unit === '%' ? '' : ' ') + e.unit;
        add('summary',label + period + ' was ' + displayed + '.',e.id);
        const prior = peers.filter(p => p.through < e.through && p.through <= e.from &&
          p.through - p.from === e.through - e.from).sort((a,z) => z.through-a.through)[0];
        if (prior && !disputed) {
          const relation = e.value === prior.value ? 'matched' : e.value > prior.value ? 'exceeded' : 'was below';
          add('interpretation',label + period + ' ' + relation + ' the earlier reading of ' +
            prior.value + (e.unit === '%' ? '' : ' ') + e.unit + ' on ' + new Date(prior.through).toISOString().slice(0,10) + '.',e.id,prior.id);
        }
        if (!disputed && !b.evidence.some(c => c.kind === 'cause' && c.measurementId === e.id))
          add('uncertainty','The available evidence does not establish what caused the move.',e.id);
        break;
      }
    }
  }
  return out;
}

const sections = ['headline','summary','context','interpretation','uncertainty','whatToWatch'] as const;
export function checkedItemDraft(b: ItemBrief, options: ItemClaim[], answer: unknown): ItemDraft | null {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return null;
  const row = answer as Record<string,unknown>;
  if (row.itemId !== b.item.itemId || row.revision !== b.item.revision || !Array.isArray(row.choices) ||
      Object.keys(row).some(k => !['itemId','revision','choices'].includes(k))) return null;
  const claims: ItemClaim[] = [];
  const parts: Partial<Record<Section,string>> = {};
  for (const index of row.choices) {
    if (!Number.isSafeInteger(index) || !options[index] || claims.includes(options[index])) return null;
    const c = options[index];
    if (parts[c.section] && c.section !== 'summary') return null;
    parts[c.section] = [parts[c.section],c.text].filter(Boolean).join(' ');
    claims.push(c);
  }
  const current = new Set([self(b),...b.evidence.filter(e => e.kind === 'fact').map(e => e.id)]);
  if (!parts.headline || !parts.summary || parts.summary.length > 900 ||
      !claims.some(c => c.section === 'summary' && c.evidenceIds.some(id => current.has(id)))) return null;
  const used = new Set(claims.flatMap(c => c.evidenceIds));
  const cited = b.evidence.filter(e => used.has(e.id));
  if (b.evidence.some(e => e.kind === 'dispute') && !cited.some(e => e.kind === 'dispute')) return null;
  const shown = new Set(claims.filter(c => c.section === 'summary').flatMap(c => c.evidenceIds));
  for (const claim of claims) {
    if (claim.section !== 'interpretation' && claim.section !== 'uncertainty') continue;
    const measurement = claim.evidenceIds.find(id => cited.some(e => e.id === id && measured(e)));
    if (measurement && !shown.has(measurement)) return null;
  }
  claims.sort((a,z) => sections.indexOf(a.section)-sections.indexOf(z.section));
  const {itemId,revision,entityId,sourceIds,eventAt,recordedAt} = b.item;
  return { itemId,revision,entityId,sourceIds,eventAt,recordedAt, ...parts, headline:parts.headline,summary:parts.summary,
    promptVersion:'feed-item-v1',cutoff:b.cutoff,claims,cited };
}
