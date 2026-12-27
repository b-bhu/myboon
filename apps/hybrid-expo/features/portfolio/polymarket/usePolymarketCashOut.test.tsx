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
const basePosition = (proxyWallet: string): PortfolioPosition => ({
  proxyWallet,
  asset: 'token',
  conditionId: 'condition',
  size: 10,
  avgPrice: 0.5,
  currentValue: 5,
  cashPnl: 0,
  percentPnl: 0,
  curPrice: 0.5,
  title: 'Question?',
  slug: 'question',
  eventSlug: 'event',
  outcome: 'Yes',
  outcomeIndex: 0,
  icon: null,
  endDate: null,
  negativeRisk: false,
});
function load(redeem: (id: string) => Promise<{ ok: boolean; error?: string }>) {
  const code = ts.transpileModule(
    readFileSync(new URL('./usePolymarketCashOut.ts', import.meta.url), 'utf8'),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    },
  ).outputText;
  const exports: Record<string, unknown> = {};
  const modules: Record<string, unknown> = {
    react: React,
    'react-native': { Alert: { alert: () => {} } },
    '@/features/polymarket/polymarket.api': {
      cancelOrder: async () => ({ ok: true }),
      fetchOpenOrders: async () => [],
      placeBet: async () => ({ success: true }),
      redeemPosition: async (_client: unknown, args: { conditionId: string }) => redeem(args.conditionId),
    },
    '@/features/polymarket/redeemErrors': {
      formatRedeemError: () => 'Could not collect',
      logRedeemError: () => {},
    },
    '@/features/portfolio/polymarket/polymarket.format': {
      positionKey: (p: PortfolioPosition) => `${p.conditionId}:${p.outcomeIndex}:${p.asset}`,
    },
  };
  runInNewContext(
    code,
    { exports, React, require: (name: string) => modules[name] ?? {} },
    { filename: 'usePolymarketCashOut.fixture.js' },
  );
  return exports.usePolymarketCashOut as (props: Record<string, unknown>) => Record<string, unknown>;
}

test('collect blocks duplicate in-flight and already-collected requests, but scopes the guard by proxy wallet', async () => {
  const requests: string[] = [];
  let finish!: (value: { ok: boolean }) => void;
  const useCashOut = load((conditionId) => {
    requests.push(conditionId);
    if (requests.length === 1)
      return new Promise((resolve) => {
        finish = resolve;
      });
    return Promise.resolve({ ok: true });
  });
  let state!: Record<string, unknown>;
  const firstPosition = basePosition('proxy-a');
  const secondPosition = basePosition('proxy-b');
  let client = { account: { wallet: 'proxy-a' } };
  function Harness() {
    state = useCashOut({
      poly: { client, canSignLocally: true, enable: async () => {} },
      loadPortfolio: async () => {},
      actionsDisabled: false, positions: [], sellQuotes: {},
      redeemablePositions: [firstPosition, secondPosition],
      setOpenOrders: () => {},
      setActivityFreshness: () => {},
    });
    return null;
  }
  Harness.displayName = 'CashOutHarness';
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(React.createElement(Harness));
  });
  let first!: Promise<void>;
  await act(async () => {
    first = (state.collect as (p: PortfolioPosition) => Promise<void>)(firstPosition);
    await Promise.resolve();
  });
  await act(async () => {
    await (state.collect as (p: PortfolioPosition) => Promise<void>)(firstPosition);
  });
  assert.deepEqual(requests, ['condition']);
  await act(async () => {
    finish({ ok: true });
    await first;
  });
  await act(async () => {
    await (state.collect as (p: PortfolioPosition) => Promise<void>)(firstPosition);
  });
  assert.deepEqual(requests, ['condition'], 'successful settlement cannot be submitted again');

  client = { account: { wallet: 'proxy-b' } };
  await act(async () => {
    renderer.update(React.createElement(Harness));
  });
  await act(async () => {
    await (state.collect as (p: PortfolioPosition) => Promise<void>)(secondPosition);
  });
  assert.deepEqual(
    requests,
    ['condition', 'condition'],
    'same market under another proxy remains independently redeemable',
  );
});
