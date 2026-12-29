import type { Match } from './model';

export type CatalogStatus = boolean | 'any';

function visible(event: Match, closed: CatalogStatus) {
  if (event.state.closed) return closed !== false;
  return closed !== true && event.state.active === true && !event.state.archived;
}

// A child can be its own question (e.g. turnout under an election). Only
// sports props share the fixture route with their parent.
function fixtureParent(event: Match) {
  if (!event.parentEventId) return;
  if (event.sports.sport || event.sports.teams.length ||
      event.tags.some(tag => tag.slug === 'sports') ||
      event.markets.some(m => m.sports.sportsMarketType)) return event.parentEventId;
}

/**
 * Search may rank several props before their fixture, or omit the fixture entirely.
 * Resolve only missing parents in one batch and preserve the first hit's rank.
 */
export async function searchRoots(
  hits: Match[],
  closed: CatalogStatus,
  seen: ReadonlySet<string> | undefined,
  loadParents: (ids: number[]) => Promise<Match[]>,
  retainFixtureHits = false,
  signal?: AbortSignal,
): Promise<Match[]> {
  const events = new Map(hits.map(hit => [hit.id, hit]));
  const matches = hits.filter(hit => visible(hit, closed) && !seen?.has(hit.id));
  const missing = new Set<number>();
  for (const hit of matches) {
    const id = fixtureParent(hit);
    if (!id || events.has(id) || (seen?.has(id) && !hit.state.closed)) continue;
    const key = Number(id);
    if (Number.isSafeInteger(key) && key > 0) missing.add(key);
  }
  if (missing.size) {
    try {
      for (const parent of await loadParents([...missing])) events.set(parent.id, parent);
    } catch (error) {
      // A missing parent is recoverable only when the caller keeps the
      // original child hits and can retry just that fixture.
      if (!retainFixtureHits || signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
    }
  }

  const results = new Map<string, Match>();
  for (const hit of matches) {
    const id = fixtureParent(hit);
    const parent = id ? events.get(id) : undefined;
    if (retainFixtureHits && id) {
      if (parent && !parent.parentEventId) results.set(id, parent);
      results.set(hit.id, hit);
      continue;
    }
    // A settled prop is still a result when the fixture itself is open.
    if (!id || (hit.state.closed && !parent?.state.closed)) results.set(hit.id, hit);
    else if (parent && !parent.parentEventId && !seen?.has(id) && visible(parent, closed)) {
      results.set(id, parent);
    }
  }
  return [...results.values()];
}
