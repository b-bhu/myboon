import { storyHref } from './feed-stories';

export type LatestDestination =
  | { status: 'mapped'; storySlug: string; itemId: string }
  | { status: 'legacy-only' }
  | { status: 'unavailable' };

export type PendingLatest =
  | { phase: 'idle' }
  | { phase: 'held'; owner: string; latestId: string; session: string }
  | { phase: 'resolving'; owner: string; latestId: string; session: string }
  | { phase: 'legacy'; owner: string; latestId: string; session: string }
  | { phase: 'unavailable'; owner: string; latestId: string; session: string }
  | { phase: 'retry'; owner: string; latestId: string; session: string }
  | { phase: 'opened'; owner: string; latestId: string; session: string; href: string }
  | { phase: 'cancelled'; owner: string; latestId: string; session: string };

export const idleLatest: PendingLatest = { phase: 'idle' };

const latestUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const storySlug = /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/;
const identifierFields = ['storySlug', 'itemId', 'latestId', 'entitySlug', 'slug', 'id'];

export type LatestArrival = {
  feedV5: boolean;
  owner: string;
  latestId?: string;
  session: string;
};

export type LatestLookup = LatestDestination | { status: 'retry' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sameTarget(pending: PendingLatest, latestId: string, session: string) {
  return pending.phase !== 'idle' && pending.latestId === latestId && pending.session === session;
}

export function parseLatestDestination(value: unknown): LatestDestination {
  if (!isRecord(value) || typeof value.status !== 'string') return { status: 'unavailable' };
  if (value.status === 'mapped') {
    if (typeof value.storySlug === 'string' && storySlug.test(value.storySlug)
      && typeof value.itemId === 'string' && latestUuid.test(value.itemId)) {
      return { status: 'mapped', storySlug: value.storySlug, itemId: value.itemId.toLowerCase() };
    }
    return { status: 'unavailable' };
  }
  if (value.status === 'legacy-only' || value.status === 'unavailable') {
    if (identifierFields.some(field => field in value)) return { status: 'unavailable' };
    return { status: value.status };
  }
  return { status: 'unavailable' };
}

export function latestFailure(status?: number): 'unavailable' | 'retry' {
  return status === 400 || status === 401 || status === 403 || status === 404 || status === 410
    ? 'unavailable' : 'retry';
}

export function arriveLatest(pending: PendingLatest, arrival: LatestArrival): PendingLatest {
  if (!arrival.feedV5) return idleLatest;
  const latestId = typeof arrival.latestId === 'string' && latestUuid.test(arrival.latestId)
    ? arrival.latestId.toLowerCase() : undefined;
  if (!latestId) return idleLatest;
  if (pending.phase === 'cancelled' && pending.latestId === latestId && pending.owner === arrival.owner) {
    return pending;
  }
  if (pending.phase === 'idle' || pending.phase === 'cancelled' || pending.latestId !== latestId) {
    return { phase: 'held', owner: arrival.owner, latestId, session: arrival.session };
  }
  if (pending.owner !== arrival.owner) {
    return { phase: 'held', owner: arrival.owner, latestId, session: arrival.session };
  }
  return pending;
}

export function hydrateLatest(pending: PendingLatest, previous: string, next: string): PendingLatest {
  if (pending.phase === 'idle' || pending.owner !== previous) return pending;
  return { ...pending, owner: next };
}

export function clearLatest(): PendingLatest {
  return idleLatest;
}

export function cancelLatest(pending: PendingLatest): PendingLatest {
  if (pending.phase === 'idle' || pending.phase === 'cancelled') return pending;
  return { phase: 'cancelled', owner: pending.owner, latestId: pending.latestId, session: pending.session };
}

export type LatestClaim = { owner: string; latestId: string; holder: object };

let claim: LatestClaim | null = null;

export function claimLatest(next: LatestClaim): 'owner' | 'duplicate' {
  if (claim && claim.holder !== next.holder && claim.owner === next.owner && claim.latestId === next.latestId) {
    return 'duplicate';
  }
  claim = next;
  return 'owner';
}

export function hydrateClaim(holder: object, owner: string) {
  if (claim?.holder === holder) claim = { ...claim, owner };
}

export function releaseLatest(holder: object) {
  if (claim?.holder === holder) claim = null;
}

export function resetLatestClaim() {
  claim = null;
}

export function resolveLatest(pending: PendingLatest): PendingLatest {
  if (pending.phase !== 'held') return pending;
  return { ...pending, phase: 'resolving' };
}

export function retryLatest(pending: PendingLatest): PendingLatest {
  if (pending.phase !== 'retry') return pending;
  return { ...pending, phase: 'held' };
}

export function settleLatest(
  pending: PendingLatest,
  request: { owner: string; latestId: string; session: string },
  result: LatestLookup,
): PendingLatest {
  if (pending.phase !== 'resolving' || !sameTarget(pending, request.latestId, request.session)) return pending;
  if (result.status === 'mapped') {
    return { ...pending, phase: 'opened', href: storyHref(result.storySlug, null, result.itemId) };
  }
  if (result.status === 'legacy-only') return { ...pending, phase: 'legacy' };
  if (result.status === 'unavailable') return { ...pending, phase: 'unavailable' };
  return { ...pending, phase: 'retry' };
}
