/**
 * cashOutSheetLines — the Polymarket cash-out sheet's display lines (issue
 * #846, design wallet.html frame "8. App views > Polymarket · Cash out sheet"
 * at d39cd349). The frame's Lakers figures are the worked example: position
 * 120 sh · avg 52¢, best bid 61¢ × 120 sh → sell at market $73.20, proceeds
 * $72.84 → fee −$0.36, you receive ≈ $72.84, swipe "$72.84 from Lakers win".
 * Live quotes differ; nothing in the helper is hard-coded.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PositionSellQuote } from './positionSellQuoteMap';
import { cashOutSheetLines, type CashOutSheetPosition } from './cash-out-sheet';

function lakersPosition(overrides: Partial<CashOutSheetPosition> = {}): CashOutSheetPosition {
  return {
    title: 'Lakers vs Celtics',
    outcome: 'Lakers win',
    size: 120,
    avgPrice: 0.52,
    currentValue: 73.2,
    ...overrides,
  };
}

function lakersQuote(overrides: Partial<PositionSellQuote> = {}): PositionSellQuote {
  return {
    asset: 'token-1',
    executable: true,
    requestedShares: 120,
    filledShares: 120,
    averagePrice: 0.607,
    limitPrice: 0.61,
    bestBid: 0.61,
    estimatedProceeds: 72.84,
    cashPnl: 2.04,
    percentPnl: 2.9,
    unfilledShares: 0,
    loading: false,
    error: null,
    ...overrides,
  };
}

// --- Lakers-shaped fixture: the design frame's exact lines ---
test('Lakers fixture shows the frame title, sub, position row, market, fee, receive and swipe lines', () => {
  const lines = cashOutSheetLines(lakersPosition(), lakersQuote());

  assert.equal(lines.title, 'Cash out');
  assert.equal(lines.sub, 'Lakers vs Celtics · Lakers win');
  assert.equal(lines.position, '120 sh · avg 52¢');
  assert.equal(lines.sellAtMarket, '$73.20');
  assert.equal(lines.feeAndSlippage, '−$0.36');
  assert.equal(lines.youReceive, '≈ $72.84');
  assert.equal(lines.youReceiveUp, true);
  assert.equal(lines.note, 'Goes to your Polymarket cash. The price can move before it fills.');
  assert.equal(lines.swipeCaption, 'Swipe to cash out');
  assert.equal(lines.swipeStrong, '$72.84 from Lakers win');
  assert.equal(lines.swipeEnabled, true);
  assert.equal(lines.quoteError, null);
});

// --- sell-at-market source: bestBid × requestedShares, else currentValue ---
test('sell at market falls back to position.currentValue when the quote has no bestBid', () => {
  const lines = cashOutSheetLines(lakersPosition(), lakersQuote({ bestBid: null, averagePrice: null, limitPrice: null }));
  assert.equal(lines.sellAtMarket, '$73.20');
});

test('sell at market uses position.size when requestedShares are missing', () => {
  const lines = cashOutSheetLines(lakersPosition(), lakersQuote({ requestedShares: Number.NaN }));
  assert.equal(lines.sellAtMarket, '$73.20');
});

test('sell at market is no-data when neither the bid nor the current value is known', () => {
  const lines = cashOutSheetLines(lakersPosition({ currentValue: Number.NaN }), lakersQuote({ bestBid: null }));
  assert.equal(lines.sellAtMarket, '—');
});

// --- fee and slippage: market − proceeds, zero as "$0.00" ---
test('a zero fee (sell at market equals proceeds) formats as $0.00', () => {
  const lines = cashOutSheetLines(lakersPosition(), lakersQuote({ bestBid: 0.61, estimatedProceeds: 73.2 }));
  assert.equal(lines.sellAtMarket, '$73.20');
  assert.equal(lines.feeAndSlippage, '$0.00');
});

test('fee is no-data when proceeds are missing', () => {
  const lines = cashOutSheetLines(lakersPosition(), lakersQuote({ estimatedProceeds: null }));
  assert.equal(lines.feeAndSlippage, '—');
});

// --- unknown proceeds: no-data rows, waiting swipe, swipe gate off ---
test('unknown proceeds give no-data receive row and a waiting, disabled swipe', () => {
  const lines = cashOutSheetLines(lakersPosition(), lakersQuote({ estimatedProceeds: null }));
  assert.equal(lines.youReceive, '—');
  assert.equal(lines.youReceiveUp, false);
  assert.equal(lines.swipeStrong, 'Waiting for a quote');
  assert.equal(lines.swipeEnabled, false);
});

// --- quote error: surfaced for the error + Retry row, swipe gate off ---
test('a quote error is surfaced and turns the swipe gate off', () => {
  const lines = cashOutSheetLines(
    lakersPosition(),
    lakersQuote({ executable: false, estimatedProceeds: null, bestBid: null, error: 'Could not load a live cashout quote.' }),
  );
  assert.equal(lines.quoteError, 'Could not load a live cashout quote.');
  assert.equal(lines.swipeEnabled, false);
  assert.equal(lines.swipeStrong, 'Waiting for a quote');
});

// --- swipe gate: loading or not executable disables the swipe ---
test('a loading quote keeps the swipe gate off', () => {
  const lines = cashOutSheetLines(lakersPosition(), lakersQuote({ loading: true }));
  assert.equal(lines.swipeEnabled, false);
});

test('a non-executable quote keeps the swipe gate off', () => {
  const lines = cashOutSheetLines(lakersPosition(), lakersQuote({ executable: false }));
  assert.equal(lines.swipeEnabled, false);
});

// --- position line: missing parts show the no-data glyph ---
test('a missing average shows the no-data glyph in the position line', () => {
  const lines = cashOutSheetLines(lakersPosition({ avgPrice: Number.NaN }), lakersQuote());
  assert.equal(lines.position, '120 sh · avg —');
});

test('a missing size shows the no-data glyph in the position line', () => {
  const lines = cashOutSheetLines(lakersPosition({ size: Number.NaN }), lakersQuote());
  assert.equal(lines.position, '— · avg 52¢');
});

test('both parts missing shows the no-data glyph for the whole position line', () => {
  const lines = cashOutSheetLines(lakersPosition({ size: Number.NaN, avgPrice: Number.NaN }), lakersQuote());
  assert.equal(lines.position, '—');
});

// --- share format matches the positions card (market-strip rule) ---
test('fractional shares trim trailing zeros like the positions card', () => {
  const lines = cashOutSheetLines(lakersPosition({ size: 10.52 }), lakersQuote());
  assert.equal(lines.position, '10.52 sh · avg 52¢');
});
