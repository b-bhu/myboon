/** #1687. Only read explicitly approved batches. No provider lookups or identity inference. */
import { ENTITY_TYPES, type EntityType } from '@myboon/contracts';
import type pg from 'pg';

// One parameterized SELECT outside the claim/apply transactions. pg's per-query
// read timeout discards a stalled pool connection without changing other queries.
export const PROFILE_QUERY_MS = 1_500;
// UTF-8 bytes of the complete JSON sent to both models, including provenance.
// Keep facts in the order below, then research by capability. Never cut a citation.
export const PROFILE_MAX_BYTES = 4_096;

export type ProfileApproval = {
  entity_id: string; batch_id: string; approved_at: string; revoked_at?: string | null;
};

const common = ['description', 'purpose', 'subtype', 'role', 'scope', 'disambiguation', 'official_links'] as const;
const protocol = [
  'networks', 'token', 'products', 'mechanics', 'revenue_model', 'value_capture', 'utility', 'control',
  'dependencies', 'risks', 'classification', 'architecture', 'execution', 'security', 'gas_asset',
  'economics', 'chain_id', 'provider_ids', 'official_repositories',
] as const;
const fieldsByType = {
  organization: [
    'business', 'industry', 'founding_year', 'headquarters', 'hq', 'leadership', 'revenue_model',
    'products', 'segments', 'control', 'risks', 'exchange', 'ticker', 'issuer_id', 'cik',
  ],
  protocol,
  asset: ['issuer', 'underlying', 'symbol', ...protocol],
  person: ['affiliations', 'occupation'],
  topic: ['definition'],
  place: ['jurisdiction', 'region'],
  event: ['organizer', 'location'],
  product: ['developer', 'networks', 'utility', 'dependencies', 'risks'],
  regulation: ['jurisdiction', 'regulator', 'requirements'],
} as const satisfies Record<EntityType, readonly string[]>;

type Field = typeof common[number] | typeof fieldsByType[EntityType][number];
type Provenance = {
  batch_id: string; source_batch: string; recorded_at: string;
  sources: string[]; origin?: string; observed_at?: string; effective_at?: string;
};
type Fact = Provenance & { value: string | string[] | number };
type Research = Provenance & {
  capability: string; provider: string; selector: string; metric?: string; verified: true;
};
export type EntityProfile = { fields: Partial<Record<Field, Fact>>; research: Research[] };
export type ProfileResult =
  | { availability: 'available' | 'partial'; profile: EntityProfile; reason: 'ok' | 'filtered' }
  | { availability: 'missing'; profile: null; reason: 'no_eligible_facts' }
  | { availability: 'unavailable'; profile: null; reason: 'invalid_input' | 'read_failed' | 'timeout' };

type Data = Record<string, unknown>;
const record = (x: unknown): x is Data => typeof x === 'object' && x !== null && !Array.isArray(x);
export const isEntityId = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);

// Defense in depth even for approved data. Reject the whole entry instead of
// editing its evidence or exposing a token embedded in a reference or selector.
export function hasCredential(text: string): boolean {
  // Ordinary industry names can start with "Basic". A Basic credential
  // decodes to a username and password separated by a colon.
  for (const match of text.matchAll(/\bbasic\s+([a-z0-9+/]+={0,2})/gi)) {
    if (Buffer.from(match[1]!, 'base64').includes(':')) return true;
  }
  return /\bbearer\s+\S/i.test(text) ||
    /(?:authorization|api[ _-]?key|password|token|secret|credential|private[ _-]?key)["'\s]*[:=]/i.test(text) ||
    /-----BEGIN [\w ]*PRIVATE KEY-----/.test(text) ||
    /(?:gh[pousr]_|github_pat_|sk-|sb_secret_|sk_live_|xox[baprs]-)[\w-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{35}/.test(text) ||
    /eyJ[\w-]+\.[\w-]+\.[\w-]+/.test(text);
}
const identifier = (x: unknown): x is string =>
  typeof x === 'string' && /^[\w][\w.:-]{0,255}$/.test(x) && !x.includes('..') && !hasCredential(x);

// Compare UTC strings at Postgres microsecond precision. Date.parse alone silently
// normalizes impossible calendar dates and loses sub-millisecond differences.
export function utcCutoff(value: unknown): string | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? utcCutoff(value.toISOString()) : null;
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,6}))?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!match || match[1]!.startsWith('0000-')) return null;
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime()) || !new Date(match[1]!).toISOString().startsWith(match[1]!)) return null;
  // An offset can push the normalized timestamp outside the sortable four-digit range.
  if (instant.getUTCFullYear() < 1 || instant.getUTCFullYear() > 9999) return null;
  return instant.toISOString().slice(0, -1) + (match[2] ?? '').padEnd(6, '0').slice(3) + 'Z';
}

function approvedBatches(approvals: readonly ProfileApproval[], id: string, cutoff: string) {
  const seen = new Set<string>();
  const approved = new Set<string>();
  for (const entry of approvals) {
    if (!record(entry) || typeof entry.entity_id !== 'string' || entry.entity_id.toLowerCase() !== id || !identifier(entry.batch_id)) continue;
    const { batch_id, approved_at, revoked_at } = entry;
    // Machine approvals have one authority. A legacy override cannot revive a revoked batch.
    if (batch_id.startsWith('machine.')) continue;
    const start = utcCutoff(approved_at);
    const end = utcCutoff(revoked_at);
    // One approval interval per immutable batch. Ambiguous overrides fail closed.
    const unknownKeys = Object.keys(entry).some(key => !['entity_id', 'batch_id', 'approved_at', 'revoked_at'].includes(key));
    if (seen.has(batch_id) || unknownKeys || !start || start > cutoff || (revoked_at != null && (!end || end <= cutoff))) {
      approved.delete(batch_id);
    } else {
      approved.add(batch_id);
    }
    seen.add(batch_id);
  }
  return approved;
}

export function reference(value: unknown): value is string {
  if (identifier(value)) return true;
  if (typeof value !== 'string' || !value.startsWith('https://') || value.length > 1024 || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash && !hasCredential(decodeURIComponent(value));
  } catch {
    return false;
  }
}

function eligibleDate(value: unknown, cutoff: string): string | null {
  if (typeof value !== 'string') return null;
  const date = utcCutoff(value.length === 10 ? value + 'T00:00:00Z' : value);
  return date && date <= cutoff ? date : null;
}

type Batch = Pick<Provenance, 'batch_id' | 'source_batch' | 'recorded_at'>;
function provenance(entry: Data, batch: Batch, cutoff: string): Provenance | null {
  const sources = entry.sources ?? [entry.source_ref];
  if (!Array.isArray(sources) || !sources.length || !sources.every(reference)) return null;
  if (entry.origin != null && !identifier(entry.origin)) return null;
  const result: Provenance = { ...batch, sources };
  if (entry.origin) result.origin = entry.origin;
  if (entry.observed_at != null) {
    const date = eligibleDate(entry.observed_at, cutoff);
    if (!date) return null;
    result.observed_at = date;
  }
  for (const key of ['effective_at', 'effective_date', 'effective_from']) {
    if (entry[key] == null) continue;
    const date = eligibleDate(entry[key], cutoff);
    if (!date) return null;
    result.effective_at = date;
  }
  return result;
}

// Only scalars or a flat list of strings. Never pass an arbitrary document or
// provider response through a permitted key.
export function factValue(field: string, value: unknown, cutoff: string): Fact['value'] | null {
  if (field === 'founding_year') {
    if ((typeof value !== 'number' && typeof value !== 'string') || !/^\d{4}$/.test(String(value))) return null;
    return Number(value) > 0 && Number(value) <= Number(cutoff.slice(0, 4)) ? value : null;
  }
  if (field === 'chain_id' && typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
  const isLink = field === 'official_links' || field === 'official_repositories';
  const valid = (v: unknown): v is string =>
    typeof v === 'string' && !!v.trim() && !hasCredential(v) && (isLink ? reference(v) : !v.includes('://'));
  if (Array.isArray(value)) return value.length && value.every(valid) ? value : null;
  return valid(value) ? value : null;
}

function descriptor(entry: unknown, batch: Batch, cutoff: string): Research | null {
  if (!record(entry)) return null;
  const { provider, selector, metric } = entry;
  const capability = entry.capability ?? metric;
  if (!identifier(capability) || !identifier(provider) || !identifier(selector)) return null;
  if (metric != null && !identifier(metric)) return null;
  if (entry.verified !== true && entry.verification_status !== 'verified') return null;
  if ((entry.verified != null && entry.verified !== true) ||
      (entry.verification_status != null && entry.verification_status !== 'verified')) return null;
  const source = provenance(entry, batch, cutoff);
  return source ? { capability, provider, selector, ...(metric ? { metric } : {}), verified: true, ...source } : null;
}

const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8');
const missing: ProfileResult = { availability: 'missing', profile: null, reason: 'no_eligible_facts' };

function merge(rows: Data[], id: string, cutoff: string, approved: Set<string>): ProfileResult {
  const eligible = rows.flatMap(row => {
    if (!record(row)) return [];
    const recorded_at = utcCutoff(row.recorded_at);
    const { entity_type, batch_id, source_batch, fields, research, review_flags, proposed_subtype } = row;
    if (row.entity_id !== id || !identifier(batch_id) || !approved.has(batch_id) ||
        !recorded_at || recorded_at > cutoff || !identifier(source_batch) ||
        !ENTITY_TYPES.some(type => type === entity_type) || (proposed_subtype != null && !identifier(proposed_subtype)) ||
        !record(fields) || !Array.isArray(research) || !Array.isArray(review_flags) || review_flags.length) return [];
    return [{ batch: { batch_id, source_batch, recorded_at }, type: entity_type as EntityType, fields, research }];
  });
  eligible.sort(({ batch: a }, { batch: b }) =>
    a.recorded_at === b.recorded_at ? (a.batch_id === b.batch_id ? 0 : a.batch_id < b.batch_id ? -1 : 1) :
      (a.recorded_at > b.recorded_at ? -1 : 1));
  if (!eligible.length) return missing;
  const allowed = [...common, ...fieldsByType[eligible[0]!.type]];
  const facts = new Map<Field, Fact>();
  const capabilities = new Map<string, Research>();
  let filtered = eligible.length !== rows.length;
  for (const { batch, fields, research } of eligible) {
    for (const key of allowed) {
      if (facts.has(key) || !Object.hasOwn(fields, key)) continue;
      const entry = fields[key];
      const source = record(entry) && provenance(entry, batch, cutoff);
      const value = record(entry) ? factValue(key, entry.value, cutoff) : null;
      const fact = source && value !== null ? { value, ...source } : null;
      if (fact && size({ fields: { [key]: fact }, research: [] }) <= PROFILE_MAX_BYTES) facts.set(key, fact);
      else filtered = true;
    }
    for (const entry of research) {
      const item = descriptor(entry, batch, cutoff);
      if (!item || size({ fields: {}, research: [item] }) > PROFILE_MAX_BYTES) filtered = true;
      else if (!capabilities.has(item.capability)) capabilities.set(item.capability, item);
    }
  }

  const profile: EntityProfile = { fields: {}, research: [] };
  for (const key of allowed) {
    const fact = facts.get(key);
    if (!fact) continue;
    profile.fields[key] = fact;
    if (size(profile) > PROFILE_MAX_BYTES) {
      delete profile.fields[key];
      filtered = true;
    }
  }
  for (const key of [...capabilities.keys()].sort()) {
    profile.research.push(capabilities.get(key)!);
    if (size(profile) > PROFILE_MAX_BYTES) {
      profile.research.pop();
      filtered = true;
    }
  }
  if (!Object.keys(profile.fields).length && !profile.research.length) return missing;
  return { availability: filtered ? 'partial' : 'available', profile, reason: filtered ? 'filtered' : 'ok' };
}

/** Normalize rows from the restricted read_approved_profiles function only. */
export function approvedMachineProfile(rows: Data[], entityId: string, asOf: Date): EntityProfile | null {
  const cutoff = utcCutoff(asOf);
  if (!cutoff || !isEntityId(entityId)) return null;
  const approved = new Set(rows.flatMap(row =>
    typeof row.batch_id === 'string' && row.batch_id.startsWith('machine.') ? [row.batch_id] : []));
  return merge(rows, entityId.toLowerCase(), cutoff, approved).profile;
}

type Reader = Pick<pg.Pool, 'query'> & Partial<Pick<pg.Pool, 'totalCount' | 'idleCount' | 'options'>>;

export async function loadEntityProfile(
  db: Reader, entityId: string, asOf: Date | string, approvals?: readonly ProfileApproval[],
  durable = approvals === undefined,
): Promise<ProfileResult> {
  const cutoff = utcCutoff(asOf);
  if (!isEntityId(entityId) || !cutoff || (approvals !== undefined && !Array.isArray(approvals))) {
    return { availability: 'unavailable', profile: null, reason: 'invalid_input' };
  }
  const id = entityId.toLowerCase();
  const approved = approvedBatches(approvals ?? [], id, cutoff);
  if (!approved.size && !durable) return missing;

  // query_timeout starts once pg has a client. Don't queue behind a full pool,
  // and bound the caller's wait even if a new connection is slow to open.
  if (db.idleCount === 0 && db.totalCount !== undefined && db.options && db.totalCount >= db.options.max) {
    return { availability: 'unavailable', profile: null, reason: 'timeout' };
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    const query = {
      text: durable ? (approved.size ? COMBINED_QUERY : MACHINE_QUERY) : SELECT_QUERY,
      values: approved.size ? [id, cutoff, [...approved]] : [id, cutoff],
      query_timeout: PROFILE_QUERY_MS,
    };
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Query read timeout')), PROFILE_QUERY_MS);
    });
    const { rows } = await Promise.race([db.query<Data>(query), deadline]);
    if (durable) for (const row of rows) {
      if (typeof row.batch_id === 'string' && row.batch_id.startsWith('machine.')) approved.add(row.batch_id);
    }
    return merge(rows, id, cutoff, approved);
  } catch (error) {
    const timeout = record(error) && (error.code === '57014' || error.message === 'Query read timeout');
    return { availability: 'unavailable', profile: null, reason: timeout ? 'timeout' : 'read_failed' };
  } finally {
    clearTimeout(timer);
  }
}

const SELECT_QUERY = `
  select k.entity_id, k.batch_id::text, k.entity_type::text, k.proposed_subtype::text, k.fields, k.research,
         k.review_flags, k.source_batch,
         to_char(k.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as recorded_at
    from atlas.entity_knowledge k
    join atlas.entities e on e.id = k.entity_id and e.type = k.entity_type
   where k.entity_id = $1::uuid and k.recorded_at <= $2::timestamptz and k.batch_id::text = any($3::text[])`;

// The restricted function joins the exact approval interval at the same snapshot
// and microsecond cutoff as the facts. No access to the staging or audit tables.
const MACHINE_QUERY = `select * from atlas.read_approved_profiles($1::uuid, $2::timestamptz)`;
const COMBINED_QUERY = `${MACHINE_QUERY} union all
  select * from atlas.read_legacy_profiles($1::uuid, $2::timestamptz, $3::text[])`;
