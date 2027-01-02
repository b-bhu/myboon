import assert from 'node:assert/strict';
import { type TestContext } from 'node:test';
import { createPublicClient } from '@polymarket/client';
import { client } from './client';
import * as search from './search';

export const now = new Date('2027-01-10T12:02:00Z');
export function line(id: string, question: string, changes: object = {}) {
  return {
    id, slug: 'line-' + id, question, version: 'v2', conditionId: '0x' + id.padStart(64, 'a'),
    outcomes: ['Yes', 'No'], outcomePrices: ['0.6', '0.4'], positionIds: [id + '1', id + '2'],
    clobTokenIds: [id + '3', id + '4'], active: true, closed: false, acceptingOrders: true, ...changes,
  };
}
export const fixture = {
  id: '10', title: 'Liverpool vs Everton', slug: 'epl-liv-eve-2027-01-10',
  active: true, closed: false, live: true, startTime: '2027-01-10T12:00:00Z',
  tags: [{ id: '1', label: 'Sports', slug: 'sports' }],
  markets: [
    line('20', 'Liverpool win', { sportsMarketType: 'moneyline' }),
    line('21', 'Draw', { sportsMarketType: 'moneyline', outcomes: ['No', 'Yes'] }),
    line('25', 'Handicap', { sportsMarketType: 'spreads', outcomes: ['Liverpool -1.5', 'Everton +1.5'] }),
  ],
};
export const totals = {
  ...fixture, id: '11', parentEventId: 10, slug: 'epl-liv-eve-totals', title: 'Total goals',
  markets: [
    line('22', 'Match total 2.5', { sportsMarketType: 'soccer_totals', outcomes: ['Over', 'Under'] }),
    line('23', 'Liverpool team total 2.5', { sportsMarketType: 'team_totals', outcomes: ['Under', 'Over'] }),
  ],
};
export const closed = {
  ...totals, id: '12', closed: true,
  markets: [line('24', 'Match total 3.5', { sportsMarketType: 'totals', closed: true, outcomes: ['Over', 'Under'],
    version: 'v1', umaResolutionStatus: 'resolved' })],
};
export const prediction = {
  id: '81', title: 'Will Bitcoin trade above $70,000?', slug: 'bitcoin-price', active: true, closed: false,
  category: 'Crypto', markets: [line('82', 'Bitcoin above $70,000?')],
};
export const round = {
  ...prediction, id: '83', title: 'Bitcoin Up or Down', slug: 'btc-updown-5m-1234',
  startTime: '2027-01-10T12:00:00Z', endDate: '2027-01-10T12:05:00Z',
  markets: [line('84', 'Bitcoin Up or Down', { outcomes: ['Up', 'Down'] })],
};
export const past = {
  ...round, id: '85', slug: 'btc-updown-5m-1111', closed: true,
  startTime: '2027-01-08T12:00:00Z', endDate: '2027-01-08T12:05:00Z',
  markets: [line('86', 'Bitcoin Up or Down', { outcomes: ['Down', 'Up'], closed: true })],
};
export const criteria = (text: string, scope: search.SearchScope = 'Everywhere', shortcut: search.SearchCriteria['shortcut'] = null) =>
  ({ text, scope, shortcut });

export function setup(t: TestContext, hits: object[], later?: object[]) {
  const urls: URL[] = [];
  const sdk = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    urls.push(url);
    if (url.pathname === '/public-search') {
      const first = url.searchParams.get('page') === '1';
      return Response.json({ events: first ? hits : later ?? [], pagination: { hasMore: first && !!later, totalResults: 56 } });
    }
    if (url.pathname === '/events/keyset') {
      const events = url.searchParams.has('parent_event_id') ? [totals, closed] : url.searchParams.has('id') ? [fixture] : hits;
      return Response.json({ events });
    }
    const found = [fixture, totals, closed, prediction, round, past].find(e => url.pathname === '/events/' + e.id);
    assert.ok(found, url.pathname);
    return Response.json(found);
  } });
  for (const name of ['search', 'listEvents', 'fetchEvent'] as const) t.mock.method(client, name, sdk[name]);
  return { urls, sdk };
}
