/** #1688. Only the kept primary miss crosses this boundary. Never change AnalystHandoff. */
import { createHash } from 'node:crypto';
import type { AnalystHandoff, EntityType, SignalMetadata } from '@myboon/contracts';
import type { EntityProposalConfig } from './config.js';
import { canonicalUrl } from './intake-filter.js';
import type { Db } from './states.js';

export type PrimaryMiss = { signal_id: string; name: string; types: EntityType[] };
type ExceptionCategory = 'confirmed_ipo' | 'major_exploit' | 'formal_regulatory_action';
export type ProposalResult = {
  id: string;
  matched_entity_id: string | null;
  classification: 'existing' | 'proposed' | 'retired' | 'new' | 'review';
  reason: string;
  disposition: 'collecting' | 'awaiting_approval' | 'matched' | 'review' | 'approved' | 'rejected';
  qualifying_rule: ExceptionCategory | 'independent_sources' | null;
  independent_sources: number;
  observations: number;
  evidence_refs: string[];
};

function webUrl(value: string | null | undefined): URL | null {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null;
}

// Scout's source is the feed and source_id is normally the URL. Neither identifies the publisher.
function publisher(signal: SignalMetadata): string | null {
  const ids = signal.raw_ids;
  const repost = /^(?:rt|repost(?:ed)?(?: from)?)\s+@(\w+)\b/i.exec(signal.text?.trim() ?? '');
  const original = ids.original_source ?? ids.syndicated_from ?? repost?.[1];
  if (!original && (ids.repost_of || ids.syndicated || ids.mirror_of || ids.original_url)) return null;
  const value = original ?? (signal.type === 'post' ? ids.handle : ids.outlet);
  const key = value?.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return key && !/^(?:na|unknown|none|anonymous|unspecified|tokensxyz|coingecko|x|twitter)$/.test(key) ? key : null;
}

/** Different hosts can carry the same wire story. Match on any durable document identifier,
 * including the content without tracking links, repost headers or punctuation. */
function documentKeys(s: SignalMetadata, links: string[]): string[] {
  const keys = links.map((link) => 'url:' + link);
  if (s.raw_ids.document_id) keys.push('document:' + s.raw_ids.document_id);
  if (s.raw_hash) keys.push('raw:' + s.raw_hash);
  const text = (s.text || s.excerpt || '').normalize('NFKC').trim().toLowerCase()
    .replace(/^(?:rt|repost(?:ed)?(?: from)?)\s+@\w+\s*:?\s*/, '')
    .replace(/^[^:]{2,40}:\s+/, '')
    .replace(/https?:\/\/\S+|\bvia\s+@\w+\s*$/g, '').replace(/[^\p{L}\p{N}]/gu, '');
  if (text) keys.push('content:' + createHash('sha256').update(text).digest('hex'));
  return keys;
}

/**
 * A headline mentioning an exploit or pointing at an ordinary article is insufficient.
 * Require an explicit assertion in the source text and a direct primary document. Recognize
 * regulator filing/action paths and a named disclosure page from the subject's own outlet.
 * Missing proof (including a bare social post) falls back to ordinary corroboration.
 */
function consequentialReport(s: SignalMetadata, subject: string, origin: string | null, config: EntityProposalConfig): ExceptionCategory | null {
  const link = webUrl(s.link);
  const text = (s.text || s.excerpt || '').trim().toLowerCase();
  if (!origin || link?.protocol !== 'https:' || link.port || !text ||
    /\b(?:rumou?r\w*|unconfirmed|alleged\w*|denies|denied|not|no|may|might|could|would|plans?|consider\w*|potential\w*|possible|likely|expected|predict\w*|reportedly|speculat\w*)\b|\?/.test(text)) return null;

  const name = subject.trim().toLowerCase();
  const host = link.hostname.replace(/^www\./, '');
  const path = link.pathname.toLowerCase();
  const sec = host === 'sec.gov';
  if ((sec && /^\/(?:enforcement-litigation|litigation|newsroom\/press-releases)\/.+/.test(path))
    || (host === 'cftc.gov' && /^\/pressroom\/pressreleases\/.+/.test(path))) {
    const regulator = sec ? 'sec' : 'cftc';
    const target = text.replace(/^(?:sec|cftc) (?:charges|fines|sanctions|files charges against) /, '');
    if (text.startsWith(regulator + ' ') && target !== text && target.startsWith(name) &&
      /^(?:$|[,.!]| (?:with|for|over|and|in) )/.test(target.slice(name.length))) {
      return 'formal_regulatory_action';
    }
  }
  if (!text.startsWith(name + ' ')) return null;
  const claim = text.slice(name.length + 1);
  const issuer = config.issuerHosts.get(link.hostname) === name && origin === name.replace(/[^\p{L}\p{N}]+/gu, '');
  const filing = sec && /^\/archives\/edgar\/data\/\d+\/.+/.test(path);
  if ((filing || (issuer && /\b(?:ipo|initial-public-offering)\b/.test(path))) &&
      /^(?:announces|confirms|prices|completes|files for) (?:its |an )?(?:ipo|initial public offering)(?:[.!]|$| (?:at|on|priced|raising) )/.test(claim)) {
    return 'confirmed_ipo';
  }
  if (issuer && /\b(?:incident|postmortem|post-mortem|exploit)\b/.test(path) &&
      /^(?:confirms|discloses|reports|suffered) (?:a )?major exploit(?:[.!]|$| (?:of its|on its|affecting its|draining|costing) )/.test(claim)) {
    return 'major_exploit';
  }
  return null;
}

export function proposalEvidence(s: SignalMetadata, subject: string, config: EntityProposalConfig) {
  const links = [s.raw_ids.original_url, s.raw_ids.canonical_url, s.link, s.source_id]
    .map((link) => canonicalUrl(webUrl(link)?.href)).filter((link): link is string => !!link);
  const origin = publisher(s);
  const category = consequentialReport(s, subject, origin, config);
  return {
    original_source: origin,
    canonical_link: links[0] ?? null,
    document_keys: [...new Set(documentKeys(s, links))],
    exception_category: category,
    primary_reference: category ? s.link : null,
  };
}

/** One SQL statement, even with a pooled connection. The DB binds the actual decision UUID,
 * normalizes via atlas.norm_alias and rechecks canonical identities and evidence under lock. */
export async function stageEntityMiss(db: Db, handoff: AnalystHandoff, miss: PrimaryMiss, config: EntityProposalConfig): Promise<ProposalResult | undefined> {
  if (handoff.signal_id !== miss.signal_id || handoff.entity || handoff.decision !== 'keep') throw new Error('Invalid primary miss');
  const evidence = proposalEvidence(handoff.signal, miss.name, config);
  const result = await db.query<{ proposal: ProposalResult | null }>(
    'select atlas.save_entity_miss($1::jsonb, $2::jsonb) as proposal',
    [JSON.stringify(handoff), JSON.stringify({ ...miss, ...evidence })],
  );
  return result.rows[0].proposal ?? undefined;
}
