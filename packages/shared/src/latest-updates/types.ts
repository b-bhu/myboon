/**
 * Response types for `GET /latest-updates`, exactly as in the #623 "API contract".
 * Timestamps are ISO-8601 strings. Internal columns (`claims`, `model`, `run_id`,
 * `visibility`) are never returned and are deliberately not part of these types.
 */

/** One source item behind a latest update (from `latest_update_items` joined to `entity_items`). */
export interface LatestUpdateSource {
  /** `atlas.entity_items.id` (uuid). */
  itemId: string
  title: string
  /** Origin signal link, `https://…`. */
  link: string
  /** ISO-8601 time the source event happened. */
  occurredAt: string
}

/** A published latest update for one entity. */
export interface LatestUpdate {
  /** `atlas.latest_updates.id` (uuid). */
  id: string
  entitySlug: string
  entityName: string
  /** Atlas entity type, for example `asset`, `organization` or `protocol`. */
  entityType: string
  headline: string
  whatHappened: string
  howWeGotHere: string
  whatToWatch: string
  sources: LatestUpdateSource[]
  /**
   * Card image (#670): the `image_url` of the newest linked `atlas.entity_items` row that has a
   * usable one (newest by `occurred_at`, ties by id). Only `https://` URLs of at most 2048
   * characters; otherwise `null`. `GET /latest-updates` always sends it; it is optional here so
   * older fixtures and mocks still type-check.
   */
  imageUrl?: string | null
  /** ISO-8601 publish time. */
  publishedAt: string
}

/** `GET /latest-updates` response. `updates` is empty (HTTP 200) when nothing is live. */
export interface LatestUpdatesResponse {
  updates: LatestUpdate[]
}

/** GET /latest-updates/timeline. No raw evidence links or provider prices. */
export type TimelineUpdate = Pick<LatestUpdate,
  'id' | 'entitySlug' | 'entityName' | 'entityType' | 'headline' | 'publishedAt'> & {
  assets?: TimelineAsset[]
  body: string
  imageUrl: string | null
  asset: { network: 'solana', mint: string, symbol: string } | null
  actions: ('swap' | 'spot' | 'perps')[]
  /** UTC boundaries of the closed hourly candles, oldest first. */
  chart: {
    poolAddress: string
    venue: string
    pair: string
    from: string
    to: string
    interval: '1h'
    currency: 'USD'
  } | null
}

export interface TimelineAsset {
  assetKey: string
  /** Display only. Keep the original symbol for older identity checks. */
  displaySymbol?: string
  symbol: string
  name: string
  mint?: string | null
  instrumentId: string | null
  actions: TimelineUpdate['actions']
  chart: (Pick<NonNullable<TimelineUpdate['chart']>, 'from' | 'to' | 'interval' | 'currency'> & {
    /** Neutral publication context or a measured move. Older posts have neither tag. */
    kind?: 'market' | 'evidence'
  }) | null
}

export interface TimelinePage {
  updates: TimelineUpdate[]
  nextCursor: string | null
}
