import { client, protocolVersions } from './client';
import { groupMarkets, type EventFamily, type Match } from './model';

type EventReference = string | { id: string } | { slug: string };

function eventLookup(ref: EventReference) {
  if (typeof ref !== 'string') return ref;
  return /^\d+$/.test(ref) ? { id: ref } : { slug: ref };
}

/** Child links open the full event family while retaining the requested event.
 * A game ID misses entire groups such as corners. A default child query misses
 * every closed sibling, including the entire history of a finished fixture.
 */
export async function matchDetails(
  ref: EventReference,
  sdk: Pick<typeof client, 'fetchEvent' | 'listEvents'> = client,
  signal?: AbortSignal,
): Promise<EventFamily> {
  const requested = await sdk.fetchEvent(eventLookup(ref), { signal });
  const root = requested.parentEventId
    ? await sdk.fetchEvent({ id: requested.parentEventId }, { signal })
    : requested;
  if (root.parentEventId || root.id !== (requested.parentEventId ?? requested.id)) throw new Error('Invalid parent');
  const children = await listEventChildren(root, sdk, signal);
  // A newly listed child may be available by ID before the list catches up.
  if (requested.parentEventId === root.id && !children.has(requested.id)) {
    children.set(requested.id, requested);
  }
  const siblings = Array.from(children.values());
  return { root, children: siblings, requestedEventId: requested.id, groups: groupMarkets(root, siblings) };
}

/** Reuse an already verified parent instead of refetching it for a question. */
export async function listEventChildren(root: Match, sdk: Pick<typeof client, 'listEvents'>, signal?: AbortSignal) {
  const parentEventId = Number(root.id);
  if (!Number.isSafeInteger(parentEventId) || parentEventId <= 0) throw new Error('Invalid event ID');

  const children = new Map<string, Match>();
  const pages = sdk.listEvents({ parentEventId, closed: 'any', version: protocolVersions(), pageSize: 20 }, { signal });
  const cursors = new Set<string>();
  let pending = false;
  for await (const page of pages) {
    pending = !!page.hasMore;
    if (page.limitReached || (pending && (!page.nextCursor || cursors.has(page.nextCursor)))) {
      throw new Error('Incomplete event family');
    }
    if (page.nextCursor) cursors.add(page.nextCursor);
    for (const event of page.items) {
      if (event.parentEventId === root.id && event.id !== root.id) children.set(event.id, event);
    }
  }
  if (pending) throw new Error('Incomplete event family');
  return children;
}
