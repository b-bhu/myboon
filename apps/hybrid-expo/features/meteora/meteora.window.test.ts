/**
 * Unit tests for the Pools window logic (#1091).
 *
 * Run: pnpm --filter hybrid-expo test:markets
 *
 * React-free, react-native-free — imports only meteora.window.ts and the
 * MeteoraPoolSortKey type from meteora.rows.ts. The #1109 width checks
 * source-scan the two popover component files as plain text (no import).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  meteoraWindowSort,
  METEORA_DEFAULT_WINDOW,
  METEORA_WINDOWS,
  METEORA_WINDOW_HELP,
  METEORA_WINDOW_POPOVER_WIDTH,
} from './meteora.window';

describe('METEORA_WINDOWS', () => {
  it('offers 1h, 2h, 4h and 24h in the mock popover order', () => {
    assert.deepEqual(METEORA_WINDOWS, ['1h', '2h', '4h', '24h']);
  });

  it('defaults to 24h (decided 8 Dec 2026), which is one of the offered windows', () => {
    assert.equal(METEORA_DEFAULT_WINDOW, '24h');
    assert.ok(METEORA_WINDOWS.includes(METEORA_DEFAULT_WINDOW));
  });
});

describe('METEORA_WINDOW_HELP', () => {
  it('is the popover copy, verbatim from the mock frame', () => {
    assert.equal(
      METEORA_WINDOW_HELP,
      'Fees, fee/TVL and volume use this window. TVL is always current.',
    );
  });
});

describe('METEORA_WINDOW_POPOVER_WIDTH', () => {
  // The Pools header draws the window popover (#1109), fitted to its content.
  // The pool detail no longer has a window dropdown (its price row left with
  // the chart toolbar rework, #1196), so only Pools is checked here.
  const POPOVER_SOURCES = [
    path.join(__dirname, 'components/MeteoraPoolsHeader.tsx'),
  ];

  it('is the content-fitted width chosen over the wider mock frame', () => {
    assert.equal(METEORA_WINDOW_POPOVER_WIDTH, 112);
  });

  it('sets styles.windowPopover on the Pools header; no hardcoded wider width or stale comment remains', () => {
    for (const file of POPOVER_SOURCES) {
      const source = readFileSync(file, 'utf8');
      assert.ok(
        source.includes('METEORA_WINDOW_POPOVER_WIDTH'),
        `${file} must use the shared METEORA_WINDOW_POPOVER_WIDTH`,
      );
      assert.ok(
        /windowPopover:\s*\{[^}]*width:\s*METEORA_WINDOW_POPOVER_WIDTH/.test(source),
        `${file} must set styles.windowPopover's width to METEORA_WINDOW_POPOVER_WIDTH`,
      );
      assert.ok(
        !source.includes('176'),
        `${file} must not keep the wider hardcoded width or its comments`,
      );
    }
  });
});

describe('MeteoraPoolList right-edge fade (#1112)', () => {
  // Send-back pin: the fade maths is maxOffset = TABLE_CONTENT_WIDTH −
  // viewportWidth, so applyFade's second argument must always be a viewport
  // width (the scroller's layoutMeasurement or the tableBody layout
  // width). Feeding it the contentSize width makes maxOffset 0, `x < -1`
  // always false and the fade dies on the first horizontal scroll.
  const LIST_SOURCE = readFileSync(
    path.join(__dirname, 'components/MeteoraPoolList.tsx'),
    'utf8',
  );

  it('handleHScroll feeds applyFade the scroller viewport, never the content width', () => {
    assert.ok(
      /handleHScroll[\s\S]*?applyFade\(\s*hXRef\.current,\s*event\.nativeEvent\.layoutMeasurement\.width\s*\)/.test(
        LIST_SOURCE,
      ),
      'handleHScroll must pass event.nativeEvent.layoutMeasurement.width to applyFade',
    );
    assert.ok(
      !/applyFade\([^)]*contentSize/.test(LIST_SOURCE),
      'no applyFade caller may pass a contentSize width — maxOffset would be 0',
    );
  });

  it('every other fade re-evaluation passes the tableBody viewport width', () => {
    // handleTableLayout (width change) and attachHScroll (fresh mount) both
    // use the layout-cached tableWidthRef, the tableBody's visible width.
    assert.ok(
      LIST_SOURCE.includes('applyFade(hXRef.current, tableWidthRef.current)'),
      'handleTableLayout must re-use the cached tableBody width',
    );
    assert.ok(
      LIST_SOURCE.includes('applyFade(0, tableWidthRef.current)'),
      'attachHScroll must start the fade from the cached tableBody width',
    );
  });
});

describe('meteoraWindowSort', () => {
  // The full table: every offered window × every column, against the keys
  // verified live on the pools endpoint (9 Dec 2026).
  const EXPECTED = {
    '1h': { fees: 'fee_1h:desc', feeTvl: 'fee_tvl_ratio_1h:desc', volume: 'volume_1h:desc', tvl: 'tvl:desc' },
    '2h': { fees: 'fee_2h:desc', feeTvl: 'fee_tvl_ratio_2h:desc', volume: 'volume_2h:desc', tvl: 'tvl:desc' },
    '4h': { fees: 'fee_4h:desc', feeTvl: 'fee_tvl_ratio_4h:desc', volume: 'volume_4h:desc', tvl: 'tvl:desc' },
    '24h': { fees: 'fee_24h:desc', feeTvl: 'fee_tvl_ratio_24h:desc', volume: 'volume_24h:desc', tvl: 'tvl:desc' },
  } as const;

  for (const window of METEORA_WINDOWS) {
    it(`maps every column for the ${window} window to its server sort`, () => {
      assert.equal(meteoraWindowSort(window, 'fees'), EXPECTED[window].fees);
      assert.equal(meteoraWindowSort(window, 'feeTvl'), EXPECTED[window].feeTvl);
      assert.equal(meteoraWindowSort(window, 'volume'), EXPECTED[window].volume);
      assert.equal(meteoraWindowSort(window, 'tvl'), EXPECTED[window].tvl);
    });
  }

  it('sorts the default window by 24h keys (the list never re-sorts on the phone)', () => {
    assert.equal(meteoraWindowSort(METEORA_DEFAULT_WINDOW, 'feeTvl'), 'fee_tvl_ratio_24h:desc');
  });

  it('keeps the TVL sort independent of the window (TVL is always current)', () => {
    const tvlSorts = METEORA_WINDOWS.map((window) => meteoraWindowSort(window, 'tvl'));
    assert.deepEqual(tvlSorts, ['tvl:desc', 'tvl:desc', 'tvl:desc', 'tvl:desc']);
  });

  it('keeps a different server key per window for the windowed columns', () => {
    const feeSorts = METEORA_WINDOWS.map((window) => meteoraWindowSort(window, 'fees'));
    assert.equal(new Set(feeSorts).size, METEORA_WINDOWS.length);
  });
});

describe('pool detail window dropdown (#1196)', () => {
  it('is gone: the pool detail has no window popover', () => {
    const source = readFileSync(path.join(__dirname, 'MeteoraPoolPhaseTwoScreen.tsx'), 'utf8');
    assert.ok(!source.includes('windowPopover'), 'the pool detail window dropdown is back');
  });
});
