import type { TimelineUpdate } from '@myboon/shared/latest-updates';

export const windowMs = 48 * 3_600_000;
export type LatestGroup = { key: string; items: TimelineUpdate[] };

export function groupLatest(rows: TimelineUpdate[], asOf: number): LatestGroup[] {
  const seen = new Set<string>();
  const groups = new Map<string, LatestGroup>();
  const posts = rows.filter(item => {
    const ms = Date.parse(item.publishedAt);
    return ms >= asOf - windowMs && ms <= asOf && !seen.has(item.id) && seen.add(item.id);
  });
  // Same tie break as the public cursor.
  posts.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || b.id.localeCompare(a.id));
  for (const post of posts) {
    const slug = post.entitySlug?.trim();
    const key = slug ? 'entity:' + slug : 'post:' + post.id;
    const group = groups.get(key);
    if (group) group.items.push(post);
    else groups.set(key, { key, items: [post] });
  }
  return [...groups.values()];
}

export function reportPair(items: TimelineUpdate[], index: number) {
  const start = Math.min(index, Math.max(0, items.length - 2));
  return items.slice(start, start + 2);
}
