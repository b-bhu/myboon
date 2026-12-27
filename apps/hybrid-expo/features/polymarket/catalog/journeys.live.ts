// Opt-in public reads only. Requires the current SDK, network access and live fixtures.
// Run pnpm test:polymarket:live in apps/hybrid-expo. Never sign or submit an order.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  currentRound, matchDetails, resolveSelection, schedule, searchCatalog,
  type EventFamily, type Fixture, type Market, type Side,
} from './catalog';
import { client } from './client';
import { fetchPolymarketSearch } from './search';

function report(family: EventFamily) {
  const ids = [...family.groups.values()].flat().map(m => m.id);
  assert.equal(new Set(ids).size, ids.length);
  console.log(family.root.id, family.root.slug, family.children.length, 'children,', ids.length, 'listed markets');
  return ids;
}

async function verifyBook(family: EventFamily, market: Market, side: Side) {
  const selection = resolveSelection(family, market.id, side);
  assert(selection?.available, 'Expected a currently available outcome on ' + market.slug);
  const book = await client.fetchOrderBook({ assetId: selection.assetId });
  assert.equal(book.conditionId, selection.conditionId);
  assert.equal(book.assetId, selection.assetId);
  console.log(market.id, selection.version, selection.marketTitle, side, selection.label, 'CLOB matched');
  return selection;
}

async function openFixture(row: Fixture | undefined) {
  assert(row, 'Expected an active fixture in the current schedule window');
  const family = await matchDetails({ slug: row.slug });
  assert.equal(family.root.id, row.id);
  const ids = report(family);
  for (const line of row.lines) {
    assert(ids.includes(line.id));
    assert.equal(row.start, Date.parse(line.sports.gameStartTime!));
  }
  return family;
}

test('Premier League → Liverpool via search and schedule, with distinct Draw, Liverpool Yes and No', async () => {
  const search = await fetchPolymarketSearch('Liverpool');
  assert(search.teams.some(t => t.league === 'epl' && /Liverpool/i.test(t.name)));
  const row = (await schedule('epl')).find(r => search.events.some(e => e.kind === 'sports' && e.slug === r.slug));
  const family = await openFixture(row);
  // Draw contains both team names in parentheses. Require the exact team.
  const win = row!.lines.find(m => /^Liverpool(?: FC)?$/i.test(m.groupItemTitle ?? ''));
  const draw = row!.lines.find(m => /^Draw\b/i.test(m.groupItemTitle ?? ''));
  assert(win && draw);
  const yes = await verifyBook(family, win, 'yes');
  const no = await verifyBook(family, win, 'no');
  const tie = await verifyBook(family, draw, 'yes');
  assert.match(yes.marketTitle, /^Liverpool(?: FC)?$/i);
  assert.equal(tie.marketTitle, 'Draw');
  assert.equal(yes.conditionId, no.conditionId);
  assert.notEqual(tie.conditionId, yes.conditionId);
  assert.equal(new Set([yes.assetId, no.assetId, tie.assetId]).size, 3);
});

test('Closed Liverpool → corners without game ID, cross-checked against raw Gamma', async () => {
  const results = await schedule('epl', true, {
    endDateMin: new Date('2026-12-25T00:00Z'), endDateMax: new Date('2026-12-28T00:00Z'),
  });
  const row = results.find(r => r.slug === 'epl-hul-liv-2026-12-26');
  assert(row);
  const family = await matchDetails('1583099');
  assert.equal(family.root.id, row.id);
  const corners = family.children.find(e => e.id === family.requestedEventId);
  assert(corners && corners.sports.gameId == null);
  const response = await fetch('https://gamma-api.polymarket.com/events/keyset?parent_event_id='
    + row.id + '&closed=true&version=v1&version=v2&limit=100');
  assert(response.ok);
  const { events, next_cursor } = await response.json() as {
    events: { markets: { id: string }[] }[]; next_cursor?: string;
  };
  assert(!next_cursor);
  const expected = [...row.lines.map(m => String(m.id)), ...events.flatMap(e => e.markets.map(m => m.id))];
  const ids = report(family);
  assert.deepEqual(new Set(ids), new Set(expected));
  for (const id of ids) assert.equal(resolveSelection(family, id, 'yes')?.available, false);
});

test('NBA → both team sides of one moneyline contract', async () => {
  const row = (await schedule('nba')).find(r => r.lines.length === 1 && r.start > Date.now());
  const family = await openFixture(row);
  const one = await verifyBook(family, row!.lines[0], 'yes');
  const two = await verifyBook(family, row!.lines[0], 'no');
  assert.notEqual(one.assetId, two.assetId);
  assert.notEqual(one.label, two.label);
});

test('Cricket → three-way international fixture with no required game ID', async () => {
  const row = (await schedule('crint')).find(r => r.lines.length === 3 && r.lines.every(m => !m.sports.gameId));
  const family = await openFixture(row);
  const draw = row!.lines.find(m => /draw/i.test(m.groupItemTitle ?? ''));
  assert(draw);
  await verifyBook(family, draw, 'yes');
});

test('Bitcoin → current 5-minute round → Up and Down', async () => {
  const now = new Date();
  const round = await currentRound('btc-up-or-down-5m', now);
  assert(round);
  const start = Date.parse(round.schedule.startTime!);
  const end = Date.parse(round.schedule.endDate!);
  assert.equal(end - start, 300_000);
  assert(start <= +now && +now < end);
  const family = await matchDetails(round.id);
  report(family);
  const market = family.root.markets[0];
  assert.equal((await verifyBook(family, market, 'yes')).label, 'Up');
  assert.equal((await verifyBook(family, market, 'no')).label, 'Down');
});

test('Politics → French election → candidate, without inactive placeholders', async () => {
  const page = await searchCatalog('French presidential election');
  const event = page.events.find(e => e.slug === 'next-french-presidential-election');
  assert(event);
  const family = await matchDetails(event.id);
  const ids = report(family);
  for (const m of family.root.markets.filter(m => m.state.active === false && !m.state.closed)) {
    assert(!ids.includes(m.id));
    assert(!resolveSelection(family, m.id, 'yes')?.available);
  }
  const candidate = family.root.markets.find(m => resolveSelection(family, m.id, 'yes')?.available);
  assert(candidate && !/^Person\b/i.test(candidate.groupItemTitle ?? ''));
  await verifyBook(family, candidate, 'yes');
});

test('Search pagination and closed results', async () => {
  const first = await searchCatalog('Liverpool', { pageSize: 5 });
  assert(first.hasMore && first.nextCursor);
  const seen = new Set(first.events.map(e => String(e.id)));
  const second = await searchCatalog('Liverpool', { pageSize: 5, cursor: first.nextCursor, seen });
  assert(second.events.length && second.events.every(e => !e.state.closed && !seen.has(e.id)));
  const history = await searchCatalog('Liverpool', { closed: true });
  assert(history.events.length && history.events.every(e => e.state.closed));
});
