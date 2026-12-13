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
