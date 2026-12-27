import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import { currentRound, isCurrentRound, isFastRound, type Match } from './catalog';
import { client } from './client';

const slug = 'btc-up-or-down-5m';
const startTime = '2026-01-01T00:00:00Z';
const endDate = '2026-01-01T00:05:00Z';
const round = {
  series: [{ slug }],
  schedule: { startTime, endDate, startDate: '2025-12-31T00:00:00Z' },
  state: { active: true, closed: false },
} as unknown as Match;

test('round windows use startTime inclusive through endDate exclusive, even while awaiting settlement', () => {
  assert.ok(isFastRound(round));
  assert.equal(isFastRound({ slug: 'epl-liv' } as Match), false);
  assert.equal(isCurrentRound(round, new Date(Date.parse(startTime) - 1)), false);
  assert.ok(isCurrentRound(round, new Date(startTime)));
  assert.ok(isCurrentRound(round, new Date(Date.parse(endDate) - 1)));
  assert.equal(isCurrentRound(round, new Date(endDate)), false);
  const closed = { ...round, state: { ...round.state, closed: true } };
  assert.equal(isCurrentRound(closed, new Date(startTime)), false);
});

test('round lookup excludes adjacent windows and never invents a missing price target', async t => {
  const urls: URL[] = [];
  const sdk = createPublicClient({
    fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : input);
      urls.push(url);
      if (url.pathname === '/series') return Response.json([{ id: '12', slug }]);
      const active = { id: '33', startTime, endDate, active: true, closed: false };
      return Response.json({ events: [
        { ...active, id: '32', endDate: startTime },
        active,
        { ...active, id: '34', startTime: endDate },
      ] });
    },
  });
  t.mock.method(client, 'listSeries', sdk.listSeries);
  t.mock.method(client, 'listEvents', sdk.listEvents);
  const event = await currentRound(slug, new Date(startTime));
  assert.equal(event?.id, '33');
  assert.equal(event?.metadata?.priceToBeat, undefined);
  assert.equal(urls[0].searchParams.get('slug'), slug);
  assert.equal(urls[0].searchParams.get('exclude_events'), 'true');
  const filters = urls[1].searchParams;
  assert.equal(filters.get('series_id'), '12');
  assert.equal(filters.get('closed'), 'false');
  assert.equal(Date.parse(filters.get('start_time_max')!), Date.parse(startTime));
  assert.equal(Date.parse(filters.get('end_date_min')!), Date.parse(startTime));
  assert.equal(await currentRound('unknown', new Date(startTime)), null);
  assert.equal(urls.length, 3);
});
