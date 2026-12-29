import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { marketChartTheme } from './market-chart.theme';

function source(relativeUrl: string): string {
  return readFileSync(fileURLToPath(new URL(relativeUrl, import.meta.url).href), 'utf8');
}

describe('shared chart boundary', () => {
  it('MC1520-11 keeps storage, preferences and host dependencies out of the actual V2 renderer graph', () => {
    const files = readdirSync(fileURLToPath(new URL('.', import.meta.url).href));
    const visited = new Set<string>();
    function walk(name: string) {
      if (visited.has(name)) return;
      visited.add(name);
      const file = files.find(f => f === name + '.ts' || f === name + '.tsx');
      assert.ok(file, name);
      const text = source('./' + file);
      assert.doesNotMatch(text, /async-storage|AsyncStorage|market-chart\.prefer|market_screen_rsi_pane_open|useWallet|fetchPhoenix|fetchPacifica/);
      for (const [, child] of text.matchAll(/(?:from\s+|require\()['"](?:\.\/|@\/features\/charts\/)([^'"]+)['"]/g)) {
        if (!child.startsWith('../')) walk(child);
      }
    }
    for (const name of ['market-chart', 'market-chart-panel', 'market-chart.split', 'price-chart', 'price-chart.input',
      'price-chart.controls', 'price-chart.studies', 'price-chart.drawings']) walk(name);
    assert.match(source('./market-chart.rsi-pane.tsx'), /market_screen_rsi_pane_open/);
    assert.doesNotMatch(source('./index.ts'), /market-chart\.prefer/);
  });

  it('does not import venue, wallet, route, API, or analytics concerns', () => {
    const chart = source('./market-chart.tsx');
    assert.doesNotMatch(chart, /features\/(?:perps|wallet|polymarket|meteora)/);
    assert.doesNotMatch(chart, /fetchPhoenix|fetchPacifica|useRouter|useWallet|analytics/i);
    assert.doesNotMatch(chart, /\b(?:1H|1D|1W|1M)\b/);
  });

  it('keeps Phoenix as a container around the shared renderer', () => {
    const phoenix = source('../perps/PhoenixPriceChart.tsx');
    assert.match(phoenix, /<MarketChart/);
    assert.doesNotMatch(phoenix, /<Svg|PanResponder|GestureDetector/);
    assert.match(phoenix, /fetchPhoenixCandles/);
  });

  it('keeps compact chart chrome independent of generic Paper control geometry', () => {
    // The candles/line switch lives in the shared toolbar; Phoenix uses it.
    const phoenix = source('../perps/PhoenixPriceChart.tsx');
    const toolbar = source('./market-chart-toolbar.tsx');
    assert.doesNotMatch(phoenix, /react-native-paper/);
    assert.doesNotMatch(toolbar, /react-native-paper/);
    assert.match(phoenix, /<MarketChartToolbar/);
    assert.match(toolbar, /IconChartCandle/);
    assert.match(toolbar, /IconChartLine/);
    assert.equal(marketChartTheme.metrics.toolbarHeight, 48);
    assert.equal(marketChartTheme.metrics.controlHeight, 32);
    assert.equal(marketChartTheme.metrics.priceAxisWidth, 48);
    assert.equal(marketChartTheme.metrics.liveEdgeGap, 24);
  });

  it('contains the approved gesture and keyboard grammar', () => {
    const chart = source('./market-chart.tsx');
    assert.match(chart, /LONG_PRESS_DURATION_MS = 330/);
    assert.match(chart, /activateAfterLongPress\(LONG_PRESS_DURATION_MS\)/);
    assert.match(chart, /Gesture\.Pinch\(\)/);
    assert.match(chart, /numberOfTaps\(2\)/);
    assert.match(chart, /key === 'ArrowLeft'/);
    assert.match(chart, /key === 'ArrowRight'/);
    assert.match(chart, /key === 'Escape'/);
    assert.match(chart, /key === 'End'/);
    assert.match(chart, /key === 'Enter'/);
  });

  it('registers web wheel zoom as non-passive before preventing scroll', () => {
    const chart = source('./market-chart.tsx');
    assert.match(chart, /addEventListener\('wheel', handleWheel, \{ passive: false \}\)/);
    assert.match(chart, /removeEventListener\('wheel', handleWheel\)/);
    assert.doesNotMatch(chart, /onWheel: handleWheel/);
  });

  it('gives both adjustable axes accessible zoom and reset actions', () => {
    const chart = source('./market-chart.tsx');
    assert.match(chart, /accessibilityLabel="Price scale"/);
    assert.match(chart, /onAccessibilityAction=\{handlePriceScaleAccessibilityAction\}/);
    assert.match(chart, /label: 'Reset price scale'/);
    assert.match(chart, /accessibilityLabel="Time scale"/);
    assert.match(chart, /onAccessibilityAction=\{handleTimeScaleAccessibilityAction\}/);
    assert.match(chart, /label: 'Reset time scale'/);
  });

  it('keeps the chart summary and axis controls as sibling accessibility elements', () => {
    const chart = source('./market-chart.tsx');
    const hostTag = /<View\s+ref=\{chartHostRef\}[\s\S]*?>/.exec(chart)?.[0] ?? '';
    assert.doesNotMatch(hostTag, /\baccessible\b/);
    assert.match(chart, /style=\{styles\.accessibilitySummary\}[\s\S]*?accessible/);

    const summaryIndex = chart.indexOf('style={styles.accessibilitySummary}');
    const priceAxisIndex = chart.indexOf('accessibilityLabel="Price scale"');
    const timeAxisIndex = chart.indexOf('accessibilityLabel="Time scale"');
    assert.ok(summaryIndex >= 0 && summaryIndex < priceAxisIndex);
    assert.ok(priceAxisIndex < timeAxisIndex);
  });

  it('removes nonessential chart and Story transitions under reduced motion', () => {
    const chart = source('./market-chart.tsx');
    const phoenix = source('../perps/PhoenixFeed.tsx');
    assert.match(chart, /useReducedMotion\(\)/);
    assert.match(chart, /entering=\{reduceMotion \? undefined : FadeIn\.duration\(160\)\}/);
    assert.match(chart, /transition=\{reduceMotion \? 0 : 120\}/);
    assert.match(phoenix, /useReducedMotion\(\)/);
    assert.match(phoenix, /entering=\{reduceMotion \? undefined : FadeIn\.duration\(160\)\}/);
    assert.match(phoenix, /exiting=\{reduceMotion \? undefined : FadeOut\.duration\(120\)\}/);
    assert.match(phoenix, /transition=\{reduceMotion \? 0 : 120\}/);
  });

  it('keeps loading, empty, error, and retry presentation generic', () => {
    const chart = source('./market-chart.tsx');
    assert.match(chart, /effectiveStatus\.kind !== 'ready'/);
    assert.match(chart, /status\.kind === 'loading'/);
    assert.match(chart, /status\.kind === 'error'/);
    assert.match(chart, /status\.kind === 'error' && onRetry/);
    assert.doesNotMatch(chart, /Phoenix returned|Candles unavailable/);
  });
});
