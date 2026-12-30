export type {
  DiscoveryCandidate,
  DiscoveryDiagnostics,
  DiscoveryEvidence,
  DiscoveryGroup,
  DiscoveryObservation,
  DiscoveryPair,
  DiscoveryRankedItem,
  DiscoveryRanking,
  DiscoverySelection,
  DiscoveryVote,
  HyperliquidCandlesResponse,
  MarketCandle,
  RankedStoriesMetadata,
  RankedStoryFields,
  StoryAssetInstrument,
  StoryAssetLink,
  StoryEditionFields,
  StoryItem,
  StoryItemReport,
  StoryItemResponse,
  StoryItemSource,
  StoryLatestDestination,
  StoryMarket,
  StoryMarker,
} from './types.js'

export function rankedMinutes(value: string | undefined, fallback: number) {
  if (value === undefined) return fallback
  const n = Number(value)
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(n) && n <= 2_147_483_647 ? n : null
}

export const RANKED_MAX_AGE_MINUTES = 120
