import assert from 'node:assert/strict';
import test from 'node:test';
import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as dragModule from './meteora.range-drag';
import { rangeHandleGeometry } from './meteora.position-form';
import { EMPTY_POSITION_DRAFT } from './meteora.form';
import { mergePositionDraftPatch, rangeBinDeltaPatch } from './meteora.position-form';
import { projectRangeDrag, rangeHitAreas, rangeDragDelta, rangeShiftPatch, type RangeDragStart } from './meteora.range-drag';

const draft = {
  ...EMPTY_POSITION_DRAFT, amountX: '0.02', amountY: '10',
  requestedMinPrice: '95', requestedMaxPrice: '105',
};

test('center drag shifts both bounds by the same bins and preserves token amounts', () => {
  const shifted = mergePositionDraftPatch(draft, rangeShiftPatch(draft, 100, 3));
  assert.ok(Math.abs(Number(shifted.requestedMinPrice) - 95 * 1.01 ** 3) < 1e-9);
  assert.ok(Math.abs(Number(shifted.requestedMaxPrice) - 105 * 1.01 ** 3) < 1e-9);
  assert.ok(Math.abs(Number(shifted.requestedMaxPrice) / Number(shifted.requestedMinPrice) - 105 / 95) < 1e-10);
  assert.deepEqual([shifted.amountX, shifted.amountY], [draft.amountX, draft.amountY]);
  const returned = mergePositionDraftPatch(shifted, rangeShiftPatch(shifted, 100, -3));
  assert.ok(Math.abs(Number(returned.requestedMinPrice) - 95) < 1e-9);
  assert.ok(Math.abs(Number(returned.requestedMaxPrice) - 105) < 1e-9);
});

test('queued center movements use the latest selected window', () => {
  const shifted = [1, 2, -1].reduce((current, delta) => (
    mergePositionDraftPatch(current, rangeShiftPatch(current, 100, delta))
  ), draft);
  assert.ok(Math.abs(Number(shifted.requestedMinPrice) - 95 * 1.01 ** 2) < 1e-9);
  assert.ok(Math.abs(Number(shifted.requestedMaxPrice) - 105 * 1.01 ** 2) < 1e-9);
});

test('rejected movements do not consume drag steps or invalidate the draft', () => {
  let applied = 0;
  let current = draft;
  const move = (bins: number) => {
    const delta = rangeDragDelta(bins * 300 * 0.94 / 68, 300, 68, applied);
    const next = mergePositionDraftPatch(current, rangeBinDeltaPatch(current, {
      currentPrice: '100', binStep: 100, edge: 'min', deltaBins: delta,
    }));
    if (next !== current) applied += delta;
    current = next;
  };
  move(5);
  const accepted = current;
  move(20); // This would cross the maximum price, so it is rejected.
  assert.equal(current, accepted);
  move(0);
  assert.ok(Math.abs(Number(current.requestedMinPrice) - 95) < 1e-9);
  assert.equal(current.requestedMaxPrice, '105');
  for (const delta of [0, NaN, Infinity, 0.5]) {
    assert.equal(mergePositionDraftPatch(draft, rangeShiftPatch(draft, 100, delta)), draft);
  }
  assert.deepEqual(rangeShiftPatch({ ...draft, requestedMinPrice: '110' }, 100, 1), {});
});

test('drag scale stays tied to the gesture start and accepted movement', () => {
  const width = 300;
  const first = rangeDragDelta(width * 0.94 / 68 * 5, width, 68, 0);
  assert.equal(first, 5);
  const second = rangeDragDelta(width * 0.94 / 68 * 8, width, 68, first);
  assert.equal(second, 3);
  assert.equal(rangeDragDelta(NaN, width, 68, 0), 0);
  assert.equal(rangeDragDelta(10, 0, 68, 0), 0);
});

const start: RangeDragStart = {
  target: 'min', minPercent: 3 + 94 * 0.3, maxPercent: 3 + 94 * 0.69,
  binSpan: 100, trackWidth: 1000, currentPercent: 50,
  limits: { minBinId: 40, maxBinId: 79, inverted: false },
};

test('both edges stop at 70 or two bins, reversing the gesture restores its start', () => {
  for (const target of ['min', 'max'] as const) {
    const input = { ...start, target };
    const sign = target === 'min' ? -1 : 1;
    assert.equal(projectRangeDrag(input, sign * 2000).delta, sign * 30);
    assert.equal(projectRangeDrag(input, -sign * 2000).delta, -sign * 38);
    assert.equal(projectRangeDrag(input, 0).delta, 0);
    const capped = projectRangeDrag({ ...input, limits: { minBinId: 10, maxBinId: 79, inverted: false } }, sign * 100);
    assert.equal(Math.abs(capped.delta), 0);
    assert.equal(capped.binCount, 70);
  }
});

test('drag preview respects protocol boundaries on both axes and pans the pool with its price marker', () => {
  const limits = { minBinId: 40, maxBinId: 79, inverted: false, protocolMinBinId: 35, protocolMaxBinId: 89 };
  for (const target of ['center', 'min', 'max'] as const) {
    const sign = target === 'min' ? -1 : 1;
    assert.equal(projectRangeDrag({ ...start, target, limits }, sign * 1000).delta, sign < 0 ? -5 : 10);
    assert.equal(projectRangeDrag({ ...start, target, limits: { ...limits, inverted: true } }, sign * 1000).delta, sign < 0 ? -10 : 5);
  }
  const centered = { ...start, target: 'center' as const };
  const before = projectRangeDrag(centered, 0);
  const after = projectRangeDrag(centered, 470);
  assert.equal(after.delta, 50);
  assert.equal(after.maxPercent, 97);
  assert.ok(Math.abs(after.maxPercent - after.minPercent - (start.maxPercent - start.minPercent)) < 1e-9);
  assert.ok(Math.abs(after.poolLeft - before.poolLeft - (after.currentPercent - before.currentPercent)) < 1e-9);
});

test('narrow ranges separate edge touch regions from each other and the center grip', () => {
  for (const distance of [3, 18, 52, 53, 64, 90, 250]) {
    const { centerWidth, edgeOffset } = rangeHitAreas(distance);
    assert.ok(distance + 2 * edgeOffset >= 44 + centerWidth);
    assert.equal(centerWidth > 0, distance > 52);
  }
});

for (const os of ['ios', 'web']) test(os + ' previews locally, commits once, and discards a cancelled gesture', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': {
      View: 'View', Text: 'Text', Platform: { OS: os }, StyleSheet: { create: (v: unknown) => v },
      PanResponder: { create: (handlers: unknown) => ({ panHandlers: handlers }) },
    },
    '@/theme/tokens': { tokens: { radius: {} } },
    '@/features/meteora/meteora.theme': { METEORA_COLORS: {}, METEORA_TINTS: {} },
    '@/features/meteora/meteora.position-form': { rangeHandleGeometry },
    '@/features/meteora/meteora.range-drag': dragModule,
  };
  const source = readFileSync(new URL('./components/MeteoraExecutionControls.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } });
  const loaded = {} as typeof import('./components/MeteoraExecutionControls');
  runInNewContext(outputText, { React, exports: loaded, require: (id: string) => mocks[id] });
  const commits: number[] = [];
  const transitions: boolean[] = [];
  let tree!: ReactTestRenderer;
  await act(() => {
    tree = create(React.createElement(loaded.RangeVisualization, {
      bins: [], minLabel: 'a', maxLabel: 'b', currentLabel: 'c', priceLabel: 'p',
      minPercent: start.minPercent, maxPercent: start.maxPercent, dragBinSpan: 100,
      dragLimits: start.limits, onDraggingChange: value => transitions.push(value),
      onAdjustMax: delta => { commits.push(delta); },
    }));
  });
  const props = (id: string) => tree.root.findAll(node => node.type === ('View' as never) && node.props.testID === id)[0].props;
  await act(() => props('meteora-allocation-track').onLayout({ nativeEvent: { layout: { width: 1000 } } }));
  const handle = () => props('meteora-max-handle');
  const pointer = (pageX: number) => ({ currentTarget: {}, nativeEvent: { pointerId: 1, pageX } });
  const begin = () => os === 'web' ? handle().onPointerDown(pointer(0)) : handle().onPanResponderGrant();
  const move = (dx: number) => os === 'web' ? handle().onPointerMove(pointer(dx)) : handle().onPanResponderMove({}, { dx });
  const release = () => os === 'web' ? handle().onPointerUp(pointer(500)) : handle().onPanResponderRelease({}, { dx: 500 });
  const before = handle().style.at(-1).left;
  await act(() => { begin(); for (let i = 1; i <= 100; i++) move(i); });
  assert.notEqual(handle().style.at(-1).left, before);
  assert.equal(commits.length, 0);
  await act(() => { release(); release(); });
  assert.deepEqual(commits, [30]);
  await act(() => { begin(); move(-100); });
  await act(() => os === 'web' ? handle().onPointerCancel(pointer(-100)) : handle().onPanResponderTerminate());
  assert.deepEqual(commits, [30]);
  assert.deepEqual(transitions, [true, false, true, false]);
  assert.equal(handle().style.at(-1).left, before);
  handle().onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } });
  assert.deepEqual(commits, [30, -1]);
  await act(() => tree.unmount());
});
