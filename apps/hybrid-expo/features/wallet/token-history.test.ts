import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { historyWindow, marketGrid, marketPath, tokenInstrument, SOL_ADDRESS } from './token-history';

describe('token history', () => {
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
