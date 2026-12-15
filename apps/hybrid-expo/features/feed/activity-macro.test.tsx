import { creditFixture } from '../../components/market-credit.fixture';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as decoder from './indicator-data';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const code = ts.transpileModule(readFileSync(new URL('./components/activity-macro.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;
const date = '2026-12-11T20:00:00Z';
const report = { provider: 'Provider', scope: 'Crypto', attribution: 'Attribution', asOf: date, updatedAt: date, stale: false };
const day = (assetId: string, tradingDate: string, netFlow: number | null, revision = 1) =>
  ({ assetId, tradingDate, netFlow, revision, status: netFlow === null ? 'missing' : 'final', currency: 'USD' });

async function render() {
  const requests: { path: string; signal: AbortSignal; reply: (status: number, data: unknown) => void }[] = [];
  const mocks: Record<string, unknown> = {
    react: React, '../indicator-data': decoder, './ui/FeedSheet': { FeedSheet: 'Sheet' },
    '../feed-tokens': { FEED_TOKENS: { colors: { down: 'red', up: 'green', accent: 'gold' } } },
    'react-native': { Pressable: 'Button', View: 'View', Text: 'Text', StyleSheet: { create: (v: unknown) => v } },
    'react-native-svg': { __esModule: true, default: 'Svg', G: 'G', Circle: 'Circle', Rect: 'Rect', Path: 'Path' },
    '@/lib/api': {
      resolveApiBaseUrl: () => '',
      fetchWithTimeout: (path: string, { signal }: RequestInit) => new Promise(resolve => requests.push({
        path, signal: signal!, reply: (status, data) => resolve({ status, ok: status === 200, json: async () => data }),
      })),
    },
  };
  const exports = {} as typeof import('./components/activity-macro');
  runInNewContext(code, { exports, React, AbortController, require: (id: string) => id === '@/components/MarketCredit' ? creditFixture() : mocks[id] });
  const view = (active: boolean) => React.createElement(exports.ActivityMacro, { active });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(view(true)); });
  const nodes = (type: string) => tree.root.findAllByType(type as never);
  const press = async (label: string) => {
    const node = nodes('Button').find(n => n.props.accessibilityLabel?.startsWith(label) || n.props.children.props?.children === label);
    assert(node, label);
    await act(async () => node.props.onPress());
  };
  return { requests, nodes, press, text: () => nodes('Text').flatMap(n => n.children.filter(v => typeof v === 'string')).join(''),
    blur: () => act(async () => tree.update(view(false))), close: () => act(async () => tree.unmount()) };
}

test('gauge uses the observed score and supplied classification, retry remains isolated', async () => {
  const ui = await render();
  assert.equal(ui.nodes('Button').length, 0);
  await act(async () => {
    ui.requests[0].reply(200, { ...report, items: [{ value: 25, classification: 'Fear', observedAt: date, scale: '0–100', priorChange: -2 }] });
    ui.requests[1].reply(503, { retryable: true });
  });
  assert.equal(ui.nodes('G')[0].props.transform, 'rotate(-45 32 33)');
  await ui.press('Fear & Greed');
  assert.match(ui.text(), /25 · Fear/);
  assert.match(ui.text(), /Down 2 points/);
  assert.match(ui.text(), /Previous reading27/);
  await ui.press('Close');
  await ui.press('Retry');
  assert.equal(ui.requests.length, 3);
  assert.equal(ui.requests[2].path, '/market/indicators/us-etf-flows');
  assert.equal(ui.nodes('G').length, 1);
  await ui.blur();
  assert(ui.requests.every(r => r.signal.aborted));
  await ui.close();
});

test('ETF bars plot corrected reports in date order for one asset and preserve dated missing states', async () => {
  const ui = await render();
  await act(async () => {
    ui.requests[0].reply(503, { retryable: false });
    ui.requests[1].reply(200, { ...report, items: [
      day('ethereum', '2026-12-11', 999), day('bitcoin', '2026-12-11', -100),
      day('bitcoin', '2026-12-11', 200, 2), day('bitcoin', '2026-12-10', null), day('bitcoin', '2026-12-09', -100),
    ] });
  });
  assert.deepEqual(ui.nodes('Rect').map(n => [n.props.fill, n.props.height]), [['red', 9.5], ['green', 19]]);
  assert.match(ui.text(), /US BTC ETFs\+\$200/);
  await ui.press('US BTC ETFs');
  assert.match(ui.text(), /bitcoin · 2026-12-10 USReport missing/);
  assert.match(ui.text(), /Revision 2/);
  assert.equal(ui.requests.length, 2);
  await ui.close();
});

test('single non-bitcoin flow never shows a Bitcoin caption or artificial history', async () => {
  const ui = await render();
  await act(async () => ui.requests[1].reply(200, { ...report, items: [day('ethereum', '2026-12-11', 0)] }));
  await ui.press('US ethereum ETFs');
  assert.doesNotMatch(ui.text(), /Bitcoin|BTC/);
  assert.equal(ui.nodes('Rect').length, 0);
  assert.match(ui.text(), /\$0/);
  await ui.close();
});
