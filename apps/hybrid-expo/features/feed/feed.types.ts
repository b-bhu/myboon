import type { ComponentProps } from 'react';
import type MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { RankedStoryFields, StoryEditionFields, StoryItem, StoryMarket } from '@myboon/shared/stories';

export type FeedCategory = string;

export interface PolymarketOutcome {
  label: string;
  price: number; // 0.0–1.0
}

export interface NarrativeAction {
  type: 'polymarket' | 'perps';
  asset?: string; // perps: 'BTC', 'ETH'
  slug?: string;  // polymarket: polymarket slug
}

export interface FeedUpdateSource {
  itemId: string;
  title: string;
  link: string;
}

export interface FeedItem {
  id: string;
  category: FeedCategory;
  createdAt: string; // ISO timestamp — timeAgo computed dynamically
  headline: string;
  description: string;
  isTop?: boolean;
  actions: NarrativeAction[];
  imageUrl?: string | null;
  imageKind?: 'content' | 'source_avatar' | null;
  imageAttribution?: string | null;
  sourceName?: string | null;
  /** Present when the row came from a latest update. */
  howWeGotHere?: string;
  whatToWatch?: string;
  sources?: FeedUpdateSource[];
}

export interface StorySummary extends Partial<RankedStoryFields>, Partial<StoryEditionFields> {
  storySlug: string;
  name: string;
  latestDevelopment: string;
  eventCount: number;
  updatedAt: string;
  imageUrl: string | null;
  imageKind: 'content' | 'source_avatar' | null;
  imageAttribution: string | null;
  /** This story's linked Hyperliquid markets (rank order, at most 3, #691). */
  markets: StoryMarket[];
}

export interface StoryEvent extends Partial<Pick<StoryItem, 'itemId' | 'revision' | 'originalTitle' | 'report' | 'sources' | 'itemAssets'>> {
  id?: string;
  text: string;
  eventAt: string;
  imageUrl: string | null;
  imageKind: 'content' | 'source_avatar' | null;
  imageAttribution: string | null;
}

export interface StoryDetail {
  story: StorySummary;
  events: StoryEvent[];
  pagination: StoryPagination;
}

export interface StoryPagination {
  limit: number;
  offset: number;
  total: number;
  hasMore: boolean;
  nextOffset: number | null;
}

export interface BottomNavItem {
  key: string;
  icon: ComponentProps<typeof MaterialIcons>['name'];
  label: string;
  route: '/' | '/markets/polymarket' | '/swap' | '/markets/pacifica';
}
