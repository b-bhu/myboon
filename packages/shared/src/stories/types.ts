/**
 * Shared types for Story spot and perpetual markets:
 * `StoryMarket` on `GET /stories` and `GET /stories/:storySlug`, and the
 * candles payload for `GET /market/hyperliquid/candles`.
 */

/** A verified global coin or a linked perpetual. The symbol doubles as a cache and marker key. */
export interface StoryMarket {
  /** Exact CoinGecko instrument (`coin:bitcoin`) or Hyperliquid name (`BTC`, `xyz:CL`). */
  symbol: string
  attribution?: string
  /** Chip text, e.g. `BTC`, `WTI`. */
  displaySymbol: string
  /** Long name, e.g. `Bitcoin`, `WTI crude oil`. */
  displayName: string
  /** Link rank, 1 = lead. */
  rank: 1 | 2 | 3
  /** USD quote, null if missing or expired for this source. */
  price: number | null
  /** Daily percentage move, null whenever price is null. */
  change24hPct: number | null
  /** ISO time of the price snapshot; null whenever price is null. */
  asOf: string | null
}

/** Identifiers from the verified registry. A ticker alone never selects a chart. */
export type StoryAssetInstrument = {
  instrumentId: string
  currency: string
  baseUnit: string
} & (
  | { provider: 'hyperliquid'; market: 'perp' }
  | { provider: 'coingecko'; market: 'spot'; network?: string; contract?: string }
)

export type StoryAssetLink = {
  assetId: string
  name: string
  symbol: string
  type: string
  instrument: StoryAssetInstrument | null
} & (
  | { role: 'primary' }
  | {
      role: 'secondary'
      sourceItemId: string
      category: 'technical' | 'commercial' | 'reaction'
      reason: string
      observedAt: string
      expiresAt: string
    }
)

/** Public attribution only. All dates on Stories responses are ISO strings. */
export interface StoryItemSource {
  kind: 'original' | 'history' | 'fact' | 'followUp' | 'dispute' | 'cause' | 'measurement'
  itemId: string
  revision: string
  publisher: string
  label: string
  link: string | null
  observedAt: string
  publishedAt: string
  availableAt: string
  measurement?: {
    instrument: string
    metric: string
    value: number
    unit: string
    period: string
    from: string
    through: string
  }
}

export interface StoryItemReport {
  itemId: string
  revision: string
  headline: string
  summary: string
  context?: string
  interpretation?: string
  uncertainty?: string
  whatToWatch?: string
}

/** Additive event on edition-enabled Story detail and the direct item read. */
export interface StoryItem {
  id: string
  itemId: string
  revision: string
  eventAt: string
  originalTitle: string
  text: string
  imageUrl: string | null
  imageKind: 'content' | 'source_avatar' | null
  imageAttribution: string | null
  report: StoryItemReport | null
  /** Original attribution followed by cited evidence, in reading order. */
  sources: StoryItemSource[]
  /** Historical associations only. Current eligibility belongs to the Story. */
  itemAssets: StoryAssetLink[]
}

export interface StoryEditionFields {
  entityId: string
  currentAssets: StoryAssetLink[]
}

/** GET /stories/:storySlug/items/:itemId */
export interface StoryItemResponse extends StoryEditionFields {
  storySlug: string
  item: StoryItem
}

/** GET /stories/legacy/:latestId. Transient errors use HTTP 503. */
export type StoryLatestDestination =
  | { status: 'mapped'; storySlug: string; itemId: string }
  | { status: 'legacy-only' }
  | { status: 'unavailable' }

/**
 * One OHLCV candle, matching the app chart's `MarketCandle`
 * (`apps/hybrid-expo/features/charts/market-chart.types.ts`) with volume kept
 * required but nullable.
 */
export interface MarketCandle {
  timeMs: number
  open: number
  high: number
  low: number
  close: number
  volume: number | null
}

export interface StoryMarker {
  id: string
  occurredAt: string
  kind: 'development' | 'update'
  text: string
  developmentId?: string
  updateId?: string
}

/** `GET /market/hyperliquid/candles` response. `candles` is oldest first. */
export interface HyperliquidCandlesResponse {
  symbol: string
  interval: string
  candles: MarketCandle[]
}

/** Present together on an opted-in ranked list. Recency retains the V4 envelope. */
export interface RankedStoriesMetadata {
  editionId: string
  asOf: string
  nextCursor: string | null
}

export interface RankedStoryFields {
  rank: number
  score: number
  selectedItemId: string
  reason: string
}

/** Internal discovery inputs and results. Never serialized on the public Stories routes. */
export interface DiscoveryObservation {
  itemId: string
  symbol: string
  asOf: string
  price: number | null
  change24hPct: number | null
}

export interface DiscoveryEvidence {
  itemId: string
  mainEntityId: string
  entityName: string
  entitySlug: string
  storyRevision: string
  signalId: string | null
  /** Additional origin links on this specific item, when provided by the snapshot. */
  originSignalIds?: string[]
  headline: string
  summary: string | null
  occurredAt: string
  createdAt: string
  market: { observation: DiscoveryObservation } | { missing: 'no_observation_at_cutoff' }
}

export interface DiscoveryCandidate extends DiscoveryEvidence {
  /** Resolve against the selection's evidence table. Excludes the candidate itself. */
  contextItemIds: string[]
  /** Source location of the new consequence when an older incident was renewed. */
  newFact?: { field: 'headline' | 'summary', start: number, end: number }
}

export interface DiscoveryGroup {
  groupId: string
  members: DiscoveryCandidate[]
}

export type DiscoveryVote =
  | { choice: 'same' | 'distinct' | 'uncertain', sameProbability: number }
  | { error: 'unavailable' | 'malformed' }

export interface DiscoveryPair {
  itemIds: [string, string]
  forward: DiscoveryVote
  reverse: DiscoveryVote
}

export interface DiscoveryDiagnostics {
  model: string
  promptVersion: string
  calls: number
  pairs: DiscoveryPair[]
  untestedPairs: number
  missingComparisons: number
  orientationDisagreements: number
  renewals: {
    itemId: string
    decision: 'independent' | 'renewed' | 'recap' | 'uncertain' | 'unavailable' | 'malformed'
    newFact?: DiscoveryCandidate['newFact']
  }[]
  exclusions: {
    itemId: string | null
    reason: 'invalid_row' | 'invalid_time' | 'outside_window' | 'late_arrival' | 'inactive_entity'
      | 'invalid_entity' | 'inactive_item' | 'merged' | 'missing_text' | 'hidden'
      | 'recap' | 'unresolved_renewal'
  }[]
}

export interface DiscoverySelection {
  version: 1
  cutoff: string
  status: 'ok' | 'degraded'
  groups: DiscoveryGroup[]
  /** Public seven-day evidence, keyed by itemId. Only the group members compete. */
  evidence: DiscoveryEvidence[]
  diagnostics: DiscoveryDiagnostics
}

/** Internal edition candidate. The development and reason cite this exact revision. */
export interface DiscoveryRankedItem {
  rank: number
  score: number
  groupId: string
  mainEntityId: string
  itemId: string
  storyRevision: string
  headline: string
  reason: string
  occurredAt: string
  signalIds: string[]
  sourceCount: number
}

export interface DiscoveryRanking {
  version: 1
  cutoff: string
  status: 'ok' | 'failed'
  /** Only a complete result from an approved production policy can replace an edition. */
  publishable: boolean
  ordered: DiscoveryRankedItem[]
  firstPage: DiscoveryRankedItem[]
  coverage: {
    members: number
    groups: number
    comparedMembers: number
    connected: boolean
    plannedPairs: number
    completePairs: number
  }
  diagnostics: {
    model: string
    mode: 'reference' | 'bounded'
    promptVersion: string
    policyVersion: string
    maxCalls: number
    calls: number
    missingVotes: number
    failedVotes: number
    invalidVotes: number
    orderDisagreements: number
    elapsedMs: number
    costUnavailable: string
    issues: ('invalid_input' | 'degraded_selection' | 'budget_exhausted' | 'incomplete_schedule'
      | 'uncovered_member' | 'disconnected' | 'reference_only' | 'unverified_policy')[]
  }
}
