import { coinIdentity, editorialIdentities, eligibleActionKinds, type EditorialIdentity } from '@myboon/shared/latest-updates';
import type { Bundle, Draft } from './types.js';

// Editorial intent is optional. Be conservative about prose we can verify. Resolve the
// instrument separately in the API, never from a symbol the model supplied.
const SUBJECT = /\b(?:Solana|SOL)(?:['’]s)?(?:\s+(?:token\s+)?price)?\s+(?:is\s+|was\s+|has\s+)?(rose|risen|gained|climbed|rallied|surged|up|fell|fallen|dropped|declined|slid|lost|plunged|down)\s+(?:(?:by|to|below|above)\s+)?(\$\s?\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?\s?%)(?![\w%])/i;
const UP = /^(?:rose|risen|gained|climbed|rallied|surged|up)$/i;
const INTERVAL = /\b(?:over|in|during|for)\s+(?:(?:the\s+)?(?:past|last)\s+)?(\d{1,3})\s*(?:hours?|hrs?|h)\b/i;
const UNCERTAIN = /\b(?:if|may|might|could|would|next|coming|upcoming|will|future|forecast|predicts?|expected)\b/i;

// Display names and symbols can contain regex syntax. Treat them as literals.
const aliases = (identity: EditorialIdentity) => [identity.name, identity.symbol].filter(Boolean)
  .map(value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '(?!)';

function measuredMoves(text: string, hours: number, identity?: EditorialIdentity): Set<string> {
  const moves = new Set<string>();
  for (const sentence of text.split(/[.!?](?!\d)|[;\n]/)) {
    const pattern = identity ? new RegExp(SUBJECT.source.replace('Solana|SOL', () => aliases(identity)), 'i') : SUBJECT;
    const move = pattern.exec(sentence);
    if (!move || UNCERTAIN.test(sentence) || Number(INTERVAL.exec(sentence)?.[1]) !== hours) continue;
    const direction = UP.test(move[1]!) ? 'up' : 'down';
    moves.add(direction + ':' + move[2]!.replace(/[\s,]/g, ''));
  }
  return moves;
}

/** Require the same measured move in the post, a claim and its cited new evidence.
 * Ingestion and publication times are not proxies for when a move happened. */
function supportedEnd(draft: Draft, bundle: Bundle, hours: number, identity?: EditorialIdentity): string | null {
  if (!identity && (bundle.entity.type !== 'asset' || bundle.entity.slug !== 'solana')) return null;
  const body = measuredMoves(draft.body, hours, identity);
  if (body.size !== 1) return null;
  const [move] = body;
  const now = Date.parse(bundle.now);
  if (!Number.isFinite(now)) return null;
  const ends = new Set<string>();
  const observe = (text: string, occurredAt: string | null) => {
    const time = Date.parse(occurredAt ?? '');
    if (!Number.isFinite(time) || time > now || !measuredMoves(text, hours, identity).has(move!)) return;
    ends.add(new Date(Math.floor(time / 3_600_000) * 3_600_000).toISOString());
  };
  const items = new Map(bundle.new_items.map(item => [item.id, item]));
  const signals = new Set(bundle.new_items.map(item => item.signal_id));
  for (const claim of draft.claims) {
    if (!measuredMoves(claim.text, hours, identity).has(move!)) continue;
    const item = claim.source_item_id && items.get(claim.source_item_id);
    if (item) observe([item.title, item.summary, item.note].join('\n'), item.occurred_at);
    if (claim.source_signal_id && signals.has(claim.source_signal_id)) {
      const signal = bundle.origin_signals.find(s => s.signal_id === claim.source_signal_id);
      if (signal) observe([signal.text, signal.excerpt].join('\n'), signal.occurred_at);
    }
  }
  return ends.size === 1 ? [...ends][0]! : null;
}

function approveAssets(draft: Draft, bundle: Bundle): NonNullable<Draft['approvedAssets']> {
  const ranked = bundle.candidateKeys ?? [];
  const verified = bundle.verifiedAssetKey === undefined ? bundle.entity.slug : bundle.verifiedAssetKey;
  const primary = bundle.entity.type === 'asset' ? verified : ranked[0];
  const keys = new Set([...(primary && ranked.includes(primary) ? [primary] : []), ...ranked, ...(draft.assets ?? []).map(request => request.assetKey)]);
  const approved: NonNullable<Draft['approvedAssets']> = [];
  for (const assetKey of keys) {
    const candidate = bundle.eligibleIdentities
      ? bundle.eligibleIdentities.find(i => i.assetKey === assetKey) : coinIdentity(assetKey);
    if (!candidate) continue;
    // Provider tickers can be common words or collide across unrelated coins.
    // Allow only reviewed ticker aliases. Any ambiguous label is unusable as evidence.
    const reviewed = editorialIdentities.some(i => i.assetKey === assetKey);
    const unique = (label: string) => !bundle.ambiguousLabels?.includes(label.toLowerCase());
    const identity = {
      ...candidate,
      symbol: reviewed && unique(candidate.symbol) ? candidate.symbol : '',
      name: unique(candidate.name) && (reviewed || candidate.name.toLowerCase() !== candidate.symbol.toLowerCase())
        ? candidate.name : '',
    };
    const inherited = bundle.entity.type === 'asset' && assetKey === primary && ranked.includes(assetKey);
    const requests = (draft.assets ?? []).filter(request => request.assetKey === assetKey);
    const actor = new RegExp("\\b(?:" + aliases(identity) +
      ")(?:['’]s)?\\s+(?:(?:token|price|network|protocol|validators?|is|has|was)\\s+){0,3}" +
      "(?:rose|risen|gained|climbed|rallied|surged|up|fell|fallen|dropped|declined|slid|lost|plunged|down|launched|launches|shipped|halted|resumed|restarted|approved|reported|announced|added|reached|outage|upgrade|paused|recovered|released|suspended)\\b", "i");
    // For a ranked relationship, accept subject-led reporting (including possessives)
    // across all three texts. A passing reference or a ticker list isn't a subject.
    const subject = new RegExp("(?:^|[.!?\\n])\\s*(?:" + aliases(identity) +
      ")(?:['’]s)?\\s+(?!(?:and|or|vs|also|too)\\b)[a-z]+\\s+\\S", "i");
    const material = (text: string) => actor.test(text) || (assetKey === primary && subject.test(text));
    const sources = bundle.new_items.filter(item => {
      if (inherited) return true;
      if (!requests.some(request => request.sourceItemId === item.id) && assetKey !== primary) return false;
      if (!ranked.includes(assetKey) && !bundle.secondarySubjects?.some(s =>
        s.assetKey === assetKey && s.sourceItemId === item.id)) return false;
      return material(draft.body) && material([item.title,item.summary].join('\n')) &&
        draft.claims.some(c => (c.source_item_id === item.id ||
          (item.signal_id && item.signal_id === c.source_signal_id)) && material(c.text));
    });
    if (!sources.length) continue;
    const request = requests.find(r => sources.some(item => item.id === r.sourceItemId));
    const sourceItemId = request?.sourceItemId ?? sources[0]!.id;
    const hours = request ? request.priceWindowHours : inherited ? draft.priceWindowHours : null;
    const evidence = request ? sources.filter(item => item.id === sourceItemId) : sources;
    const end = hours && Number.isInteger(hours) && hours > 0 && hours <= 168 && identity.instrumentId
      ? supportedEnd(draft, {...bundle, new_items:evidence}, hours, identity) : null;
    approved.push({assetKey, sourceItemId, actionKinds:eligibleActionKinds(assetKey),
      priceWindowHours: end ? hours : null, priceWindowEndsAt:end});
    if (approved.length === 3) break;
  }
  return approved;
}

export function sanitizeDraftIntent(draft: Draft, bundle: Bundle): Draft {
  const hours = draft.priceWindowHours;
  const end = hours !== null && Number.isInteger(hours) && hours >= 1 && hours <= 168
    ? supportedEnd(draft, bundle, hours) : null;
  return { ...draft, ...(bundle.candidateKeys ? {approvedAssets: approveAssets(draft,bundle)} : {}), priceWindowHours: end ? hours : null, priceWindowEndsAt: end };
}
