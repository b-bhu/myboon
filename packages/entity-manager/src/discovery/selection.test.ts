import { expect, it, vi } from 'vitest';
import type { DiscoverySelection } from '@myboon/shared/stories';
import type { Jev } from '../clients.js';
import { answer, cutoff, fixture, fixtureJev, observations, row } from './fixtures/selection-v1.js';
import { outcomes, replay } from './replay.js';
import { selectDiscoveryCandidates as select } from './selection.js';

const distinct: Jev = async (_state, _question, choices) =>
  answer(choices.includes('same') ? 'distinct' : 'independent', choices);
const base = { cutoff, reviewed: true, jev: distinct };
const members = (result: DiscoverySelection) => result.groups.flatMap(group => group.members);
const ids = (result: DiscoverySelection) => members(result).map(member => member.itemId).sort();

it('keeps one report, every distinct development and entities beyond the old page limit', async () => {
  const rows = Array.from({ length: 35 }, (_, i) => row('item-' + i));
  rows.push(row('second', { main_entity_id: 'item-0' }), row('third', { main_entity_id: 'item-0' }));
  const result = await select({ ...base, rows });
  expect(result.groups).toHaveLength(37);
  expect(ids(result)).toEqual(rows.map(item => item.id).sort());
  expect(members(result).find(item => item.itemId === 'second')?.contextItemIds).toEqual(['item-0', 'third']);
  expect(result.status).toBe('ok');
});

it('uses inclusive lower and exclusive upper occurrence bounds with independent ingestion cutoffs', async () => {
  const report = (id: string, occurred_at: string, created_at?: string) =>
    row(id, { main_entity_id: 'e', occurred_at, created_at: created_at ?? '2026-12-22T23:59:59.999999Z' });
  const result = await select({ ...base, rows: [
    report('a', '2026-12-16T00:00:00Z'), report('b', '2026-12-21T23:59:59.999999Z'),
    report('c', '2026-12-22T00:00:00Z', '2026-12-21T20:00:00Z'),
    report('d', '2026-12-22T23:59:59.999999Z'), report('e', cutoff),
    report('f', '2026-12-15T23:59:59.999999Z'), report('g', '2026-12-22T01:00:00Z', cutoff),
    report('h', '2026-12-16T00:00:00Z', '2026-12-24T00:00:00Z'),
    report('i', '2026-12-31T00:00:00Z'), report('j', '2026-12-22T01:00:00Z', 'invalid'),
    report('k', '2026-02-30T00:00:00Z'),
  ] });
  expect(ids(result)).toEqual(['c', 'd']);
  expect(members(result).find(item => item.itemId === 'c')?.contextItemIds).toEqual(['a', 'b', 'd']);
  expect(result.diagnostics.exclusions.map(e => e.reason)).toEqual([
    'outside_window', 'outside_window', 'late_arrival', 'late_arrival', 'outside_window', 'invalid_time', 'invalid_time',
  ]);
});

it.each([false, true])('applies frozen review state (%s), overrides and entity guards to the whole evidence table', async reviewed => {
  const rows = [
    row('active', { title: ' ', summary: 'Summary only', story_revision: '9007199254740993' }),
    row('legacy', { story_legacy: true, story_automated: false }),
    row('hidden', { story_legacy: true, story_override: false, title: 'PRIVATE CONTENT' }),
    row('allowed', { story_automated: false, story_override: true }),
    row('pending', { story_automated: null }),
    row('merged', { merged_into_id: 'active' }), row('inactive', { status: 'merged' }),
    row('retired', { entity_status: 'retired' }), row('noname', { entity_name: ' ' }),
    row('badslug', { entity_slug: '-invalid' }), row('toolong', { entity_slug: 'a'.repeat(129) }),
    row('empty', { title: '', summary: ' ' }), row('missing', { occurred_at: null }),
    row('invalid', { story_revision: 'NaN' }), row('duplicate'), row('duplicate'), row(''),
  ].map(item => ({ ...item, main_entity_id: 'e' }));
  const result = await select({ ...base, reviewed, rows });
  const expected = reviewed ? ['active', 'allowed'] : ['active', 'allowed', 'legacy'];
  expect(ids(result)).toEqual(expected);
  expect(result.evidence.map(item => item.itemId)).toEqual(expected);
  expect(result.evidence[0].storyRevision).toBe('9007199254740993');
  expect(result.diagnostics.exclusions).toHaveLength(rows.length - expected.length);
  expect(JSON.stringify(result)).not.toContain('PRIVATE CONTENT');
});

it('keeps missing or invalid observations unknown, resolves ties deterministically and ignores future prices', async () => {
  const rows = [row('p1'), row('p2'), row('p3')];
  const prices = [
    { ...observations[0], asOf: cutoff }, { ...observations[0], price: 40 },
    { ...observations[0], asOf: '2026-12-23T00:00:00.000001Z', price: 900 },
    { ...observations[1], price: NaN },
  ];
  const result = await select({ ...base, rows, observations: prices });
  expect(result.evidence.map(item => item.market)).toEqual([
    { observation: expect.objectContaining({ price: 53 }) }, { missing: 'no_observation_at_cutoff' },
    { missing: 'no_observation_at_cutoff' },
  ]);
  expect(await select({ ...base, rows, observations: prices.reverse() })).toEqual(result);
});

it('distinguishes invalid or unavailable snapshots from valid empty selections', async () => {
  for (const invalid of ['bad', '2026-02-30T00:00:00Z', '2026-12-23', '2026-12-23T00:00:00']) {
    await expect(select({ ...base, cutoff: invalid, rows: [] })).rejects.toThrow('Invalid discovery cutoff');
  }
  await expect(select({ ...base, rows: null! })).rejects.toThrow('unavailable');
  await expect(select({ ...base, reviewed: null!, rows: [] })).rejects.toThrow('unavailable');
  expect(await select({ ...base, rows: [] })).toMatchObject({ status: 'ok', groups: [], diagnostics: { calls: 0 } });
});

it.each([
  ['Opal hacked', 'Recap of the Opal breach'],
  ['Insolvency', 'Recap: Insolvency'],
])('checks paraphrased recaps of "%s" against older history despite low word overlap', async (prior, current) => {
  const jev = vi.fn<Jev>(async (_state, _question, choices) => answer('recap', choices));
  const result = await select({ ...base, jev, rows: [
    row('old', { main_entity_id: 'opal', title: prior, occurred_at: '2026-12-18T12:00:00Z' }),
    row('other', { title: 'Excluded from this context', occurred_at: '2026-12-18T12:00:00Z' }),
    row('today', { main_entity_id: 'opal', title: current }),
  ] });
  expect(jev).toHaveBeenCalledTimes(1);
  expect(jev.mock.calls[0][0]).toMatchObject({ report: { headline: current }, older: [{ headline: prior }] });
  expect(result.diagnostics.renewals).toEqual([{ itemId: 'today', decision: 'recap' }]);
  expect(result.diagnostics.exclusions).toEqual([{ itemId: 'today', reason: 'recap' }]);
  expect(result.groups).toEqual([]);
});

it.each(['uncertain', 'fact_999', 'timeout', 'independent'])('excludes unresolved or repeated renewals (%s)', async choice => {
  const older = row('old', { title: 'Flood closes the terminal', occurred_at: '2026-12-20T00:00:00Z' });
  const jev = vi.fn<Jev>(async (_state, _question, choices) => {
    if (choices.includes('independent')) return answer('independent', choices);
    if (choice === 'timeout') throw Error('PRIVATE PROVIDER FAILURE');
    return answer(choice, choices);
  });
  const result = await select({ ...base, jev, rows: [
    older, row('new', { main_entity_id: 'old', title: older.title }),
    row('other', { main_entity_id: 'old', title: 'Shareholders vote to expand operations' }),
  ] });
  expect(ids(result)).toEqual(['other']);
  expect(result.status).toBe('degraded');
  expect(result.diagnostics.exclusions).toEqual([{ itemId: 'new', reason: 'unresolved_renewal' }]);
  expect(jev).toHaveBeenCalledTimes(2);
  expect(result.diagnostics.renewals).toContainEqual({ itemId: 'other', decision: 'independent' });
  expect(JSON.stringify(result.diagnostics)).not.toContain('PRIVATE');
});

it('replays synthetic v1 with separate evidence, sourced renewal, no hidden labels and reproducible groups', async () => {
  const jev = vi.fn(fixtureJev);
  const result = await select({ ...fixture, observations, jev });
  expect(await select({ ...fixture, rows: [...fixture.rows].reverse(), observations, jev: fixtureJev })).toEqual(result);
  const sets = result.groups.map(group => group.members.map(member => member.itemId).join(',')).sort();
  expect(sets).toEqual(['b3', 'l1,l2', 'p1,p2', 'p3', 'p4', 's1', 's2', 'x1']);
  const lawsuit = members(result).filter(item => item.itemId.startsWith('l'));
  expect(lawsuit.map(item => [item.mainEntityId, item.signalId, item.contextItemIds])).toEqual([
    ['tide', 'source-l1', []], ['elm', 'source-l2', []],
  ]);
  const renewal = members(result).find(item => item.itemId === 'b3')!;
  expect(renewal.contextItemIds).toEqual(['b1', 'b2']);
  const { field, start, end } = renewal.newFact!;
  expect(renewal[field]?.slice(start, end)).toBe('The insurer paid affected users $4 million.');
  expect(result.diagnostics.exclusions).toEqual([{ itemId: 'b2', reason: 'recap' }]);
  expect(jev.mock.calls).toHaveLength(result.diagnostics.calls);
  expect(JSON.stringify(jev.mock.calls)).not.toMatch(/source-l1|groupId|itemId|rank|winner|expected|targetAsset|layout/);
  expect(JSON.stringify(result.diagnostics)).not.toContain('Flint');
  expect(await replay()).toMatchObject({
    recencyItemIds: ['b2', 'p4'], candidateCount: 10, groupCount: 8, calls: 12, elapsedMs: expect.any(Number),
    shortlistMisses: [], missedAfterComparison: [], falseMerges: [], costUnavailable: expect.any(String),
  });

  const noMarket = await select({ ...fixture, jev: fixtureJev });
  expect(outcomes(noMarket).shortlistMisses).toEqual(['p1,p2']);
  const failed = await select({ ...fixture, observations, jev: async () => { throw Error(); } });
  expect(outcomes(failed)).toEqual({ shortlistMisses: [], missedAfterComparison: ['l1,l2', 'p1,p2'], falseMerges: [] });
});
