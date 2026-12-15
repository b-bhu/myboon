import { creditFixture } from '../../components/market-credit.fixture';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { WalletActivityResult } from './wallet-activity.types';

const source = readFileSync(new URL('./components/activity-wallet.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
} });
const mocks: Record<string, unknown> = {
  react: React,
  'react-native': { View: 'View', Pressable: 'Pressable', Text: 'Text', StyleSheet: { create: (s: unknown) => s } },
  '../feed.constants': { FEED_COLORS: {} },
};
const components: Record<string, unknown> = {};
runInNewContext(outputText, { React, exports: components, require: (id: string) => id === '@/components/MarketCredit' ? creditFixture() : mocks[id] });
const WalletRows = components.WalletRows as React.ComponentType<{ data: WalletActivityResult }>;
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const token = { address: 'A'.repeat(32), symbol: 'TEST', name: 'Test' };
const wallet = 'B'.repeat(32);
const signature = 'C'.repeat(88);
const reason = { wallet, seed: token.address, role: 'holder' as const };
const events = [1, 2, 3, 4].map(day => ({
  id: String(day), observedAt: '2026-10-0' + day + 'T12:00:00Z', signature,
}));
const sample: WalletActivityResult = {
  chain: 'solana', source: 'coingecko', status: 'ready', partial: false, stale: false,
  fetchedAt: '2026-10-05T12:00:00Z', nextRefreshAt: null, attribution: 'Data by CoinGecko',
  coverage: { tokens: [token], walletCount: 1, limited: true, lookbackDays: 30 },
  provenance: [reason, reason, { ...reason, role: 'trader' }],
  streams: { trades: 'ready', transfers: 'ready' },
  activities: events.map(event => ({
    ...event, walletAddress: wallet, walletLabels: [], classificationToken: token,
    action: event.id === '4' ? 'buy' : 'sell', tokenAddress: token.address, tokenSymbol: token.symbol,
    amount: event.id === '4' ? 1e-9 : Number(event.id) * 1000000, priceUsd: null, valueUsd: 50,
  })),
  transfers: events.map(event => ({
    ...event, wallet, mint: event.id === '4' ? 'D'.repeat(32) : token.address,
    direction: event.id === '4' ? 'in' : 'out', amount: event.id === '4' ? null : Number(event.id),
  })),
};

async function render(data: WalletActivityResult) {
  let renderer!: ReactTestRenderer;
  await act(() => { renderer = create(<WalletRows data={data} />); });
  return {
    text: () => renderer.root.findAllByType('Text' as never).map(t => t.children.join('')).join('|'),
    press: async (label: string, expanded = false) => {
      const button = renderer.root.findAllByType('Pressable' as never)
        .find(b => b.findByType('Text' as never).children.join('') === label);
      assert.ok(button, label);
      assert.equal(button.props.accessibilityRole, 'button');
      assert.equal(button.props.accessibilityState.expanded, expanded);
      await act(() => button.props.onPress());
    },
    close: () => act(() => renderer.unmount()),
  };
}

test('wallet preview sorts without mutating, labels units, and expands streams independently', async () => {
  const view = await render(sample);
  const initial = view.text();
  assert.match(initial, /^1 sampled wallet · 30 days\|4 trades · 4 transfers/);
  assert.match(initial, /Buy\|1.00e-9 TEST.*Sell\|3M TEST/);
  assert.match(initial, /Received\|Amount unknown DDDD…DDDD.*Sent\|3 TEST/);
  assert.doesNotMatch(initial, /1M TEST|Sent\|1 TEST|\$|holder/);
  assert.match(initial, /Powered by CoinGecko API/);
  await view.press('Show all 4 trades');
  assert.match(view.text(), /1M TEST/);
  assert.doesNotMatch(view.text(), /Sent\|1 TEST/);
  await view.press('Show all 4 transfers');
  assert.match(view.text(), /Sent\|1 TEST/);
  await view.press('Show fewer transfers', true);
  await view.press('Show fewer trades', true);
  assert.equal(view.text(), initial);
  await view.press('Why these wallets?');
  assert.match(view.text(), /BBBB…BBBB\|TEST holder · TEST trader/);
  assert.equal(view.text().split('TEST holder').length, 2);
  await view.press('Hide selection details', true);
  assert.equal(view.text(), initial);
  assert.equal(sample.activities[0].id, '1');
  await view.close();
});

test('stale, partial and unavailable streams never imply complete or empty history', async () => {
  const view = await render({ ...sample, status: 'stale', stale: true, partial: true,
    streams: { trades: 'partial', transfers: 'unavailable' }, transfers: [] });
  assert.match(view.text(), /Stale sample · Coverage is incomplete.*4 trades \(partial\) · transfers unavailable/);
  assert.doesNotMatch(view.text(), /0 transfers|No matching transfers/);
  await view.close();
});

test('legacy trade-only samples do not invent transfers or selection roles', async () => {
  const view = await render({ ...sample, source: 'birdeye', streams: undefined, transfers: undefined,
    attribution: undefined, provenance: undefined, activities: [] });
  assert.match(view.text(), /No matching trades in this sample.*Birdeye/);
  assert.doesNotMatch(view.text(), /transfers|Why these wallets/i);
  await view.close();
});

test('partial wallet samples name the gaps and window without implying zero events or exposing provider text', async () => {
  const view = await render({
    ...sample, status: 'partial', partial: true, activities: [],
    streams: { trades: 'partial', transfers: 'ready' },
    coverage: { ...sample.coverage, from: '2026-09-05T12:00:00Z', to: sample.fetchedAt! },
    gaps: ['rate_limited', 'incomplete_history', 'rate_limited', 'secret detail', 'constructor'],
  });
  assert.match(view.text(), /trades incomplete · 4 transfers.*Sample window.*As of/);
  assert.match(view.text(), /Request limit reached · Some history is missing · Other coverage gaps/);
  assert.doesNotMatch(view.text(), /0 trades|secret detail|constructor|Request limit reached.*Request limit reached/);
  await view.close();
});

test('unavailable wallet samples show requested dates and seed failure with no counts or freshness claim', async () => {
  const view = await render({
    ...sample, status: 'unavailable', stale: true, partial: true, fetchedAt: null,
    activities: [], transfers: [], gaps: ['stale_seeds'],
    coverage: { ...sample.coverage, from: '2026-09-05T12:00:00Z', to: sample.fetchedAt! },
  });
  assert.match(view.text(), /Wallet activity unavailable.*Requested window.*Token sample is out of date.*Powered by CoinGecko API/);
  assert.doesNotMatch(view.text(), /sampled wallet|As of|trades|transfers|Why these wallets/);
  await view.close();
});
