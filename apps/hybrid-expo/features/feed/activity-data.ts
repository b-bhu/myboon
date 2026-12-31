import { validMint } from '../token-detail/state';
import type { ActivityPage } from '@myboon/shared/activity-engine';
import type { HeatmapInterval, TokenHeatmapResult } from './token-heatmap.types';

export type Item = {
  poolId: string; pool: string; base: string; quote: string; network: string; venue?: string;
  name: string; rank?: number; rankAt?: string; volumeUsd: number | null; createdAt?: string; liquidityUsd: number | null;
};
type Sector = { id: string; name: string; volumeUsd: number | null; change?: number | null };
export type Data = {
  items?: Item[]; categories?: Sector[]; nextCursor: string | null; coverage: string;
  attribution: string; asOf: string; scope?: string; network?: string;
};
export type Liquidity = {
  items: { id: string; kind: 'add' | 'remove'; volumeUsd: number | null; observedAt: string }[];
  coverage: 'page' | 'partial' | 'unsupported'; nextCursor: string | null; attribution: string; asOf?: string;
};
const text = (s: unknown): s is string => typeof s === 'string' && !!s.trim();
const date = (s: unknown) => text(s) && Number.isFinite(Date.parse(s));
const money = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);

export function isActivityPage(value: unknown, path: string): value is Data | Liquidity {
  if (!value || typeof value !== 'object') return false;
  const page = value as Data;
  if (!text(page.attribution) || !text(page.coverage)
    || !(page.nextCursor === null || (text(page.nextCursor) && page.nextCursor.length <= 512))) return false;
  const ids = new Set<string>();
  const unique = (id: string) => text(id) && !ids.has(id) && !!ids.add(id);
  if (path.split('?')[0].endsWith('/liquidity')) {
    const result = value as Liquidity;
    if (!Array.isArray(result.items)) return false;
    if (result.coverage === 'unsupported') return !result.items.length && result.nextCursor === null;
    return ['page', 'partial'].includes(result.coverage) && date(result.asOf) && result.items.every(item =>
      item && unique(item.id) && ['add', 'remove'].includes(item.kind) && date(item.observedAt) && money(item.volumeUsd));
  }
  if (!date(page.asOf) || !text(page.scope ?? page.network)) return false;
  if (path.startsWith('/market/activity/sectors') && !path.includes('categoryId=')) {
    return (page.items === undefined || (Array.isArray(page.items) && !page.items.length)) && Array.isArray(page.categories) && page.categories.every(cat =>
      cat && unique(cat.id) && text(cat.name) && money(cat.volumeUsd) && (cat.change == null || Number.isFinite(cat.change)));
  }
  return (page.categories === undefined || (Array.isArray(page.categories) && !page.categories.length))
    && Array.isArray(page.items) && page.items.every(item =>
      item && text(item.network) && text(item.name) && text(item.pool) && text(item.base) && text(item.quote)
      && unique(item.poolId) && item.poolId === item.network + ':' + item.pool && item.base !== item.quote
      && (item.venue == null || text(item.venue)) && (item.rank == null || (Number.isInteger(item.rank) && item.rank > 0))
      && (item.createdAt == null || date(item.createdAt)) && (item.rankAt == null || date(item.rankAt))
      && ((page.scope !== 'solana' && !path.includes('categoryId=')) || item.network === 'solana')
      && (item.network !== 'solana' || (validMint(item.pool) && validMint(item.base) && validMint(item.quote)))
      && money(item.volumeUsd) && money(item.liquidityUsd));
}

export const HEATMAP_FRESH_MS = 300_000;

export type TimelineState = {
  overview?: ActivityPage;
  first?: ActivityPage;
  page?: ActivityPage;
  pending?: ActivityPage;
  loading?: 'initial' | 'refresh' | 'more';
  error?: 'legacy' | 'retry' | 'more' | 'expired';
};

// Keep the first page separate from appended history. A background refresh
// must never compare a single page with all the pages the reader has loaded.
export function acceptTimeline(old: TimelineState, page: ActivityPage, all: boolean, defer: boolean, cursor?: string): TimelineState {
  const latest = old.pending ?? old.page ?? (all ? old.overview : undefined);
  if (!cursor && latest && Date.parse(page.asOf) < Date.parse(latest.asOf)) {
    return { ...old, loading: undefined, error: 'retry' };
  }
  const prior = cursor ? old.page : undefined;
  if (cursor && prior?.nextCursor !== cursor) return { ...old, loading: undefined };
  const rows = new Map(prior?.items.map(item => [item.id, item]));
  for (const event of page.items) if (!rows.has(event.id)) rows.set(event.id, event);
  const items = Array.from(rows.values()).sort((a,b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
  const next = { ...page, asOf: prior?.asOf ?? page.asOf, items, partial: page.partial || !!prior?.partial };
  if (prior) return { ...old, loading: undefined, error: undefined, page: next };
  if (defer && old.first) {
    const changed = old.first.partial !== page.partial || !!old.first.nextCursor !== !!page.nextCursor ||
      JSON.stringify(items) !== JSON.stringify(old.first.items);
    return { ...old, loading: undefined, error: undefined, pending: changed ? next : undefined };
  }
  return { page: next, first: next, overview: all ? next : old.overview };
}

export function heatmapDeadline(data: TokenHeatmapResult | null, interval: HeatmapInterval, error: string | null, now: number) {
  if (!data || error || data.error || data.status !== 'ready' || data.partial || data.stale
    || !data.fetchedAt || !data.nextRefreshAt || !data.tokens.length) return null;
  const fetched = Date.parse(data.fetchedAt);
  const deadline = Math.min(Date.parse(data.nextRefreshAt), fetched + HEATMAP_FRESH_MS);
  if (!Number.isFinite(fetched) || fetched > now || !Number.isFinite(deadline) || deadline <= now) return null;
  const sample = visibleSample(data, interval, error, now);
  return sample && !sample.stale ? deadline : null;
}

export function visibleSample(data: TokenHeatmapResult | null, interval: HeatmapInterval, error: string | null, now: number) {
  if (!data || data.interval !== interval || !data.fetchedAt || data.status === 'unavailable') return null;
  const age = now - Date.parse(data.fetchedAt);
  if (!Number.isFinite(age) || age < -60_000 || age >= 1_800_000) return null;
  const stale = !!error || data.stale || age > HEATMAP_FRESH_MS;
  return { stale, tokens: stale ? data.tokens.map(token => ({
    ...token, priceChangePct: null, priceUsd: null, marketCapUsd: null, liquidityUsd: null,
  })) : data.tokens };
}
