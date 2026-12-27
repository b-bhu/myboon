import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  assetId, collect, fixtures, groupMarkets, kickoff, label, open, resolveSelection, type Market, type Match,
} from './model';

function market(id: string, type: string, name = id) {
  return {
    id,
    groupItemTitle: name,
    state: { active: true, acceptingOrders: true, closed: false },
    events: [{ id: '17', title: 'Hull City AFC vs. Liverpool FC' }],
    sports: { sportsMarketType: type, gameStartTime: '2026-12-26 17:30:00+00' },
    metrics: { volume: '1.5' },
  } as unknown as Market;
}

test('join split pages and keep draw and away identities independent of order', async () => {
  const away = market('3', 'moneyline', 'Liverpool FC');
  async function* pages() {
    yield { items: [away, market('2', 'moneyline', 'Draw (Hull City AFC vs. Liverpool FC)')] };
    yield { items: [market('1', 'moneyline', 'Hull City AFC'), away] };
  }
  const rows = fixtures(await collect(pages()), []);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].lines.map(label), ['Hull City AFC', 'Draw', 'Liverpool FC']);
  assert.equal(rows[0].lines[2].id, '3');
  assert.equal(rows[0].volume, 4.5);
  assert.equal(rows[0].start, Date.UTC(2026, 11, 26, 17, 30));
  assert.ok(Number.isNaN(kickoff(undefined)));
});

test('include corners without gameId, retain unknown child types and reject unrelated events', () => {
  const root = { id: '17', title: 'Match', markets: [market('1', 'moneyline')] } as unknown as Match;
  const child = {
    id: '18',
    title: 'Match - Specials',
    parentEventId: '17',
    markets: [market('2', 'total_corners'), market('3', 'new_kind'), market('1', 'moneyline')],
  } as unknown as Match;
  const unrelated = { ...child, parentEventId: '99' as Match['id'], markets: [market('4', 'spreads')] };
  const groups = groupMarkets(root, [child, unrelated, child]);
  assert.deepEqual([...groups.keys()], ['Winner', 'Corners', 'Specials']);
  assert.deepEqual(
    [...groups.values()].flat().map((m) => m.id),
    ['1', '2', '3'],
  );
});

test('closed, inactive, paused and archived markets remain readable without enabling selection', () => {
  const m = market('3', 'moneyline');
  assert.equal(open(m), true);
  for (const flag of [
    { closed: true }, { active: false }, { acceptingOrders: false }, { archived: true },
    { enableOrderBook: false }, { active: null }, { acceptingOrders: null },
  ]) {
    assert.equal(open({ ...m, state: { ...m.state, ...flag } }), false);
  }
});

test('preserve the raw election slate and hide only unactivated candidates, including when they accept orders', () => {
  const candidate = market('1', '', 'Candidate');
  const inactive = { active: false, acceptingOrders: true, negRisk: true };
  const placeholder = { ...market('2', '', 'Person B'), state: { ...inactive, closed: false } };
  const resolved = { ...market('3', '', 'Result'), state: { ...inactive, closed: true } };
  const root = { id: '42', markets: [candidate, placeholder, resolved] } as unknown as Match;
  assert.deepEqual(groupMarkets(root, []).get('Outcomes')?.map(label), ['Candidate', 'Result']);
  assert.equal(root.markets.length, 3);
  assert.equal(open(root.markets[1]), false);
  const paused = market('4', 'moneyline');
  paused.state.active = false;
  paused.state.negRisk = true;
  assert.deepEqual(groupMarkets({ ...root, markets: [paused] }, []).get('Winner'), [paused]);
});

test('a single two-team moneyline uses both SDK labels and the selected protocol, never an ID fallback', () => {
  const line = {
    ...market('5', 'moneyline'),
    conditionId: '0x' + '1'.repeat(64),
    outcomes: {
      yes: { label: 'Bulls', tokenId: '10', positionId: '20' },
      no: { label: 'Heat', tokenId: '11', positionId: '21' },
    },
  };
  const root = {
    id: '17', state: { active: true, closed: false }, markets: [
      { ...line, version: 'v1' },
      { ...line, id: '6', version: 'v2' },
      { ...line, id: '7' },
      { ...line, id: '8', version: 'v2', outcomes: { ...line.outcomes, no: { tokenId: '11' } } },
      { ...line, id: '9', version: 'v1', conditionId: null },
    ],
  } as unknown as Match;
  const family = { root, requestedEventId: root.id, children: [], groups: groupMarkets(root, []) };
  assert.equal(assetId(root.markets[0], 'yes'), '10');
  assert.equal(assetId(root.markets[1], 'yes'), '20');
  assert.equal(resolveSelection(family, '5', 'no')?.assetId, '11');
  assert.deepEqual(resolveSelection(family, '6', 'no'), {
    rootEventId: '17', eventId: '17', marketId: '6', conditionId: line.conditionId, version: 'v2',
    side: 'no', label: 'Heat', marketTitle: '5', assetId: '21', available: true,
  });
  for (const id of ['7', '8', '9', 'missing']) assert.equal(resolveSelection(family, id, 'no'), null);
});

test('stale fast round stays readable while awaiting settlement', () => {
  const root = {
    id: '17', slug: 'btc-updown-5m-1735689600', state: { active: true, closed: false },
    schedule: { startTime: '2025-01-01T00:00Z', endDate: '2025-01-01T00:05Z' },
    markets: [{
      ...market('1', ''), conditionId: '0x' + '1'.repeat(64), version: 'v1',
      outcomes: { yes: { label: 'Up', tokenId: '10' }, no: { label: 'Down', tokenId: '11' } },
    }],
  } as unknown as Match;
  const family = { root, requestedEventId: root.id, children: [], groups: groupMarkets(root, []) };
  const available = (at: string) => resolveSelection(family, '1', 'yes', new Date(at))?.available;
  assert.equal(available('2024-12-31T23:59:59.999Z'), false);
  assert.equal(available('2025-01-01T00:00Z'), true);
  assert.equal(available('2025-01-01T00:04:59.999Z'), true);
  assert.equal(available('2025-01-01T00:05Z'), false);
});
