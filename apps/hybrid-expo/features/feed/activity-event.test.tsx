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
import * as presentation from './activity-presentation';
import { decodeIndicator } from './indicator-data';
import type { ActivityEventSheet } from './components/activity-event';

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

async function render(event: unknown, expectedMint?: string,
  props: Partial<React.ComponentProps<typeof ActivityEventSheet>> = {}, indicator?: unknown) {
  const paths: string[] = [];
  const mocks: Record<string, unknown> = {
    react: React, '../alerts': { readingAlert }, '../activity-presentation': presentation, '../indicator-data': { decodeIndicator },
    'react-native': { View: 'View', Pressable: 'Pressable', Text: 'Text', StyleSheet: { create: (s: unknown) => s } },
    '../feed-design': { FEED_TOKENS: { colors: { up: 'green' } }, monoFontFamily: () => 'mono' },
    '../feed-format': { formatFeedUsd }, '../feed-wallets': { timeAgoLong: () => '1h ago' },
    '../../token-detail/state': { validMint }, './activity-context': { ActivityContext: () => null },
    './ui/FeedSheet': { FeedSheet: 'Sheet' },
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
    '@/lib/api': { resolveApiBaseUrl: () => '', fetchWithTimeout: async (path: string) => {
      paths.push(path);
      if (path === '/market/indicators/sentiment') return { ok: !!indicator, json: async () => indicator };
      return { ok: true, json: async () => event };
    } },
  };
  mocks['../activity-timeline'] = component('./activity-timeline.ts', mocks);
  const Sheet = component('./components/activity-event.tsx', mocks).ActivityEventSheet as typeof ActivityEventSheet;
  const actions: string[] = [];
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(<Sheet id={sample.id} expectedMint={expectedMint} close={() => actions.push('close')} open={value => actions.push(value)} {...props} />);
  });
  const read = () => view.root.findAllByType('Text' as never).map(node => node.children.join('')).join('|');
  return { labels: read(), read, paths, actions, view, close: () => act(() => view.unmount()) };
}

test('Activity event links reject a valid event for a different mint', async () => {
  const { labels, close } = await render({ ...sample, mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' }, mint);
  assert.match(labels, /Event unavailable/);
  assert.doesNotMatch(labels, /DEXs lead/);
  await close();
});

test('Activity sector evidence scales bars, opens only mint-backed facts and keeps scope', async () => {
  const { labels, view, actions, close } = await render(sample);
  assert.match(labels, /DEXs\|\$2M\|Staking\|\$500K.*DEXs pools by 24h turnover.*Sampled pools only/);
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
  assert.match(labels, /Search interest.*#2\|Search rank\|\$20,000 in 24h turnover.*Pool snapshot/);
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

const pool = 'F5unn2bLmvsvYVCtgT9Qbnw2fDam1rZ1cTYHawkLN95P';
const quoteMint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const nextTime = '2026-12-11T15:50:00Z';
const latest: ActivityEvent = {
  ...sample, kind: 'discovery', signal: 'search', sectors: undefined, pool, mint, quoteMint,
  symbol: 'SOL', dex: 'pumpswap', window: 'Search snapshot', subject: 'PumpSwap · SOL/USDC',
  headline: 'SOL/USDC ranks #5 in pool searches', metric: { label: 'Search rank', value: 5, unit: 'rank' },
  observedAt: nextTime, facts: [{ label: 'Turnover · 24h', value: '$6.43K' }, { label: 'Liquidity', value: '$9.98K' }],
};

test('matching checks keep the selected reading, amounts and token link without loading unrelated data', async () => {
  const first = { ...latest, id: 'early', observedAt, facts: [
    { label: 'Turnover · 24h', value: '$25.62K' }, { label: 'Liquidity', value: '$10.32K' },
  ] };
  for (const selected of [first, latest]) {
    const opened: string[] = [];
    const detail = await render(selected, undefined, {
      id: selected.id, observations: [latest, first, { ...first, id: 'unrelated', pool: quoteMint }],
      tokens: [{ address: mint, name: 'Solana', symbol: 'SOL', priceUsd: null, priceChangePct: null,
        marketCapUsd: null, volumeUsd: 90, liquidityUsd: null }],
      onExploreToken: address => opened.push(address),
    });
    assert.match(detail.labels, /ranked #5 at both checks.*\$25.62K.*\$10.32K.*\$6.43K.*\$9.98K.*overlap/);
    const picked = detail.view.root.findAllByType('View' as never).filter(v => v.props.accessibilityState?.selected);
    assert.equal(picked.length, 1);
    assert.ok(picked[0].findAllByType('Text' as never).some(node => node.children.join('') === selected.facts[0].value));
    const links = detail.view.root.findAllByType('Pressable' as never);
    const tap = async (label: string) => {
      const row = links.find(link => link.findAllByType('Text' as never).some(t => t.children.join('') === label));
      assert.ok(row);
      await act(() => row.props.onPress());
    };
    await tap('Source and coverage');
    assert.ok(detail.read().includes(pool));
    await tap('Explore SOL token volume');
    assert.deepEqual(opened, [mint]);
    assert.deepEqual(detail.paths, ['/market/activity/events/' + selected.id]);
    await detail.close();
  }
});

test('switching sector time swaps the breakdown and links without a second event read', async () => {
  const earlier = { ...sample, id: 'early', sectors: [{ categoryId: 'dex', name: 'DEXs', volumeUsd: 0 }],
    facts: [{ label: 'Earlier pool', value: '$0' }] };
  const later = { ...sample, observedAt: nextTime, sectors: [{ categoryId: 'dex', name: 'DEXs', volumeUsd: 2000000 }] };
  const detail = await render(later, undefined, { observations: [earlier, later] });
  assert.doesNotMatch(detail.labels, /Earlier pool|Infinity/);
  const tabs = detail.view.root.findAllByType('Pressable' as never).filter(t => t.props.accessibilityState?.selected != null);
  assert.equal(tabs.length, 2);
  await act(() => tabs[0].props.onPress());
  assert.match(detail.read(), /Earlier pool/);
  assert.doesNotMatch(detail.read(), /Orca/);
  assert.equal(detail.view.root.findAllByType('Pressable' as never).filter(n => n.props.accessibilityHint).length, 0);
  assert.equal(detail.paths.length, 1);
  await detail.close();
});

test('opening activity shows a separately timed removal, rejects reversed snapshots and labels incomplete coverage', async () => {
  const facts = [{ label: 'Pool opened', value: observedAt }, { label: 'Snapshot', value: '2026-12-11T15:48:18Z' },
    { label: 'Liquidity', value: '$760.02K' }, { label: 'Turnover since open', value: '$25.31K' }];
  const event: ActivityEvent = { ...latest, signal: 'new-' + pool, headline: 'A new SOL/USDC pool opens',
    observedAt, facts, metric: { value: 760020, unit: 'usd', label: 'Liquidity' } };
  const props: React.ComponentProps<typeof ActivityEventSheet>['movements'] = {
    coverage: 'partial', asOf: nextTime, nextCursor: 'later', attribution: 'Source',
    items: [{ id: 'before', kind: 'remove', observedAt, volumeUsd: 999999 },
      { id: 'after', kind: 'remove', observedAt: nextTime, volumeUsd: 824291.86 }],
  };
  const detail = await render(event, undefined, { observations: [event], movements: props });
  assert.match(detail.labels, /\$25.31K traded in about 18 seconds.*\$760.02K in liquidity.*\$824,291.86 removed.*cannot tell.*incomplete/);
  assert.doesNotMatch(detail.labels, /999,999/);
  await detail.close();
  const changed = await render(event, undefined, { observations: [{ ...event, pool: mint }], movements: props });
  assert.doesNotMatch(changed.labels, /removed|incomplete/);
  await changed.close();
  const invalid = await render({ ...event, facts: [{ label: 'Pool opened', value: nextTime }, ...facts.slice(1)] });
  assert.doesNotMatch(invalid.labels, /\$25.31K|seconds|removed/);
  await invalid.close();
});

test('sentiment retains the event and displays only a date- and value-matched classification', async () => {
  const event = { ...sample, kind: 'macro', headline: 'Fear & Greed rises', summary: 'The index rose.',
    signal: 'sentiment_2026-12-11', sectors: undefined, metric: { label: 'Fear & Greed', value: 28, unit: 'score' } };
  const indicator = { provider: 'Test', attribution: 'Test', scope: 'Global', stale: false, asOf: observedAt, updatedAt: observedAt };
  const row = { classification: 'Extreme fear', scale: '0–100', observedAt, value: 28 };
  const valid = { ...indicator, items: [row] };
  for (const response of [undefined, valid, { ...valid, stale: true }, { ...indicator, items: [{ ...row, value: 29 }] },
    { ...indicator, items: [{ ...row, observedAt: '2026-12-12T00:00:00Z' }] }]) {
    const detail = await render(event, undefined, {}, response);
    assert.match(detail.labels, /28 \/ 100.*The index rose/);
    assert.equal(detail.labels.includes('Extreme fear'), response === valid);
    await detail.close();
  }
});
