import { SOL_MINT, SOL_POOL, type TimelineAsset, type TimelinePage, type TimelineUpdate } from '@myboon/shared/latest-updates';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { fetchLatestUpdates, readLatestUpdateImageUrl } from './latest-updates.api';
import { LATEST_UPDATE_SAMPLES, LATEST_UPDATES_MOCK, sortLatestUpdatesNewestFirst } from './latest-updates';
import { FEED_MOCKS } from './feed-mocks';

export const sampleTimeline = FEED_MOCKS || LATEST_UPDATES_MOCK;
export type Anchor = { id: string; offset: number };
export type Reading = { anchor: Anchor | null; saved: string[] };
const valid = (s: unknown): s is string => typeof s === 'string' && !!s.trim();

export function readPosition(raw: string | null): Reading {
  try {
    const { saved, anchor } = JSON.parse(raw || '{}');
    return {
      saved: Array.isArray(saved) ? saved.filter(valid) : [],
      anchor: valid(anchor?.id) && Number.isFinite(anchor.offset) && anchor.offset >= 0
        ? { id: anchor.id, offset: anchor.offset } : null,
    };
  } catch { return { saved: [], anchor: null }; }
}

function parsePost(post: TimelineUpdate & { whatHappened?: string; howWeGotHere?: string; whatToWatch?: string }): TimelineUpdate {
  const body = valid(post?.body) ? post.body.trim()
    : [post?.whatHappened, post?.howWeGotHere, post?.whatToWatch].filter(valid).join('\n\n');
  if (!body || ![post.id, post.headline, post.publishedAt].every(valid)
    || !Number.isFinite(Date.parse(post.publishedAt))) throw new Error('Invalid update');
  const assets = Array.isArray(post.assets) ? post.assets.filter(asset =>
    valid(asset?.assetKey) && valid(asset.symbol) && valid(asset.name) && Array.isArray(asset.actions)) : [];
  return {
    id: post.id, entityName: valid(post.entityName) ? post.entityName.trim() : 'Unclassified',
    entitySlug: valid(post.entitySlug) ? post.entitySlug.trim() : '',
    entityType: valid(post.entityType) ? post.entityType : 'unknown',
    body, publishedAt: post.publishedAt, headline: post.headline, imageUrl: readLatestUpdateImageUrl(post.imageUrl),
    asset: post.asset ?? null, actions: Array.isArray(post.actions) ? post.actions : [], chart: post.chart ?? null, assets,
  };
}

export function parseTimeline(payload: TimelinePage): TimelinePage {
  if (!Array.isArray(payload?.updates) || !(payload.nextCursor === null || valid(payload.nextCursor))) throw new Error('Invalid timeline');
  return { updates: uniquePosts(payload.updates.map(parsePost)), nextCursor: payload.nextCursor };
}

export function uniquePosts(rows: TimelineUpdate[]) {
  const seen = new Set<string>();
  return rows.filter(row => !seen.has(row.id) && seen.add(row.id));
}

export async function timeline(signal: AbortSignal, cursor?: string | null, ids?: string[]) {
  if (sampleTimeline) {
    const updates = sortLatestUpdatesNewestFirst([...LATEST_UPDATE_SAMPLES])
      .filter(post => !ids || ids.includes(post.id)).map(post => parsePost({ ...post, imageUrl: post.imageUrl ?? null, body: '', chart: null, asset: null, actions: [] }));
    return { updates, nextCursor: null };
  }
  const query = ids ? 'ids=' + encodeURIComponent(ids.join(',')) : 'limit=30' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
  const result = await fetchWithTimeout(resolveApiBaseUrl() + '/latest-updates/timeline?' + query, { signal });
  // Older API installations only expose a bounded public list. A cursor
  // cannot be translated, and a server error must still surface for retry.
  if (result.status === 404 && !cursor) {
    const rows = await fetchLatestUpdates({ signal, limit: 30 });
    const updates = sortLatestUpdatesNewestFirst(rows)
      .filter(row => !ids || ids.includes(row.id))
      .map(row => parsePost({ ...row, imageUrl: row.imageUrl ?? null, body: '', chart: null, asset: null, actions: [] }));
    return { updates: uniquePosts(updates), nextCursor: null };
  }
  if (!result.ok) throw new Error('Updates unavailable');
  const page = parseTimeline(await result.json());
  if (cursor && page.nextCursor === cursor) throw new Error('Invalid continuation');
  return page;
}

// A refresh can span more than one page. Stitch only at a shared ID,
// keeping the server's precise timestamp order and the old tail cursor.
export async function refreshTimeline(previous: TimelinePage, signal: AbortSignal, read = timeline, cutoff?: number) {
  const rows: TimelineUpdate[] = [];
  let cursor: string | null = null;
  const visited = new Set<string>();
  do {
    const page: TimelinePage = await read(signal, cursor).catch((error: unknown) => {
      // The transport timeout aborts its own controller. Never retry a user
      // cancellation, an HTTP error, pagination or a background refresh.
      if (!signal.aborted && !previous.updates.length && !cursor &&
          error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') return read(signal, null);
      throw error;
    });
    rows.push(...page.updates);
    cursor = cutoff !== undefined && page.updates.some(row => Date.parse(row.publishedAt) < cutoff)
      ? null : page.nextCursor;
    if (!previous.updates.length || cursor === null) break;
    const last = previous.updates.findIndex(post => post.id === rows.at(-1)?.id);
    if (last >= 0) return { updates: uniquePosts([...rows, ...previous.updates.slice(last + 1)]), nextCursor: previous.nextCursor };
    if (visited.has(cursor)) throw new Error('Invalid continuation');
    visited.add(cursor);
  } while (!signal.aborted);
  return { updates: uniquePosts(rows), nextCursor: cursor };
}

export function postAssets(post: TimelineUpdate): TimelineAsset[] {
  if (post.assets?.length) return post.assets;
  const { asset, chart, actions } = post;
  if (post.entitySlug !== 'solana' || asset?.network !== 'solana' || asset.mint !== SOL_MINT) return [];
  const verified = chart?.pair === 'SOL/USDC' && chart.venue === 'Orca' && chart.poolAddress === SOL_POOL;
  return [{ assetKey: 'solana', name: post.entityName, mint: asset.mint, symbol: 'SOL', actions,
    instrumentId: verified ? 'solana:pool:' + chart.poolAddress : null, chart: verified ? chart : null }];
}
