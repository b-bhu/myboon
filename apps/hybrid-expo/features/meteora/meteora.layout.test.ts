/**
 * Meteora pool detail layout gutters (#1110).
 *
 * Locks the contract that every block on pool detail sits
 * METEORA_SCREEN_MARGIN (16) in from the screen edge — the numbers and farm
 * line, the "Price Chart" title, the on-screen notices, the blocks below the
 * chart and the loading state — and that only the price chart's canvas runs
 * edge to edge, through the block's negative margin balanced exactly against
 * the constant. The last describe scans the meteora modules (the
 * connect.flow.test.ts source-scan style, tests and this file excluded) so
 * the geometry survives later moves of the shared screen file (#1109/#1111).
 *
 * Run: pnpm --filter hybrid-expo test:markets
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { METEORA_SCREEN_MARGIN } from './meteora.layout';

const SCREEN_FILE = 'MeteoraPoolPhaseTwoScreen.tsx';
const NUMBERS_FILE = 'components/MeteoraPoolNumbers.tsx';
const CHART_FILE = 'components/meteora-price-chart.tsx';

interface Source {
  file: string;
  text: string;
}

function readSource(relative: string): Source {
  const dir = dirname(fileURLToPath(import.meta.url));
  const text = readFileSync(join(dir, relative), 'utf8');
  return { file: relative, text: relative === SCREEN_FILE
    ? text + '\n' + readFileSync(join(dir, 'meteora.pool-screen.styles.ts'), 'utf8') : text };
}

/** Every meteora module beside this test and the other tests (the scan style). */
function scanMeteoraSources(): Source[] {
  const dir = dirname(fileURLToPath(import.meta.url));
  const sources: Source[] = [];
  for (const entry of readdirSync(dir)) {
    if (!entry.includes('.test.') && (entry.endsWith('.ts') || entry.endsWith('.tsx'))) {
      sources.push({ file: entry, text: readFileSync(join(dir, entry), 'utf8') });
    }
  }
  return sources;
}

/** The style block named `name` (…) in a StyleSheet.create source. */
function styleBlock(source: Source, name: string): string {
  const start = source.text.indexOf(`${name}: {`);
  assert.ok(start >= 0, `${source.file}: the ${name} style is missing`);
  const end = source.text.indexOf('},', start);
  return source.text.slice(start, end < 0 ? source.text.length : end);
}

describe('meteora layout gutters (#1110)', () => {
  it('the screen gutter is 16 dp', () => {
    assert.equal(METEORA_SCREEN_MARGIN, 16);
  });

  it('the pool screen balances the full-bleed chart block against the gutter', () => {
    const screen = readSource(SCREEN_FILE);
    const block = styleBlock(screen, 'fullWidthChart');
    assert.match(
      block,
      /marginHorizontal: -METEORA_SCREEN_MARGIN/,
      'the chart block must pull out through the constant',
    );
    assert.match(
      block,
      /paddingHorizontal: METEORA_SCREEN_MARGIN/,
      'the pull must be balanced so the canvas alone stays full-bleed',
    );
    assert.equal(
      screen.text.includes('marginHorizontal: -16'),
      false,
      `${screen.file}: the hardcoded full-bleed pull is back`,
    );
  });

  it('the numbers block insets itself with the constant, with no double padding', () => {
    const numbers = readSource(NUMBERS_FILE);
    assert.match(
      numbers.text,
      /import \{ METEORA_SCREEN_MARGIN \} from '@\/features\/meteora\/meteora\.layout'/,
    );
    assert.match(
      styleBlock(numbers, 'block'),
      /paddingHorizontal: METEORA_SCREEN_MARGIN/,
      `${numbers.file}: the block must carry the screen's gutter itself`,
    );
    assert.equal(
      numbers.text.includes('paddingHorizontal: 12'),
      false,
      `${numbers.file}: the old smaller inset is back`,
    );
  });

  it('the numbers block sits inside the full-bleed wrapper it offsets', () => {
    const screen = readSource(SCREEN_FILE);
    const chartBodyStart = screen.text.indexOf('const chartBody =');
    assert.ok(chartBodyStart >= 0, `${screen.file}: the chart body is missing`);
    const vmStart = screen.text.indexOf('const vm:', chartBodyStart);
    const chartBody = screen.text.slice(chartBodyStart, vmStart < 0 ? screen.text.length : vmStart);
    assert.ok(
      chartBody.includes('styles.fullWidthChart') && chartBody.includes('<MeteoraPoolNumbers'),
      `${screen.file}: the numbers block must stay inside the balanced chart block`,
    );
  });

  it('loading, the on-screen notices and the positions block use the same gutter', () => {
    const screen = readSource(SCREEN_FILE);
    assert.match(
      styleBlock(screen, 'chartSkeleton'),
      /paddingHorizontal: METEORA_SCREEN_MARGIN/,
      'the loading skeleton must stay inside the gutter',
    );
    assert.match(
      styleBlock(screen, 'screenSideMargin'),
      /marginHorizontal: METEORA_SCREEN_MARGIN/,
      'the outside-the-chart-block margin must come from the constant',
    );
    assert.match(
      screen.text,
      /<\/PoolCharts>\s*<View style=\{styles\.screenSideMargin\}>[\s\S]*?<MeteoraPoolPositions\b[\s\S]*?<PoolComposition\b/,
      `${screen.file}: the block below the chart must sit inside the gutter`,
    );
    assert.match(
      screen.text,
      /noticeCard: \{[\s\S]*?marginHorizontal: METEORA_SCREEN_MARGIN/,
      `${screen.file}: the error card must sit inside the gutter`,
    );
  });

  it('does not mount either paused pool activity feed', () => {
    assert.doesNotMatch(readSource(SCREEN_FILE).text, /<PoolActivity\b|<ActivityPanel\b|activityPath\(/);
  });

  it('the chart is the shared panel, whose toolbar carries the price and the interval', () => {
    // The pool chart is full-bleed: the toolbar and the chart sit on the
    // chart's own canvas and inset themselves (chart theme), not with the
    // screen gutter. The old readout line and the collapsible row are gone.
    const chart = readSource(CHART_FILE);
    assert.match(chart.text, /<MarketChartPanel/);
    assert.match(chart.text, /quotePrice\(displayPoolPrice, quoteLabel\)/);
    assert.match(chart.text, /price=\{\([\s\S]*?\{quote\}[\s\S]*?\{changeLabel\}/);
    assert.equal(chart.text.includes('Pool price'), false, `${chart.file}: the readout line is back`);
    assert.equal(chart.text.includes('Price Chart'), false, `${chart.file}: the collapsible row is back`);
  });
  it('no meteora module keeps a hardcoded negative gutter', () => {
    for (const { file, text } of scanMeteoraSources()) {
      assert.equal(
        text.includes('marginHorizontal: -16'),
        false,
        `${file}: the full-bleed pull must balance against METEORA_SCREEN_MARGIN`,
      );
    }
  });
});
