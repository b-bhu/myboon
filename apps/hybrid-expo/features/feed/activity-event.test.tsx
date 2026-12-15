import { readingAlert } from './alerts';
import { creditFixture } from '../../components/market-credit.fixture';
import assert from 'node:assert/strict';
import test from 'node:test';
import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { ActivityEvent } from '@myboon/shared/activity-engine';
import { validMint } from '../token-detail/state';
import { formatFeedUsd } from './feed-format';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const observedAt = '2026-12-11T15:48:00Z';
const mint = 'So11111111111111111111111111111111111111112';
const sample: ActivityEvent = {
  id: 'sector-1', kind: 'sectors', signal: 'dex', observedAt, headline: 'DEXs lead', subject: 'Solana',
  window: '24h', metric: { value: 2000000, unit: 'usd', label: 'DEX turnover' },
  sectors: [{ name: 'DEXs', volumeUsd: 2000000 }, { name: 'Staking', volumeUsd: 500000 }],
  facts: [{ label: 'Orca · SOL', mint, value: '$2M' }, { label: 'No token', mint: 'bad', value: '$0' }],
  attribution: 'Source', coverage: 'Sampled pools only', summary: 'DEX breakdown',
};

function component(path: string, mocks: Record<string, unknown>) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } });
  const exports: Record<string, unknown> = {};
  runInNewContext(outputText, { React, AbortController, exports, require: (id: string) => id === '@/components/MarketCredit' ? creditFixture() : mocks[id] });
  return exports;
}

async function render(event: unknown, expectedMint?: string) {
  const mocks: Record<string, unknown> = {
    react: React, '../alerts': { readingAlert },
    'react-native': { View: 'View', Pressable: 'Pressable', Text: 'Text', StyleSheet: { create: (s: unknown) => s } },
    '../feed-design': { FEED_TOKENS: { colors: { up: 'green' } }, monoFontFamily: () => 'mono' },
    '../feed-format': { formatFeedUsd }, '../feed-wallets': { timeAgoLong: () => '1h ago' },
    '../../token-detail/state': { validMint }, './activity-context': { ActivityContext: () => null },
    './ui/FeedSheet': { FeedSheet: 'Sheet' },
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
    '@/lib/api': { resolveApiBaseUrl: () => '', fetchWithTimeout: async () => ({ ok: true, json: async () => event }) },
  };
  mocks['../activity-timeline'] = component('./activity-timeline.ts', mocks);
  const Sheet = component('./components/activity-event.tsx', mocks).ActivityEventSheet as
    React.ComponentType<{ id: string; expectedMint?: string; close: () => void; open: (mint: string) => void }>;
  const actions: string[] = [];
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(<Sheet id={sample.id} expectedMint={expectedMint} close={() => actions.push('close')} open={value => actions.push(value)} />);
  });
  const labels = view.root.findAllByType('Text' as never).map(node => node.children.join('')).join('|');
  return { labels, actions, view, close: () => act(() => view.unmount()) };
}

test('Activity event links reject a valid event for a different mint', async () => {
  const { labels, close } = await render({ ...sample, mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' }, mint);
  assert.match(labels, /Event unavailable/);
  assert.doesNotMatch(labels, /DEXs lead/);
  await close();
});

test('Activity sector evidence scales bars, opens only mint-backed facts and keeps scope', async () => {
  const { labels, view, actions, close } = await render(sample);
  assert.match(labels, /DEXs\|\$2M\|Staking\|\$500K.*DEXs pools · 24h turnover.*Sampled pools only/);
  const widths = view.root.findAllByType('View' as never).map(n => n.props.style?.[1]?.width).filter(Boolean);
  assert.deepEqual(widths, ['100%', '25%']);
  const links = view.root.findAllByType('Pressable' as never).filter(n => n.props.accessibilityHint);
  assert.equal(links.length, 1);
  await act(() => { links[0].props.onPress(); });
  assert.deepEqual(actions, [mint]);
  await close();
});

test('Activity distinguishes rank from USD turnover and localizes observation timestamps', async () => {
  const { labels, close } = await render({ ...sample, kind: 'discovery', sectors: undefined, mint: 'bad',
    metric: { value: 2, label: 'Search rank', unit: 'rank' },
    facts: [{ label: 'Turnover · 24h', value: '$20,000' }, { label: 'Pool opened', value: observedAt }] });
  assert.match(labels, /Search interest.*#2\|Search rank\|\$20,000 turnover · 24h.*Pool snapshot/);
  assert.doesNotMatch(labels, /Token details|2026-12-11/);
  await close();
});

test('Activity preserves net sales and deposit signs and rejects invalid sector rows and unknown kinds', async () => {
  for (const [kind, value, pattern] of [
    ['wallets', -32000, /−\$32K.*Net trades by wallet/],
    ['liquidity', 32000, /\+\$32K.*Liquidity events/],
  ] as const) {
    const { labels, close } = await render({ ...sample, kind, sectors: undefined,
      metric: { value, signed: true, unit: 'usd', label: 'Net' } });
    assert.match(labels, pattern);
    await close();
  }
  for (const event of [{ ...sample, sectors: [null] }, { ...sample, kind: 'unknown', sectors: undefined }]) {
    const { labels, close } = await render(event);
    assert.match(labels, /Event unavailable/);
    await close();
  }
});
