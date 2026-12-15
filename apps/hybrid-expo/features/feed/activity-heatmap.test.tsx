import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as layout from './token-heatmap-layout';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mocks: Record<string, unknown> = {
  react: React,
  'react-native': { View: 'View', Text: 'Text', Pressable: 'Button', useWindowDimensions: () => ({ fontScale: 1 }),
    StyleSheet: { create: (s: unknown) => s } },
  '../feed-tokens': { FEED_TOKENS: { colors: {} } },
  '../feed-format': { formatFeedUsd: (value: number) => '$' + value },
  '../token-heatmap-layout': layout,
};
function load(file: string) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL('./components/' + file + '.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  runInNewContext(code, { exports, React, require: (id: string) => mocks[id] });
  return exports;
}

test('Activity sizes only eight leaders while preserving ticker disambiguation and every list destination', async () => {
  const map = load('token-treemap') as typeof import('./components/token-treemap');
  mocks['./token-treemap'] = map;
  const { ActivityHeatmap } = load('activity-heatmap') as typeof import('./components/activity-heatmap');
  const tokens = Array.from({ length: 20 }, (_, i) => ({
    address: ('a' + i).repeat(16), name: 'Token ' + i, symbol: i === 0 || i === 19 ? 'SAME' : 'T' + i,
    volumeUsd: 30 + i, priceChangePct: 2, liquidityUsd: null, marketCapUsd: null, priceUsd: null,
  }));
  const opened: string[] = [];
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(ActivityHeatmap, {
    tokens, interval: '24h', stale: false, open: id => opened.push(id),
  })); });
  const measure = () => act(async () => tree.root.findByProps({ accessibilityLabel: '24h trading-volume treemap' })
    .props.onLayout({ nativeEvent: { layout: { width: 360 } } }));
  await measure();
  const leaders = tree.root.findByType(map.TokenTreemap).props.tokens;
  assert.deepEqual(leaders.map((t: { volumeUsd: number }) => t.volumeUsd), [49, 48, 47, 46, 45, 44, 43, 42]);
  const buttons = () => tree.root.findAllByType('Button' as never);
  const tiles = buttons().filter(b => b.props.accessibilityLabel);
  assert.equal(tiles.length, 8);
  assert(tiles[0].props.accessibilityLabel.includes(tokens[19].address));
  for (const [index, button] of tiles.entries()) {
    const style = button.props.style({ pressed: false })[0].at(-1);
    assert(Math.abs(style.width * style.height / (360 * 208) - (49 - index) / 364) < 1e-8);
    assert(button.findAllByType('Text' as never).length >= 2);
  }
  await act(async () => buttons().at(-1)!.props.onPress());
  assert.equal(buttons().length, 21);
  await act(async () => buttons().at(-1)!.props.onPress());
  assert.deepEqual(opened, [tokens[0].address]);
  await act(async () => tree.update(React.createElement(map.TokenTreemap, {
    tokens, height: 600, interval: '24h', onPressToken: () => {},
  })));
  await measure();
  assert.equal(buttons().length, 20);
  await act(async () => tree.unmount());
});
