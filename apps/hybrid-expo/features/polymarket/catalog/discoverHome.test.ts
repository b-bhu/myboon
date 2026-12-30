import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import {
  categoryFor, currentStatus, discoverHome, rankPreviews, verifiedScore, verifiedSportsStatus,
  type FixturePreview, type QuestionPreview,
} from './discoverHome';
import { isCurrentRound } from './rounds';

const now = Date.parse('2027-03-01T12:00:00Z');
const question = (id: string, category: QuestionPreview['category'], volume: number | null): QuestionPreview => ({
  id, category, volume, slug: id, title: id, type: 'binary', outcomes: [],
});
const game = (id: string, volume: number | null, start: number, status: FixturePreview['status'] = 'upcoming'): FixturePreview => ({
  id, slug: id, title: id, type: 'match', volume, category: 'Sports', sport: 'nhl', outcomes: [],
  status, start, verifiedAt: now,
});

test('without BTC, the first fixture and two distinct questions win by event volume, never repeats', () => {
  const pool = [
    game('2', 70, now + 60_000), game('1', 70, now + 90_000), game('1', 70, now + 90_000),
    game('3', null, now + 45_000), game('4', 200, now - 30_000, 'live'),
    game('5', 175, now - 20_000, 'n/a'),
    question('a', 'World', 50), question('a', 'Politics', 50), question('b', 'Politics', 49),
    question('c', 'World', 48), question('d', 'Crypto', null), question('e', 'World', 44),
    question('f', 'World', 0),
  ];
  const { featured, groups, highlights, trending } = discoverHome(pool, now, true);
  assert.deepEqual(featured.map(i => [i.id, i.category]), [['1', 'Sports'], ['a', 'Politics'], ['c', 'World']]);
  assert.deepEqual(groups.get('nhl')?.map(i => i.id), ['4', '3', '2']);
  assert.deepEqual(highlights.map(i => i.id), ['b', 'e']);
  assert.deepEqual(trending.map(i => i.id), ['f']);
  assert.equal(categoryFor(['geopolitics', 'politics', 'crypto']), 'Crypto');
  assert.deepEqual(rankPreviews(pool).map(i => i.id), ['4', '5', '1', '2', 'a', 'b', 'c', 'e', 'f']);
  assert.deepEqual(discoverHome([], now, false).featured, []);
  assert.deepEqual(discoverHome(pool.filter(i => i.id !== '1'), now, true).featured.map(i => i.id), ['2', 'a', 'c']);
});

test('a live fixture stays grouped when its score is missing, zero or restored after an invalid update', () => {
  const live = (score?: string): FixturePreview => ({
    ...game('55', 200, now - 30_000, 'live'), score, period: '2H',
  });
  const grouped = (item: FixturePreview) => discoverHome([item], now, true).groups.get('nhl')?.[0];
  const missing = grouped(live());
  assert.equal(missing?.id, '55');
  assert.equal(missing?.score, undefined);
  assert.equal(missing?.period, '2H');
  assert.equal(currentStatus(missing!, now, true), 'live');
  const zero = grouped(live('0-0'));
  assert.equal(zero?.score, '0-0');
  const multi = grouped(live('0-6, 0-0'));
  assert.equal(multi?.score, '0-6, 0-0');
  const observed = grouped(live('missing,missing'));
  assert.equal(observed?.id, '55');
  assert.equal(currentStatus(observed!, now, true), 'live');
  const incomplete = grouped(live('2-'));
  assert.equal(incomplete?.id, '55');
  const restored = grouped(live('2-1'));
  assert.equal(restored?.id, '55');
  assert.equal(restored?.score, '2-1');
  assert.equal(currentStatus(restored!, now, true), 'live');
  for (const score of ['missing,missing', '  ', 'placeholder', '2-', '-1', '2']) {
    assert.equal(verifiedScore(score), undefined, score);
  }
  assert.equal(verifiedScore('0-0'), '0-0');
  assert.equal(verifiedScore('0-6, 0-0'), '0-6, 0-0');
  assert.equal(verifiedScore('7-6(7-5), 5-1'), '7-6(7-5), 5-1');
  assert.equal(verifiedScore('5-2,missing,missing|0-0|Bo3'), '5-2|0-0|Bo3');
  assert.equal(verifiedScore('8-13,missing,NA|0-2|Bo3'), '8-13|0-2|Bo3');
  assert.equal(verifiedScore('missing,missing|0-0|Bo3'), '0-0|Bo3');
  assert.equal(verifiedScore('missing,5-2|0-0|Bo3'), '0-0|Bo3');
});

test('disconnect, missing verification, elapsed kickoff and stale play never imply live or final', async () => {
  const event = {
    id: '1', slug: 'btc-updown-5m-test', active: true, closed: false,
    startTime: new Date(now - 300_000).toISOString(), endDate: new Date(now).toISOString(),
  };
  const sdk = createPublicClient({ fetch: async () => Response.json(event) });
  const match = await sdk.fetchEvent({ id: '1' });
  assert.equal(verifiedSportsStatus(match, now), 'n/a');
  assert.equal(verifiedSportsStatus({ ...match, state: { ...match.state, live: true } }, now), 'live');
  assert.equal(verifiedSportsStatus({ ...match, state: { ...match.state, live: true, ended: true } }, now), 'closed');
  assert.equal(isCurrentRound(match, new Date(now - 1)), true);
  assert.equal(isCurrentRound(match, new Date(now)), false);
  const current = game('1', 500, now - 1, 'live');
  assert.equal(currentStatus(current, now, false), 'n/a');
  assert.equal(currentStatus(current, now + 60_000, true), 'n/a');
  assert.equal(currentStatus(game('2', 100, now), now, true), 'n/a');
  assert.equal(discoverHome([current], now, false).groups.size, 0);
  assert.equal(discoverHome([current], now, true).groups.size, 1);
});
