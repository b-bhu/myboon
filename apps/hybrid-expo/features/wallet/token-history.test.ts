import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { comparisonWindow, historyWindow, marketGrid, marketPath, periodChange, tokenInstrument, SOL_ADDRESS } from './token-history';

describe('token history', () => {
  it('requests both endpoints for full charts, leaving the row timeline at 24 closes', () => {
    const now = Date.parse('2026-12-22T15:34Z');
    for (const [period, lower, baseline, count] of [
      ['1D', '2026-12-21T14', '2026-12-21T15', 25],
      ['1W', '2026-12-15T14', '2026-12-15T15', 169],
      ['1M', '2026-11-22T14', '2026-11-22T15', 721],
      ['3M', '2026-09-22T00', '2026-09-23T00', 91],
      ['1Y', '2025-12-21T00', '2025-12-22T00', 366],
    ] as const) {
      const window = comparisonWindow(period, now);
      const query = new URL(marketPath('coin:solana', window), 'https://market.example').searchParams;
      const hourly = lower.endsWith('14');
      const upper = hourly ? '2026-12-22T15:00:00.000Z' : '2026-12-22T00:00:00.000Z';
      assert.equal(query.get('interval'), hourly ? '1h' : '1d');
      assert.equal(query.get('from'), lower + ':00:00.000Z');
      assert.equal(query.get('to'), upper);
      const grid = marketGrid(null, 'coin:solana', window);
      assert.equal(grid.length, count);
      assert.equal(grid[0].time, Date.parse(baseline + ':00Z'));
      assert.equal(grid.at(-1)?.time, Date.parse(upper));
      if (period === '1D') assert.deepEqual(grid.slice(1), marketGrid(null, 'coin:solana', historyWindow(period, now)));
    }
  });

  it('rejects invalid or isolated comparison endpoints and overflowing results', () => {
    for (const [base, target] of [[NaN, 1], [0, 1], [-3, 1], [1, -1], [1, Infinity], [Number.MIN_VALUE, 1]]) {
      const data = [{ time: 0, value: base }, { time: 1, value: target }];
      assert.equal(periodChange(data, data[1]), null);
    }
  });

  it('uses aligned completed UTC closes and the requested USD instrument scope', () => {
    const now = Date.UTC(2026, 11, 21, 12, 37);
    const window = historyWindow('1D', now);
    assert.equal(window.interval, '1h');
    assert.equal(window.count, 24);
    assert.equal(window.end, Date.UTC(2026, 11, 21, 12));
    assert.equal(tokenInstrument(SOL_ADDRESS, true), 'coin:solana');
    const mint = 'So11111111111111111111111111111111111111112';
    assert.equal(tokenInstrument(mint, false), `solana:token:${mint}`);
    assert.equal(tokenInstrument(SOL_ADDRESS, false), `solana:token:${SOL_ADDRESS}`);
    assert.equal(tokenInstrument('bad', false), null);
    assert.equal(tokenInstrument('bad', true), null);
    assert.match(marketPath('coin:solana', window), /currency=USD/);
  });

  it('keeps missing and mismatched candle closes as gaps on the shared grid', () => {
    const window = historyWindow('1D', Date.UTC(2026, 11, 21, 12));
    const close = window.start + window.step;
    const grid = marketGrid(
      {
        instrument: 'coin:solana',
        currency: 'USD',
        interval: '1h',
        points: [
          { time: new Date(close).toISOString(), close: 99 },
          { time: new Date(close + window.step * 2).toISOString(), close: 101 },
        ],
      } as never,
      'coin:solana',
      window,
    );
    assert.equal(grid.length, 24);
    assert.equal(grid[0]?.value, 99);
    assert.equal(grid[1]?.value, null);
    assert.equal(grid[2]?.value, 101);
    assert.ok(marketGrid(null, 'coin:solana', window).every((point) => point.value === null));
  });
});
