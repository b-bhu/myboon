import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import type { PortfolioPosition } from '@/features/polymarket/polymarket.api';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = (name: string) => {
  const Host = (props: Record<string, unknown>) =>
    React.createElement(name, props, props.children as React.ReactNode);
  Host.displayName = `Stub${name}`;
  return Host;
};
const position = (overrides: Partial<PortfolioPosition> = {}) =>
  ({
    proxyWallet: 'proxy-a',
    asset: 'yes-token',
    conditionId: 'condition',
    size: 10,
    avgPrice: 0.4,
    currentValue: 6.8,
    cashPnl: 2.8,
    percentPnl: 70,
    curPrice: 0.68,
    title: 'Will X happen?',
    slug: 'will-x-happen',
    eventSlug: 'x',
    outcome: 'Yes',
    outcomeIndex: 0,
    icon: null,
    endDate: null,
    negativeRisk: false,
    ...overrides,
  }) as PortfolioPosition;
function load() {
  const code = ts.transpileModule(readFileSync(new URL('./OutcomeCards.tsx', import.meta.url), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: Record<string, unknown> = {};
  const calls: PortfolioPosition[] = [];
  const quotes = new Map<string, unknown>();
  const positionKey = (p: PortfolioPosition) => `${p.conditionId}:${p.outcomeIndex}:${p.asset}`;
  const Card = ({ press, children }: { press: () => void; children: React.ReactNode }) =>
    React.createElement('Pressable', { testID: 'position-card', onPress: press }, children);
  Card.displayName = 'StubCard';
  const Link = ({ press, disabled, children }: { press: () => void; disabled?: boolean; children: string }) =>
    React.createElement(
      'Pressable',
      { testID: `link:${children}`, disabled, onPress: press },
      React.createElement('Text', null, children),
    );
  Link.displayName = 'StubLink';
  const Tray = ({ title, children }: { title: string; children: React.ReactNode }) =>
    React.createElement('Modal', { testID: 'position-tray', title }, children);
  Tray.displayName = 'StubTray';
  const modules: Record<string, unknown> = {
    react: React,
    'react-native': { View: host('View'), Text: host('Text') },
    '@/components/ui/RangeIndicator': {
      __esModule: true,
      default: (props: Record<string, unknown>) => React.createElement('RangeIndicator', props),
    },
    '@/features/portfolio/polymarket/polymarket.format': { positionKey },
    '@/features/polymarket/positionSellQuoteMap': {
      getPositionSellQuote: (_q: unknown, p: PortfolioPosition | null) =>
        p ? (quotes.get(positionKey(p)) ?? null) : null,
    },
    '@/features/swap/swap.theme': { swapTheme: { error: '#f00', positive: '#0f0' } },
    './HoldingCards': {
      Card,
      Link,
      Tray,
      h: { grid: {}, label: {}, note: {}, row: {} },
      usd: (n: number | null | undefined) => (n == null ? '—' : `$${n.toFixed(2)}`),
    },
    './holding-bars': {
      probability: (n: number | null) =>
        n != null && Number.isFinite(n) && n >= 0 && n <= 1 ? n * 100 : null,
    },
  };
  runInNewContext(
    code,
    { exports, React, require: (name: string) => modules[name] ?? {} },
    { filename: 'OutcomeCards.fixture.js' },
  );
  return {
    OutcomeCards: exports.OutcomeCards as React.ComponentType<Record<string, unknown>>,
    calls,
    quotes,
    positionKey,
  };
}
const allText = (renderer: ReturnType<typeof create>) =>
  renderer.root
    .findAllByType('Text' as never)
    .map((n) =>
      React.Children.toArray(n.props.children)
        .map((child) => (typeof child === 'string' || typeof child === 'number' ? String(child) : ''))
        .join(''),
    )
    .join('|');

test('YES and NO use their own prices and entry ticks, marked value stays separate from a lower bid', async () => {
  const { OutcomeCards, calls, quotes, positionKey } = load();
  const yes = position();
  const no = position({
    asset: 'no-token',
    outcomeIndex: 1,
    outcome: 'No',
    curPrice: 0.76,
    avgPrice: 0.55,
    currentValue: 8,
    size: 20,
  });
  const unknown = position({
    asset: 'unknown-token',
    outcomeIndex: 2,
    outcome: 'Unknown',
    curPrice: Number.NaN,
    avgPrice: Number.NaN,
    currentValue: Number.NaN,
  });
  const ready = position({ asset: 'winner', outcomeIndex: 2, outcome: 'Won', currentValue: 7 });
  const losing = position({ asset: 'loser', outcomeIndex: 3, outcome: 'Lost', currentValue: 0 });
  quotes.set(positionKey(yes), {
    executable: true,
    bestBid: 0.55,
    estimatedProceeds: 5.5,
    loading: false,
    error: null,
  });
  quotes.set(positionKey(no), {
    executable: false,
    bestBid: null,
    estimatedProceeds: null,
    loading: false,
    error: null,
  });
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(OutcomeCards, {
        positions: [yes, no, unknown],
        redeemablePositions: [ready, losing],
        cash: 12,
        ready: 7,
        sellQuotes: quotes,
        onCollect: async () => {},
        onCashOut: (p: PortfolioPosition) => calls.push(p),
        redeemingId: null,
        redeemError: null,
        actionsDisabled: false,
        polyClient: {},
        move: () => {},
        warning: null,
        retry: () => {},
      }),
    );
  });
  const ranges = renderer.root.findAllByType('RangeIndicator' as never);
  assert.deepEqual(
    ranges.map((r) => [
      r.props.mark === null ? null : Math.round(Number(r.props.mark) * 100) / 100,
      r.props.entryMark === null ? null : Math.round(Number(r.props.entryMark) * 100) / 100,
    ]),
    [
      [68, 40],
      [76, 55],
      [null, null],
    ],
  );
  assert.match(allText(renderer), /Unknown — · Entry —/);
  assert.match(allText(renderer), /\$6\.80/);
  assert.match(allText(renderer), /\$12\.00 pUSD/);
  assert.match(allText(renderer), /Ready to collect · \$7\.00/);
  assert.doesNotMatch(allText(renderer), /Lost/);
  await act(async () => {
    renderer.root.findAllByProps({ testID: 'position-card' })[0].props.onPress();
  });
  assert.match(allText(renderer), /10 Yes shares · Mark \$6\.80/);
  assert.match(allText(renderer), /If this outcome settles at \$1 per share · \$10\.00/);
  assert.match(allText(renderer), /Estimated cash out · \$5\.50/);
  await act(async () => {
    renderer.root.findByProps({ testID: 'link:Cash out' }).props.onPress();
  });
  assert.deepEqual(calls, [yes]);
  await act(async () => {
    renderer.root.findAllByProps({ testID: 'position-card' })[1].props.onPress();
  });
  assert.equal(renderer.root.findByProps({ testID: 'link:Cash out' }).props.disabled, true);
});

test('stale positions keep retry visible and lock cash out', async () => {
  const { OutcomeCards, positionKey } = load();
  const yes = position();
  const quotes = {
    [positionKey(yes)]: { executable: true, bestBid: 0.5, estimatedProceeds: 5, loading: false, error: null },
  };
  let retries = 0;
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(OutcomeCards, {
        positions: [yes],
        redeemablePositions: [],
        cash: 12,
        ready: 0,
        sellQuotes: quotes,
        onCollect: async () => {},
        onCashOut: () => {},
        redeemingId: null,
        redeemError: null,
        actionsDisabled: true,
        polyClient: {},
        move: () => {},
        warning: 'Positions may be stale',
        retry: () => retries++,
      }),
    );
  });
  await act(async () => {
    renderer.root.findByProps({ testID: 'link:Positions may be stale · Retry' }).props.onPress();
  });
  assert.equal(retries, 1);
  await act(async () => {
    renderer.root.findAllByProps({ testID: 'position-card' })[0].props.onPress();
  });
  assert.equal(renderer.root.findByProps({ testID: 'link:Cash out' }).props.disabled, true);
});
