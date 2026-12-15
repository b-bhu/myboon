import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOL_MINT as sol, type TimelineUpdate } from '@myboon/shared/latest-updates';
import { connectionPath, connections, stillAvailable } from './connections';

const jup = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';

test('an unrelated mint never requests the full timeline or inherits a reviewed contract', () => {
  for (const section of ['story', 'updates', 'phoenix'] as const) {
    assert.equal(connectionPath(jup, section), null);
    assert.deepEqual(connections(jup, section, null), []);
  }
  assert.equal(connectionPath('bad', 'jupiter'), null);
  assert.equal(connectionPath(jup, 'jupiter'), '/tokens/' + jup + '/actions?venue=jupiter');
  assert.equal(connectionPath(sol, 'updates'), '/latest-updates/by-assets?asset=solana');
  assert.match(connectionPath(sol, 'story')!, /subjectId=solana&assetId=solana&retry=story/);
});

test('a linked headline opens the public update itself, independently of the Story', () => {
  const id = '01a27846-7681-7127-8c08-05dd6389e5f7';
  const make = (mint: string, assetKey: string) => ({
    id, headline: 'Latest Solana update', publishedAt: '2026-12-15T00:00:00Z',
    assets: [{ mint, assetKey, symbol: 'SOL' }],
  } as TimelineUpdate);
  const rows = connections(sol, 'updates', { items: [make(jup,'solana'),make(sol,'bitcoin'),make(sol,'solana'),make(sol,'solana')] });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].route, { pathname: '/feed', params: { tab: 'Latest', updateId: id } });
  assert.equal(stillAvailable(rows[0], []), undefined);
  assert.deepEqual(connections(sol, 'story', null), []);
  assert.deepEqual(connections(sol, 'story', { entitySlug: 'bitcoin', partial: false }), []);
  const [story] = connections(sol, 'story', { entitySlug: 'solana', partial: false });
  assert.deepEqual(story.route, { pathname: '/story/[slug]', params: { slug: 'solana' } });
  assert.throws(() => connections(sol, 'story', { entitySlug: 'solana', partial: true }));
});

test('shortcuts reject duplicate, expired, mismatched or mixed venue payloads and never take a trade side', () => {
  const spot = { kind: 'spot' as const, mint: jup, label: 'Spot' };
  const jupiter = { mint: jup, venue: 'jupiter', actions: [spot] };
  const [target] = connections(jup, 'jupiter', jupiter);
  assert.deepEqual(target.route, { pathname: '/spot', params: { token: jup } });
  assert.throws(() => connections(sol, 'jupiter', jupiter));
  assert.throws(() => connections(jup, 'jupiter', null));
  for (const actions of [[], [spot, spot], [{ ...spot, mint: sol }], [{ ...spot, id: 'pool' }]]) {
    assert.equal(stillAvailable(target, connections(jup, 'jupiter', { ...jupiter, actions })), undefined);
  }
  const venue = 'phoenix';
  const action = { kind: 'perps' as const, symbol: 'SOL-PERP', label: 'Perps' };
  const [perp] = connections(sol, venue, { venue, mint: sol, actions: [action, spot] });
  assert.deepEqual(perp.route, { pathname: '/markets/phoenix/[symbol]', params: { symbol: 'SOL-PERP' } });
  assert.deepEqual(connections(sol, venue, { venue, mint: sol, actions: [{ ...action, symbol: 'BTC-PERP' }] }), []);
  assert.equal(stillAvailable(perp, [{...target, id: perp.id}]), undefined);
})
