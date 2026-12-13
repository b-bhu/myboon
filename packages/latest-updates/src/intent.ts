import { coinIdentity, type EditorialIdentity } from '@myboon/shared/latest-updates';
import type { Bundle, Draft } from './types.js';

// Editorial intent is optional. Be conservative about prose we can verify. Resolve the
// instrument separately in the API, never from a symbol the model supplied.
const SUBJECT = /\b(?:Solana|SOL)(?:['’]s)?(?:\s+(?:token\s+)?price)?\s+(?:is\s+|was\s+|has\s+)?(rose|risen|gained|climbed|rallied|surged|up|fell|fallen|dropped|declined|slid|lost|plunged|down)\s+(?:(?:by|to|below|above)\s+)?(\$\s?\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?\s?%)(?![\w%])/i;
const UP = /^(?:rose|risen|gained|climbed|rallied|surged|up)$/i;
const INTERVAL = /\b(?:over|in|during|for)\s+(?:(?:the\s+)?(?:past|last)\s+)?(\d{1,3})\s*(?:hours?|hrs?|h)\b/i;
const UNCERTAIN = /\b(?:if|may|might|could|would|next|coming|upcoming|will|future|forecast|predicts?|expected)\b/i;

function measuredMoves(text: string, hours: number, identity?: EditorialIdentity): Set<string> {
  const moves = new Set<string>();
  for (const sentence of text.split(/[.!?](?!\d)|[;\n]/)) {
    const pattern = identity ? new RegExp(SUBJECT.source.replace('Solana|SOL', identity.name + '|' + identity.symbol), 'i') : SUBJECT;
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
  const seen = new Set<string>();
  const approved: NonNullable<Draft['approvedAssets']> = [];
  for (const request of draft.assets ?? []) {
    const { assetKey, sourceItemId, priceWindowHours: hours } = request;
    const identity = coinIdentity(assetKey);
    const item = bundle.new_items.find(i => i.id === sourceItemId);
    if (!identity || !item || !(bundle.candidateKeys?.includes(assetKey) || bundle.secondarySubjects?.some(s => s.assetKey === assetKey && s.sourceItemId === sourceItemId)) || seen.has(assetKey)) continue;
    // A material subject is the actor of a reported change, not just a token mentioned in passing.
    const actor = new RegExp("\\b(?:" + identity.name + "|" + identity.symbol +
      ")(?:['’]s)?\\s+(?:(?:token|price|network|protocol|validators?|is|has|was)\\s+){0,3}" +
      "(?:rose|risen|gained|climbed|rallied|surged|up|fell|fallen|dropped|declined|slid|lost|plunged|down|launched|launches|shipped|halted|resumed|restarted|approved|reported|announced|added|reached|outage|upgrade|paused|recovered|released|suspended)\\b", "i");
    const claims = draft.claims.filter(c => (c.source_item_id === item.id ||
      (item.signal_id && item.signal_id === c.source_signal_id)) && actor.test(c.text));
    if (!claims.length || !actor.test(draft.body) || !actor.test([item.title,item.summary].join('\n'))) continue;
    const end = hours && Number.isInteger(hours) && hours > 0 && hours <= 168 && identity.instrumentId
      ? supportedEnd({...draft, claims}, {...bundle, new_items:[item]}, hours, identity) : null;
    seen.add(assetKey);
    approved.push({...request, priceWindowHours: end ? hours : null, priceWindowEndsAt:end});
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
