import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkedContext, closeRange, HOUR, historyInstrument, hourlyCloses, publicUpdates, tokenOverview, tokenRoute } from './state';

test('token links and updates use a mint, never the ticker', () => {
  const mint = 'So11111111111111111111111111111111111111112';
  assert.equal(tokenRoute('SOL'), null);
  assert.equal(tokenRoute('A'.repeat(32)), null);
  assert.deepEqual(tokenRoute(mint)?.params, { mint });
  const rows = [{ asset: { symbol: 'SOL' } }, { assets: [{ mint }] }, { asset: { mint } }];
  assert.deepEqual(publicUpdates({ updates: rows } as never, mint), rows.slice(1));
  assert.equal(checkedContext({ mint: 'other', rows: [], part: 'overview' } as never, mint, 'overview'), null);
});

test('hourly range keeps tiny prices visible and adds precision for nearly equal closes', () => {
  assert.equal(closeRange(0.00001234567891, 0.00005678912345), '$0.000012346 – $0.000056789');
  assert.equal(closeRange(1.23456789e-12, 2e-12), '$1.2346e-12 – $2e-12');
  assert.equal(closeRange(1.000001, 1.000002), '$1.000001 – $1.000002');
  assert.equal(closeRange(1, 1.000000001), '≈$1');
  assert.equal(closeRange(1234.567, 1234.567), '$1,234.6');
  assert.equal(closeRange(0, 2), 'Unavailable');
  assert.equal(closeRange(1, Infinity), 'Unavailable');
  assert.equal(closeRange(NaN, 2), 'Unavailable');
});

test('overview only identifies a token and sampled pool from the matching overview', () => {
  const mint = 'So11111111111111111111111111111111111111112';
  const data = { mint, name: 'Solana', symbol: 'SOL', part: 'overview' as const,
    rows: [{ name: 'Price', value: 'Unavailable' }, { name: 'Buys / sells · 24h · one pool', value: '1 / 2', address: 'pool' }],
    stale: true, fetchedAt: 123, source: 'CoinGecko' };
  assert.deepEqual(tokenOverview(data, mint), { title: 'Solana · SOL', pool: 'pool', context: data });
  assert.equal(tokenOverview({ ...data, symbol: undefined }, mint).title, 'Solana');
  assert.equal(tokenOverview({ ...data, name: 'SOL' }, mint).title, 'SOL');
  assert.equal(tokenOverview({ ...data, rows: [] }, mint).pool, undefined);
  const fallback = { title: 'So11…1112', context: null, pool: undefined };
  assert.deepEqual(tokenOverview(undefined, mint), fallback);
  assert.deepEqual(tokenOverview({ ...data, mint: 'other' }, mint), fallback);
  assert.deepEqual(tokenOverview({ ...data, part: 'pools' }, mint), fallback);
});

test('hourly chart requires the requested asset, denomination, window and ordered closes', () => {
  const mint = 'So11111111111111111111111111111111111111112';
  const end = 48 * HOUR;
  const iso = (ms: number) => new Date(ms).toISOString();
  const points = [1, 5, 24].map(hour => ({ time: iso(24 * HOUR + hour * HOUR), close: hour, volume: null }));
  const history = { instrument: historyInstrument(mint), baseAddress: mint, quoteAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', interval: '1h' as const,
    currency: 'USD' as const, from: iso(24 * HOUR), to: iso(end), asOf: iso(end), coverage: 'partial' as const,
    points, attribution: 'CoinGecko' };
  assert.equal(history.instrument, 'solana:pool:Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE');
  assert.equal(historyInstrument(history.quoteAddress), 'solana:token:' + history.quoteAddress);
  assert.deepEqual(hourlyCloses(history, mint, end), points);
  assert.equal(hourlyCloses({ ...history, quoteAddress: mint }, mint, end), null);
  assert.equal(hourlyCloses({ ...history, instrument: 'solana:token:' + mint }, mint, end), null);
  assert.equal(hourlyCloses(history, mint, end + HOUR), null);
  assert.equal(hourlyCloses({ ...history, baseAddress: 'other' }, mint, end), null);
  assert.equal(hourlyCloses({ ...history, currency: 'quote' }, mint, end), null);
  assert.equal(hourlyCloses({ ...history, points: [...points].reverse() }, mint, end), null);
  assert.equal(hourlyCloses({ ...history, points: [{ ...points[0], time: 'bad' }] }, mint, end), null);
});
