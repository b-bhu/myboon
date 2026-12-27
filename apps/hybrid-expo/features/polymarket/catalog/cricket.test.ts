import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import { client } from './client';
import { fetchCricketDetail } from './cricket';

const slug = 'crint-aus-nzl-2026-12-25';
const fixture = { id: '1', slug, title: 'Test Match: Australia vs New Zealand', active: true, closed: false };
const lines = ['Australia', 'Draw', 'New Zealand'].map((team, i) => ({
  id: String(i + 1), version: 'v2', conditionId: '0x' + String(i + 1).repeat(64),
  groupItemTitle: team, sportsMarketType: 'moneyline', active: true, closed: false,
  outcomes: ['Yes', 'No'], outcomePrices: ['0.3', '0.7'], acceptingOrders: true,
  clobTokenIds: ['900', '901'], positionIds: [String(100 + i), String(110 + i)],
}));

test('three-way cricket preserves each named winner and the independent draw asset', async t => {
  const sdk = createPublicClient({
    fetch: async () => Response.json({ ...fixture, markets: [lines[2], lines[0], lines[1]] }),
  });
  t.mock.method(client, 'fetchEvent', sdk.fetchEvent);
  const detail = await fetchCricketDetail(slug);
  assert(detail.active);
  assert.deepEqual(detail.outcomes.map(o => [o.label, o.conditionId, o.clobTokenIds]), [
    ['Australia', lines[0].conditionId, ['100']],
    ['Draw', lines[1].conditionId, ['101']],
    ['New Zealand', lines[2].conditionId, ['102']],
  ]);
});

test('two-way cricket keeps both teams and prevents orders after the event closes', async t => {
  const market = { ...lines[0], version: 'v1', outcomes: ['Australia', 'New Zealand'] };
  const sdk = createPublicClient({
    fetch: async () => Response.json({ ...fixture, markets: [market], closed: true }),
  });
  t.mock.method(client, 'fetchEvent', sdk.fetchEvent);
  const detail = await fetchCricketDetail(slug);
  assert.equal(detail.status, 'closed');
  assert.equal(detail.active, false);
  assert.deepEqual(detail.outcomes.map(o => [o.label, o.clobTokenIds]), [
    ['Australia', ['900']], ['New Zealand', ['901']],
  ]);
  await assert.rejects(fetchCricketDetail('crint-wrong'), /Invalid cricket/);
});
