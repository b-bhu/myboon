import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DiscoveryRanking, DiscoverySelection } from '@myboon/shared/stories';
import { JEV_MODEL, type Jev } from '../clients.js';
import { PROMPT_VERSION } from './decisions.js';
import { BOUNDED_MAX_CALLS, BOUNDED_POLICY, rankDiscoveryCandidates } from './ranking.js';
import { citedText, RANKING_PROMPT_VERSION, sources } from './ranking-evidence.js';
import { publicEvidence, selectDiscoveryCandidates } from './selection.js';
import { daysBefore, type DiscoverySnapshot, utc } from './snapshot.js';

export type RefreshOptions = {
  jev: Jev;
  maxAgeMinutes: number;
  rank?: typeof rankDiscoveryCandidates;
};

// The absolute clock changes every tick. What matters is which side of the
// candidate/context boundary each eligible report falls on at this cutoff.
export function fingerprint(snapshot: DiscoverySnapshot, model = JEV_MODEL) {
  const cutoff = utc(snapshot.cutoff);
  if (!cutoff || typeof snapshot.reviewed !== 'boolean') throw new Error('Invalid discovery snapshot');
  const start = daysBefore(cutoff, 1);
  const evidence = publicEvidence(snapshot, cutoff).map(item => [item.occurredAt >= start, item]);
  return createHash('sha256').update(JSON.stringify([
    'stories-v1', PROMPT_VERSION, RANKING_PROMPT_VERSION, BOUNDED_POLICY.version,
    BOUNDED_MAX_CALLS, model, snapshot.reviewed, evidence,
  ])).digest('hex');
}

// Validate the actual emitted order against the selected revision. No source
// that can still contribute a unique entity and event may have been omitted.
function complete(result: DiscoveryRanking, selection: DiscoverySelection) {
  const { coverage, diagnostics, ordered } = result;
  const members = selection.groups.flatMap(g => g.members.map(item => ({ item, groupId: g.groupId })));
  if (result.version !== 1 || result.status !== 'ok' || !result.publishable || result.cutoff !== selection.cutoff ||
      diagnostics.mode !== 'bounded' || diagnostics.policyVersion !== BOUNDED_POLICY.version ||
      diagnostics.promptVersion !== RANKING_PROMPT_VERSION || diagnostics.model !== selection.diagnostics.model ||
      diagnostics.issues.length || diagnostics.failedVotes || diagnostics.missingVotes || diagnostics.invalidVotes ||
      diagnostics.calls > BOUNDED_MAX_CALLS || diagnostics.calls !== coverage.completePairs * 2 ||
      coverage.groups !== selection.groups.length || coverage.members !== members.length ||
      coverage.completePairs !== coverage.plannedPairs || !coverage.connected ||
      (coverage.groups > 1 && coverage.comparedMembers !== members.length) ||
      !isDeepStrictEqual(result.firstPage, ordered.slice(0, 30))) return false;

  const byId = new Map(members.map(member => [member.item.itemId, member]));
  const entities = new Set<string>(), events = new Set<string>();
  for (const [i, winner] of ordered.entries()) {
    const member = byId.get(winner.itemId);
    if (!member || winner.rank !== i + 1 || !Number.isFinite(winner.score) || winner.score < 0 || winner.score > 1 ||
        (i && ordered[i - 1].score < winner.score) || events.has(winner.groupId) || entities.has(winner.mainEntityId)) return false;
    const { item, groupId } = member;
    const { headline, reason } = citedText(item);
    if (winner.groupId !== groupId || winner.mainEntityId !== item.mainEntityId || winner.storyRevision !== item.storyRevision ||
        winner.occurredAt !== item.occurredAt || winner.headline !== headline || winner.reason !== reason ||
        !isDeepStrictEqual(winner.signalIds, sources(item)) || winner.sourceCount !== winner.signalIds.length) return false;
    entities.add(winner.mainEntityId);
    events.add(winner.groupId);
  }
  return members.every(({ item, groupId }) => entities.has(item.mainEntityId) || events.has(groupId));
}

export async function checkEdition(snapshot: DiscoverySnapshot, previous: string | undefined, options: RefreshOptions) {
  const key = fingerprint(snapshot);
  if (key === previous) return { status: 'unchanged', key } as const;
  const selection = await selectDiscoveryCandidates({ ...snapshot, jev: options.jev });
  if (selection.status !== 'ok') return { status: 'failed' } as const;
  const result = await (options.rank ?? rankDiscoveryCandidates)({
    selection, cutoff: selection.cutoff, jev: options.jev, policy: BOUNDED_POLICY, maxCalls: BOUNDED_MAX_CALLS,
  });
  if (!complete(result, selection)) return { status: 'failed' } as const;
  return { status: 'published', key, result } as const;
}
