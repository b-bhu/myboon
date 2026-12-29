import { expect, it } from 'vitest';
import { rankingFixture, SYNTHETIC_MODEL } from './fixtures/ranking-v1.js';
import { BOUNDED_MAX_CALLS, BOUNDED_POLICY, rankDiscoveryCandidates } from './ranking.js';
import { replayRanking } from './ranking-replay.js';
import { selectDiscoveryCandidates } from './selection.js';

it('uses the smallest tested budget meeting both synthetic replays and keeps publication disabled', async () => {
  const dev = await replayRanking('development');
  const held = await replayRanking('held-out');
  expect(dev.cutoff).not.toBe(held.cutoff);
  expect(dev.reference.itemIds).toHaveLength(30);
  expect(held.reference.itemIds).toHaveLength(30);
  for (const result of [dev, held]) {
    const { bounded, reference, recency, selection } = result;
    expect(selection.entities).toBeGreaterThan(30);
    expect(selection.missingComparisons).toBe(0);
    expect(reference.diagnostics.calls).toBe(result.recordedVotes);
    expect(bounded.itemIds).toHaveLength(30);
    const common = reference.itemIds.filter(id => bounded.itemIds.includes(id));
    expect(common.length).toBeGreaterThanOrEqual(27);
    expect(bounded.calls).toBeLessThan(reference.diagnostics.calls);
    expect(bounded.calls).toBeLessThanOrEqual(BOUNDED_MAX_CALLS);
    expect(bounded.orderDisagreements).toBeGreaterThan(0);
    expect(bounded.topChanges.length).toBeGreaterThan(0);
    expect(bounded).toMatchObject({
      passes: true, publishable: false, issues: ['unverified_policy'], failedVotes: 0, invalidVotes: 0, missingVotes: 0,
      duplicateEntities: 0, duplicateEvents: 0, staleLeads: [], coverage: { connected: true, comparedMembers: reference.coverage.members },
    });
    expect(recency.itemIds).toHaveLength(20);
    expect(recency.staleLeads).toContain(recency.itemIds[0]);
    expect(recency.duplicateEvents).toBe(1);
  }
  expect(dev.bounded.omitted).toEqual(['bay-18']);
  expect(held.bounded.omitted).toEqual(['hill-34', 'hill-5', 'hill-12']);
  const firstPassing = dev.trials.find(t => t.passes && held.trials.some(h => h.policy === t.policy && h.passes));
  expect(firstPassing?.policy).toBe(BOUNDED_POLICY.version);
});

it('preserves all bounded winners, scores, reasons and full continuation order after input permutation', async () => {
  const { snapshot, observations, selectorJev, rankingJev } = rankingFixture('development');
  const selection = await selectDiscoveryCandidates({ ...snapshot, observations, jev: selectorJev, model: SYNTHETIC_MODEL });
  const input = { selection, cutoff: snapshot.cutoff, jev: rankingJev, model: SYNTHETIC_MODEL,
    policy: BOUNDED_POLICY, maxCalls: BOUNDED_MAX_CALLS };
  const result = await rankDiscoveryCandidates(input);
  expect(result.ordered.length).toBeGreaterThan(30);
  expect(result.firstPage).toEqual(result.ordered.slice(0, 30));
  expect(result.ordered.map(i => i.rank)).toEqual(result.ordered.map((_, i) => i + 1));
  expect(result.ordered.find(item => item.mainEntityId === 'bay-2')).toMatchObject({
    itemId: 'bay-2-refund', reason: 'Customers recovered all frozen deposits.', sourceCount: 3,
  });
  const shuffled = structuredClone(selection);
  shuffled.evidence.reverse();
  for (const group of shuffled.groups.reverse()) {
    for (const item of group.members.reverse()) item.contextItemIds.reverse();
  }
  const again = await rankDiscoveryCandidates({ ...input, selection: shuffled });
  expect(again.ordered).toEqual(result.ordered);
  expect(again.coverage).toEqual(result.coverage);
  expect(again.diagnostics.orderDisagreements).toEqual(result.diagnostics.orderDisagreements);
});
