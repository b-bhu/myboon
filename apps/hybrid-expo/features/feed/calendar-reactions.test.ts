import assert from 'node:assert/strict';
import test from 'node:test';
import type { CalendarHistoryMarket, CalendarHistoryRelease } from '@myboon/shared/calendar';
import { reactionWindow } from './calendar-reactions';

const markets: CalendarHistoryMarket[] = [
  { symbol: 'BTC', displaySymbol: 'BTC', displayName: 'Bitcoin', rank: 1 },
  { symbol: 'xyz:SP500', displaySymbol: 'SPX', displayName: 'S&P 500', rank: 2 },
  { symbol: 'xyz:GOLD', displaySymbol: 'GOLD', displayName: 'Gold', rank: 3 },
];
const release: CalendarHistoryRelease = {
  date: '2026-11-10', title: 'CPI', startsAt: '2026-11-10T19:00:00+05:30',
  period: null, unit: '%', actual: 3, previous: null, estimate: null,
  moves: [{ symbol: 'BTC', changePct: 99 }],
};
const now = Date.parse('2026-11-11T13:30:00Z');
const perp = {
  kind: 'perpetual', instrument: 'BTC', currency: 'USD', changePct: -0.8,
  from: '2026-11-10T13:00:00Z', to: '2026-11-11T13:00:00Z', attribution: 'Hyperliquid',
} as const;
const spot = {
  ...perp, kind: 'spot', instrument: 'Bitcoin', changePct: 1.2, attribution: 'Data by Coingecko API',
} as const;

test('groups a completed CPI window by market, keeping spot separate and credits verbatim', () => {
  const reactions = [
    { ...perp, instrument: 'xyz:GOLD', changePct: 0 },
    perp, spot, { ...perp, instrument: 'xyz:SP500', changePct: 2 },
  ];
  assert.deepEqual(reactionWindow({ ...release, reactions }, markets, now), {
    from: Date.parse(perp.from), to: Date.parse(perp.to),
    moves: [
      { name: 'BTC', kind: 'spot', text: '+1.20%', dir: 'up' },
      { name: 'BTC', kind: 'perpetual', text: '−0.80%', dir: 'down' },
      { name: 'S&P 500', kind: 'perpetual', text: '+2.00%', dir: 'up' },
      { name: 'Gold', kind: 'perpetual', text: '0.00%', dir: 'flat' },
    ],
    credits: [spot.attribution, perp.attribution],
  });
});

test('requires an exact release time and 24 elapsed hours even after the last candle closed', () => {
  const row = { ...release, reactions: [perp] };
  for (const clock of [now - 1, Date.parse(perp.from), NaN]) assert.equal(reactionWindow(row, markets, clock), null);
  for (const startsAt of [null, release.date, '2026-11-10T13:30:00', 'invalid']) {
    assert.equal(reactionWindow({ ...row, startsAt }, markets, now), null);
  }
});

test('ignores legacy moves and malformed, uncredited, misaligned or unlinked reactions', () => {
  for (const reactions of [
    undefined, {}, [], [null], [{ ...perp, currency: 'EUR' }], [{ ...perp, kind: 'future' }],
    [{ ...perp, from: release.startsAt }], [{ ...perp, to: '2026-11-11T12:00:00Z' }],
    [{ ...perp, from: '2026-11-10T12:00:00Z', to: '2026-11-11T12:00:00Z' }],
    [{ ...perp, attribution: ' ' }], [{ ...perp, attribution: null }], [{ ...perp, instrument: 'Gold' }],
    [{ ...spot, instrument: 'Ethereum' }], ...[null, '0', NaN, Infinity, -101].map(changePct => [{ ...perp, changePct }]),
  ]) {
    assert.equal(reactionWindow({ ...release, reactions } as CalendarHistoryRelease, markets, now), null);
  }
  assert.equal(reactionWindow({ ...release, reactions: [spot] }, markets.slice(1), now), null);
});

test('keeps partial perps in order with dashes, never infers spot or exposes venue IDs', () => {
  const reactions = [perp, perp, { ...perp, instrument: 'xyz:GOLD', attribution: '' }];
  const result = reactionWindow({ ...release, reactions }, [
    ...markets.slice(0, 1), ...markets.slice(0, 1),
    { ...markets[1]!, displayName: 'xyz:SP500' },
    { ...markets[2]!, displayName: '', displaySymbol: 'xyz:GOLD' },
  ], now);
  assert.deepEqual(result?.moves, [
    { name: 'BTC', kind: 'perpetual', text: '−0.80%', dir: 'down' },
    { name: 'SPX', kind: 'perpetual', text: '—', dir: 'none' },
  ]);
});

test('conflicting duplicates cannot supply a value or a credit', () => {
  const reactions = [spot, perp, { ...perp, changePct: 4 }];
  const result = reactionWindow({ ...release, reactions }, markets, now);
  assert.deepEqual(result?.credits, [spot.attribution]);
  assert.equal(result?.moves[1]?.dir, 'none');
  assert.equal(reactionWindow({ ...release, reactions: reactions.slice(1) }, markets, now), null);
});
