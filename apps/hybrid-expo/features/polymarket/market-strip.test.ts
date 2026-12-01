/**
 * The market screen's "Your position here" strip (issue #866): the pure
 * mapping from a position to the strip's text.
 *
 * Covered: the frame's own figures, a loss, zero P&L, fractional shares and
 * cents rounding, the no-NaN percent guard, the largest-by-current-value
 * pick across two outcomes, and the empty list showing no strip.
 *
 * Run: pnpm --filter hybrid-expo test:polymarket
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { marketStripData, marketStripDataForPositions } from './market-strip';

type StripPosition = Parameters<typeof marketStripData>[0];

function position(overrides: Partial<StripPosition> = {}): StripPosition {
  return {
    outcome: 'Lakers win',
    size: 120,
    avgPrice: 0.52,
    currentValue: 73.2,
    cashPnl: 10.8,
    ...overrides,
  };
}

test('the frame position maps to the frame text and the gain tone', () => {
  const lakers = position({ outcome: 'Lakers' });
  assert.deepEqual(marketStripData(lakers), {
    outcome: 'Lakers',
    sharesLine: '120 sh · avg 52¢',
    valueText: '$73.20',
    pnlText: '+$10.80 · +17.3%',
    pnlTone: 'gain',
  });
});

test('a loss shows the minus sign and the loss tone', () => {
  const strip = marketStripData(position({ currentValue: 58.8, cashPnl: -4.2 }));
  assert.equal(strip.pnlText, '-$4.20 · -6.7%');
  assert.equal(strip.pnlTone, 'loss');
});

test('zero P&L shows no sign and the neutral tone', () => {
  const strip = marketStripData(position({ cashPnl: 0 }));
  assert.equal(strip.pnlText, '$0.00 · 0.0%');
  assert.equal(strip.pnlTone, 'neutral');
});

test('fractional shares keep up to two decimals and the average rounds to whole cents', () => {
  const strip = marketStripData(position({ size: 10.52, avgPrice: 0.5249 }));
  assert.equal(strip.sharesLine, '10.52 sh · avg 52¢');
});

test('a whole share count shows no decimals', () => {
  const strip = marketStripData(position({ size: 120 }));
  assert.equal(strip.sharesLine, '120 sh · avg 52¢');
});

test('currentValue minus cashPnl of 0 or less maps to 0.0% without NaN or Infinity', () => {
  const strip = marketStripData(position({ currentValue: 10.8, cashPnl: 10.8 }));
  assert.equal(strip.pnlText, '+$10.80 · 0.0%');
  assert.ok(!strip.pnlText.includes('NaN'));
  assert.ok(!strip.pnlText.includes('Infinity'));
  const under = marketStripData(position({ currentValue: 5, cashPnl: 10.8 }));
  assert.equal(under.pnlText, '+$10.80 · 0.0%');
});

test('with two held outcomes the larger current value is chosen', () => {
  const bigger = position({ outcome: 'Lakers', currentValue: 73.2, cashPnl: 10.8 });
  const smaller = position({ outcome: 'Celtics', size: 40, avgPrice: 0.4, currentValue: 12, cashPnl: -3 });
  const strip = marketStripDataForPositions([smaller, bigger]);
  assert.equal(strip?.outcome, 'Lakers');
});

test('an empty list gives no strip', () => {
  assert.equal(marketStripDataForPositions([]), null);
});
