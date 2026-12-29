/** Offline pilot. Run pnpm exec tsx packages/entity-manager/src/discovery/ranking-replay.ts */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DiscoveryRanking } from '@myboon/shared/stories';
import type { Jev, JevAnswer } from '../clients.js';
import { rankingFixture, SYNTHETIC_MODEL, type Day } from './fixtures/ranking-v1.js';
import {
  BOUNDED_MAX_CALLS, BOUNDED_POLICY, boundedPolicy, rankDiscoveryCandidates, REFERENCE_POLICY,
} from './ranking.js';
import { recency } from './replay.js';
import { selectDiscoveryCandidates } from './selection.js';

const duplicateCount = (values: string[]) => values.length - new Set(values).size;
const ids = (result: DiscoveryRanking) => result.firstPage.map(item => item.itemId);

function measure(reference: DiscoveryRanking, sample: DiscoveryRanking) {
  const page = ids(sample);
  const omitted = ids(reference).filter(id => !page.includes(id));
  const overlap = 1 - omitted.length / reference.firstPage.length;
  const duplicateEntities = duplicateCount(sample.ordered.map(item => item.mainEntityId));
  const duplicateEvents = duplicateCount(sample.ordered.map(item => item.groupId));
  const { calls, orderDisagreements, failedVotes, invalidVotes, missingVotes, issues } = sample.diagnostics;
  const passes = reference.status === 'ok' && sample.status === 'ok' && overlap >= 0.9 &&
    calls < reference.diagnostics.calls && !duplicateEvents && !duplicateEntities;
  return {
    policy: sample.diagnostics.policyVersion, calls, orderDisagreements, failedVotes, invalidVotes, missingVotes, issues,
    duplicateEntities, duplicateEvents, overlap, omitted, passes,
  };
}

function timing(runs: DiscoveryRanking[]) {
  const times = runs.map(run => run.diagnostics.elapsedMs).sort((a, b) => a - b);
  return { runs: times.length, min: times[0], median: times[Math.floor(times.length / 2)], max: times.at(-1) };
}

export async function replayRanking(day: Day) {
  const { id, snapshot, observations, selectorJev, rankingJev, recapIds } = rankingFixture(day);
  const started = performance.now();
  const selection = await selectDiscoveryCandidates({ ...snapshot, observations, jev: selectorJev, model: SYNTHETIC_MODEL });
  const selectionMs = performance.now() - started;
  const base = { selection, model: SYNTHETIC_MODEL, cutoff: snapshot.cutoff };
  const members = selection.groups.flatMap(g => g.members);
  const referenceBudget = members.length * (members.length - 1);

  // Record both orders once. Refuse to synthesize missing votes on the timed paths.
  const recorded = new Map<string, JevAnswer>();
  const record: Jev = async (...args) => {
    const answer = await rankingJev(...args);
    recorded.set(JSON.stringify(args), answer);
    return answer;
  };
  const jev: Jev = async (...args) => {
    const answer = recorded.get(JSON.stringify(args));
    if (!answer) throw new Error('Missing recorded vote');
    return answer;
  };
  const exhaustive = { ...base, policy: REFERENCE_POLICY, maxCalls: referenceBudget };
  await rankDiscoveryCandidates({ ...exhaustive, jev: record });
  const references: DiscoveryRanking[] = [], bounded: DiscoveryRanking[] = [];
  for (let run = 0; run < 5; run++) {
    const policies = [exhaustive, { ...base, policy: BOUNDED_POLICY, maxCalls: BOUNDED_MAX_CALLS }];
    for (const input of run % 2 ? policies.reverse() : policies) {
      const result = await rankDiscoveryCandidates({ ...input, jev });
      (input.policy.mode === 'bounded' ? bounded : references).push(result);
    }
  }
  const reference = references[0], selected = bounded[0];
  const trials = [];
  for (const radius of [1, 2, 3, 4, 5, 6, 7, 8, 12, 16]) {
    const sample = radius === BOUNDED_POLICY.radius ? selected :
      await rankDiscoveryCandidates({ ...base, policy: boundedPolicy(radius), maxCalls: referenceBudget, jev });
    trials.push(measure(reference, sample));
  }

  const group = new Map(selection.groups.flatMap(g => g.members.map(item => [item.itemId, g.groupId] as const)));
  function page(itemIds: string[]) {
    return {
      itemIds, staleLeads: itemIds.filter(id => recapIds.includes(id)),
      duplicateEvents: duplicateCount(itemIds.map(id => group.get(id) ?? id)),
      omittedFromReference: ids(reference).filter(id => !itemIds.includes(id)),
      topChanges: itemIds.slice(0, 10).filter((id, i) => reference.firstPage[i]?.itemId !== id),
    };
  }
  const { calls, orientationDisagreements, missingComparisons, promptVersion } = selection.diagnostics;
  return {
    fixture: id, cutoff: selection.cutoff, model: SYNTHETIC_MODEL, costUnavailable: 'Offline synthetic votes',
    timingScope: 'Local replay including prompt serialization and recorded vote lookup, no provider latency',
    selection: {
      promptVersion, calls, orientationDisagreements, missingComparisons, elapsedMs: selectionMs,
      entities: new Set(members.map(item => item.mainEntityId)).size, evidence: selection.evidence.length,
    },
    recency: page(recency(snapshot.rows)),
    recordedVotes: recorded.size, rankingPrompt: reference.diagnostics.promptVersion,
    reference: {
      ...page(ids(reference)), coverage: reference.coverage, diagnostics: reference.diagnostics, elapsedMs: timing(references),
    },
    bounded: {
      ...page(ids(selected)), coverage: selected.coverage, diagnostics: selected.diagnostics, elapsedMs: timing(bounded),
      ...measure(reference, selected), publishable: selected.publishable,
    },
    trials,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const days = [await replayRanking('development'), await replayRanking('held-out')];
  const firstPassing = days[0].trials.find(t => days.every(d => d.trials.some(v => v.policy === t.policy && v.passes)));
  console.log(JSON.stringify({
    days, smallestPassingPolicy: firstPassing?.policy ?? null,
    publication: 'Disabled until a measured Jev replay passes the gate on both days',
  }, null, 2));
}
