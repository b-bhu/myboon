import { z } from 'zod';

import { ENTITY_TYPES, ANGLES } from './analyst-output.js';

/**
 * #571 the complete signal as stored in atlas.signals, unchanged: one shape for every signal type
 * scout produces, so the entity manager never re-reads the link. Fields mirror the table columns;
 * timestamps are ISO strings. Scout stores no article body today: `text` is the article title or
 * the full post text, `excerpt` is `text` cut to 500 chars.
 */

/** raw_ids keys scout-news writes (#561); any other string key is kept as is. */
export const signalRawIdsSchema = z
  .object({
    /** Image URL of the article or post. */
    image: z.string().optional(),
    author: z.string().optional(),
    /** Internal provenance ('coingecko' | 'x'); never shown to readers (#559). */
    feed_source: z.string().optional(),
    outlet: z.string().optional(),
    handle: z.string().optional(),
    /** Comma-joined CoinGecko coin ids. */
    coingecko: z.string().optional(),
  })
  .catchall(z.string());

const iso = z.iso.datetime({ offset: true });

export const signalMetadataSchema = z.object({
  signal_id: z.string().min(1),
  schema_version: z.number().int(),
  source: z.string().min(1),
  source_id: z.string().min(1),
  type: z.enum(['post', 'price_move', 'onchain_event', 'news']),
  priority: z.number().int(),
  occurred_at: iso.nullable(),
  fetched_at: iso,
  text: z.string().nullable(),
  /** Per-type numbers (post likes, price change_pct, onchain amount...); {} for news. */
  numbers: z.record(z.string(), z.number()),
  link: z.string().nullable(),
  raw_ids: signalRawIdsSchema,
  unusual_score: z.number().nullable(),
  excerpt: z.string().nullable(),
  raw_hash: z.string().nullable(),
  created_at: iso,
});

export type SignalMetadata = z.output<typeof signalMetadataSchema>;

/** Schema version of the analyst handoff (#571). */
export const ANALYST_HANDOFF_SCHEMA_VERSION = 1;

/** The analyst's one entity pick (the article's main subject), or null when it found none. */
const handoffEntitySchema = z.object({
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  type: z.enum(ENTITY_TYPES),
  angle: z.enum(ANGLES),
  note: z.string(),
});

/**
 * #571 where the analyst stops: keep/ignore/unclear, the entity pick (or none) and the full signal.
 * No item, no summary: the entity manager decides what the signal means for the entity.
 */
export const analystHandoffSchema = z
  .object({
    schema_version: z.literal(ANALYST_HANDOFF_SCHEMA_VERSION),
    analyst_version: z.string().min(1),
    signal_id: z.string().min(1),
    decision: z.enum(['keep', 'ignore', 'unclear']),
    reason: z.string().min(1),
    entity: handoffEntitySchema.nullable(),
    signal: signalMetadataSchema,
  })
  .refine((h) => h.signal.signal_id === h.signal_id, { path: ['signal', 'signal_id'], message: 'signal must be the handed-over signal' })
  .refine((h) => h.decision === 'keep' || h.entity === null, { path: ['entity'], message: 'only keep carries an entity' });

export type AnalystHandoff = z.output<typeof analystHandoffSchema>;

export function parseAnalystHandoff(input: unknown): AnalystHandoff {
  return analystHandoffSchema.parse(input);
}

/** #1712. A measurement is never a Scout signal. Keep #571's wire format
 * intact and discriminate before parsing, so malformed market data cannot
 * fall through to the more permissive legacy parser. */
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const instant = z.number().int().positive().max(8640000000000000);
const identifier = z.string().regex(/^[A-Za-z0-9][\w.:-]{0,119}$/);
const canonicalId = z.uuid().refine(id => id === id.toLowerCase());
const citation = z.string().trim().min(1).max(2048);
export const marketHandoffSchema = z.strictObject({
  kind: z.literal('market'),
  schema_version: z.literal(1),
  key: z.string(),
  investigationId: digest,
  observationId: digest,
  receiptId: digest,
  evidenceVersion: z.number().int().positive(),
  policy: z.literal('market-watch-v1'),
  entityId: canonicalId,
  instrument: z.strictObject({
    verified: z.literal(true), assetId: canonicalId, instrumentId: identifier,
    provider: z.enum(['hyperliquid','coingecko']), venue: identifier,
    market: z.enum(['perp','spot']), currency: z.string().regex(/^[A-Z]{3,6}$/),
    baseUnit: identifier, network: identifier.optional(), contract: identifier.optional(),
  }),
  start: instant, close: instant, availableAt: instant, cutoff: instant,
  direction: z.enum(['up','down']), changePct: z.number().finite(),
  windowId: citation,
  evidenceIds: z.array(citation).min(1),
  origin: z.strictObject({ provider: identifier, references: z.array(citation).min(1) }),
}).refine(h => h.key === marketHandoffKey(h.investigationId,h.evidenceVersion) &&
  h.evidenceIds.includes(h.windowId) && h.evidenceIds.length === new Set(h.evidenceIds).size &&
  h.close <= h.availableAt && h.availableAt <= h.cutoff &&
  [3600000,14400000].includes(h.close - h.start) &&
  Math.sign(h.changePct) === (h.direction === 'up' ? 1 : -1) &&
  h.instrument.provider === h.instrument.venue && h.instrument.provider === h.origin.provider &&
  (h.instrument.provider === 'hyperliquid'
    ? h.instrument.market === 'perp' && h.instrument.currency === 'USD' && !h.instrument.network && !h.instrument.contract
    : h.instrument.market === 'spot' && /^[a-z0-9][a-z0-9-]*$/.test(h.instrument.instrumentId) &&
      !!h.instrument.network === !!h.instrument.contract),
{ message: 'Invalid market evidence identity, direction or time' });

export function marketHandoffKey(investigationId: string, version: number) {
  return 'market:' + investigationId + ':' + version;
}
export type MarketHandoff = z.output<typeof marketHandoffSchema>;
export type MarketMode = 'disabled' | 'shadow' | 'live';
export function parseEntityHandoff(input: unknown) {
  if (input && typeof input === 'object' && 'kind' in input)
    return { kind: 'market', handoff: marketHandoffSchema.parse(input) } as const;
  return { kind: 'news', handoff: parseAnalystHandoff(input) } as const;
}
