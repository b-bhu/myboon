/** Run offline with pnpm exec tsx packages/entity-manager/src/discovery/replay.ts */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DiscoverySelection } from '@myboon/shared/stories';
import { fixture, fixtureJev, observations } from './fixtures/selection-v1.js';
import { compareIds } from './grouping.js';
import { selectDiscoveryCandidates } from './selection.js';
import { utc, type DiscoveryRow } from './snapshot.js';

// The synthetic snapshot is entirely public, inside seven days, and pre-review.
// Reproduce story_recent_discovery's three-report threshold, order and page limit.
export function recency(rows: readonly DiscoveryRow[] = fixture.rows) {
  const latest = rows.map(row => ({ ...row, occurred_at: utc(row.occurred_at)! })).sort((a, b) =>
    compareIds(b.occurred_at, a.occurred_at) || compareIds(b.id, a.id));
  return latest.filter((item, index) =>
    latest.findIndex(other => other.main_entity_id === item.main_entity_id) === index &&
    latest.filter(other => other.main_entity_id === item.main_entity_id).length >= 3)
    .sort((a, b) => compareIds(b.occurred_at!, a.occurred_at!) || compareIds(a.main_entity_id, b.main_entity_id))
    .slice(0, 20).map(item => item.id);
}

export function outcomes(result: DiscoverySelection) {
  const expected = ['l1,l2', 'p1,p2'];
  const voted = result.diagnostics.pairs.map(pair => pair.itemIds.join(','));
  const merged = result.groups.flatMap(({ members }) => members.flatMap((a, index) =>
    members.slice(index + 1).map(b => [a.itemId, b.itemId].join(','))));
  return {
    shortlistMisses: expected.filter(pair => !voted.includes(pair)),
    missedAfterComparison: expected.filter(pair => voted.includes(pair) && !merged.includes(pair)),
    falseMerges: merged.filter(pair => !expected.includes(pair)),
  };
}

export async function replay() {
  const started = performance.now();
  const result = await selectDiscoveryCandidates({ ...fixture, observations, jev: fixtureJev, model: 'synthetic-v1' });
  const elapsedMs = performance.now() - started;
  const { diagnostics, groups } = result;
  const baseline = recency();
  return {
    fixture: 'selection-v1', cutoff: result.cutoff, model: diagnostics.model, prompt: diagnostics.promptVersion,
    recencyItemIds: baseline, staleRecencyLeads: baseline.filter(id => id === 'b2'),
    contextCount: result.evidence.length, candidateCount: groups.reduce((n, group) => n + group.members.length, 0),
    groupCount: groups.length, ...outcomes(result), untestedPairs: diagnostics.untestedPairs,
    missingComparisons: diagnostics.missingComparisons, orderFlips: diagnostics.orientationDisagreements,
    calls: diagnostics.calls, elapsedMs, costUnavailable: 'Offline synthetic votes',
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await replay(), null, 2));
}
