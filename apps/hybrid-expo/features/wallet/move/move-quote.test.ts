/**
 * move-quote tests (issue #1048) — one test per acceptance item, plus the
 * chain and useMoveQuote2 contract lines.
 *
 * Fixtures are recorded live from api.myboon.tech (each carries a top-level
 * `_source` with the URL, request body and address used; the Solana
 * recipient is a public address, never a team member's) and sit in
 * __fixtures__/ per wallet-move-flow.md §5 lesson 1. The quote functions run
 * through the deps seam; the preserved production functions
 * (createSwapOrder, fetchWithdrawalQuote, fetchBridgeQuote) stay untouched
 * and keep their real fee mapping — the fakes replay the recorded answers.
 *
 * The hook harness renders useMoveQuote2 through react-test-renderer with
 * IS_REACT_ACT_ENVIRONMENT, and node:test's mock timers drive the 300 ms
 * debounce and the 10 s refresh (the useMoveQuote.test.ts precedent).
 *
 * Run: cd apps/hybrid-expo && pnpm exec tsx --test features/wallet/move/move-quote.test.ts
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { planMove } from './move-plan';
import type { MovePlan } from './move-plan';
import { MOVE_QUOTE_DEBOUNCE_MS, MOVE_QUOTE_REFRESH_MS, MoveQuoteUnavailable, quoteMove } from './move-quote';
import type { MoveQuoteDeps } from './move-quote';
import { useMoveQuote2 } from './useMoveQuote2';
import { authorization, quoteFailure, usableQuote } from './move-review';
import type { UseMoveQuote2 } from './useMoveQuote2';
import type { BridgeQuote, BridgeSupportedAsset } from '@/features/polymarket/polymarket.api';
import type { SwapOrderRequest, SwapOrderResponse, SwapToken } from '@/features/swap/swap.types';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

interface RecordedSource {
  url: string;
  method?: string;
  body?: Record<string, unknown>;
  address?: string;
}

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__');
const loadFixture = <T,>(name: string): T => JSON.parse(readFileSync(path.join(fixturesDir, name), 'utf8')) as T;

/** Recorded live: POST /swap/order, no taker, SOL→USDC, 1 SOL. */
const ORDER_FIXTURE = loadFixture<SwapOrderResponse & { _source: RecordedSource }>('swap-order-sol-usdc.json');
/** Recorded live: GET /clob/bridge/supported-assets. */
const SUPPORTED_ASSETS_FIXTURE = loadFixture<{ _source: RecordedSource; supportedAssets: BridgeSupportedAsset[] }>(
  'polymarket-supported-assets.json',
);
/** Recorded live: POST /clob/bridge/quote, Polygon pUSD → Solana USDC, 10 USD. */
const WITHDRAW_QUOTE_FIXTURE = loadFixture<BridgeQuote & { _source: RecordedSource }>('polymarket-bridge-quote-withdraw.json');
/** Recorded live: POST /clob/bridge/quote, Solana USDC → Polygon pUSD, 10 USD. */
const DEPOSIT_QUOTE_FIXTURE = loadFixture<BridgeQuote & { _source: RecordedSource }>('polymarket-bridge-quote-deposit.json');

/** The recorded public Solana recipient the bridge quotes were made to. */
const SOLANA_RECIPIENT = WITHDRAW_QUOTE_FIXTURE._source.address ?? '';
const POLYMARKET_RECIPIENT = DEPOSIT_QUOTE_FIXTURE._source.address ?? '';

/**
 * `selectSupportedDepositAssets` keeps exactly native USDC on Polygon and
 * Solana; the Solana entry is the withdraw's quote destination asset.
 */
function recordedSolanaUsdcAsset(): BridgeSupportedAsset {
  const asset = SUPPORTED_ASSETS_FIXTURE.supportedAssets.find(
    (entry) => entry.chainId === '1151111081099710' && entry.token.address === USDC_MINT,
  );
  assert.ok(asset, 'the recorded supported-assets fixture lists native Solana USDC');
  return asset;
}

const SOL_TOKEN: SwapToken = { address: SOL_MINT, symbol: 'SOL', name: 'Solana', decimals: 9 };
const USDC_TOKEN: SwapToken = { address: USDC_MINT, symbol: 'USDC', name: 'USD Coin', decimals: 6 };

/**
 * The Move plans, straight from planMove (#1044): planMove never needs the
 * balances here (null means "no check"), and each pick is the kind the dial
 * produces.
 */
const SOL_TO_PHOENIX: MovePlan = planMove({
  from: { kind: 'token', token: SOL_TOKEN },
  to: { kind: 'app', app: 'phoenix' },
  amountUi: 1,
  amountUsd: null,
  fromBalanceUi: null,
  solBalanceUi: null,
});
const PACIFICA_TO_USDC: MovePlan = planMove({
  from: { kind: 'app', app: 'pacifica' },
  to: { kind: 'token', token: USDC_TOKEN },
  amountUi: 10,
  amountUsd: 10,
  fromBalanceUi: null,
  solBalanceUi: null,
});
const POLYMARKET_TO_PHOENIX_CHAIN: MovePlan = planMove({
  from: { kind: 'app', app: 'polymarket' },
  to: { kind: 'app', app: 'phoenix' },
  amountUi: 10,
  amountUsd: 10,
  fromBalanceUi: null,
  solBalanceUi: null,
});
const USDC_TO_POLYMARKET: MovePlan = planMove({
  from: { kind: 'token', token: USDC_TOKEN },
  to: { kind: 'app', app: 'polymarket' },
  amountUi: 10,
  amountUsd: 10,
  fromBalanceUi: null,
  solBalanceUi: null,
});
const SOL_TO_PHOENIX_CHAIN: MovePlan = planMove({
  from: { kind: 'token', token: SOL_TOKEN },
  to: { kind: 'app', app: 'phoenix' },
  amountUi: 1,
  amountUsd: null,
  fromBalanceUi: null,
  solBalanceUi: null,
});
// A rejected plan (the same place on both sides): there is nothing to quote.
const UNPICKED_PLAN: MovePlan = planMove({
  from: { kind: 'token', token: USDC_TOKEN },
  to: { kind: 'token', token: USDC_TOKEN },
  amountUi: 10,
  amountUsd: 10,
  fromBalanceUi: null,
  solBalanceUi: null,
});

test('the two contract numbers are the issue values', () => {
  assert.equal(MOVE_QUOTE_DEBOUNCE_MS, 300);
  assert.equal(MOVE_QUOTE_REFRESH_MS, 10000);
});

test('SOL → Phoenix for 1 SOL: the recorded order prices the swap step', async () => {
  const requests: SwapOrderRequest[] = [];
  const deps: MoveQuoteDeps = {
    createSwapOrder: async (request) => {
      requests.push(request);
      return ORDER_FIXTURE;
    },
  };

  const quote = await quoteMove(SOL_TO_PHOENIX, 1, deps);

  // The one Relay order, requested without a taker, 1 SOL in atomic units.
  assert.deepEqual(requests, [{ inputMint: SOL_MINT, outputMint: USDC_MINT, amountAtomic: '1000000000' }]);
  assert.equal('taker' in requests[0], false);

  // Receive is the order's outAmountAtomic in USDC (6 decimals).
  assert.equal(quote.receiveSymbol, 'USDC');
  assert.equal(quote.receiveUi, Number(BigInt(ORDER_FIXTURE.outAmountAtomic)) / 10 ** 6);

  // swapUsd is the order's input USD minus its output USD; both legs are
  // Solana transactions (0.001 each) and the Phoenix deposit adds no fee at
  // 20 s.
  const expectedSwapUsd = ORDER_FIXTURE.inUsdValue as number;
  const expectedOutUsd = ORDER_FIXTURE.outUsdValue as number;
  assert.equal(quote.fees.swapUsd, expectedSwapUsd - expectedOutUsd);
  assert.equal(quote.fees.appUsd, 0);
  assert.equal(quote.fees.networkUsd, 0.002);
  assert.equal(quote.fees.totalUsd, expectedSwapUsd - expectedOutUsd + 0.002);
  assert.equal(quote.timeSeconds, 20 + 20);
});

test('Polymarket → Phoenix for 10: the withdraw fee prices the total and it takes 140 s', async () => {
  const withdrawCalls: { amount: number; address: string }[] = [];
  const asset = recordedSolanaUsdcAsset();
  const deps: MoveQuoteDeps = {
    // Replays the recorded answer fetchWithdrawalQuote composes (asset from
    // supported-assets, quote from the bridge); the production function is
    // unchanged and keeps running in the app.
    recipients: { solana: SOLANA_RECIPIENT },
    fetchWithdrawalQuote: async (amount, address) => {
      withdrawCalls.push({ amount, address });
      return { asset, quote: WITHDRAW_QUOTE_FIXTURE };
    },
  };

  const quote = await quoteMove(POLYMARKET_TO_PHOENIX_CHAIN, 10, deps);

  // The withdraw quotes to the user's Solana address.
  assert.deepEqual(withdrawCalls, [{ amount: 10, address: SOLANA_RECIPIENT }]);

  // The withdraw's breakdown prices the fees; the chain keeps estOutputUsd
  // through the (no-fee, 20 s) Phoenix deposit.
  const breakdown = WITHDRAW_QUOTE_FIXTURE.estFeeBreakdown;
  const expectedAppFee = (breakdown.appFeeUsd ?? 0) + (breakdown.fillCostUsd ?? 0);
  assert.equal(quote.fees.appUsd, expectedAppFee);
  assert.equal(quote.fees.networkUsd, (breakdown.gasUsd ?? 0) + 0.001);
  assert.equal(quote.fees.totalUsd, expectedAppFee + (breakdown.gasUsd ?? 0) + 0.001);
  assert.equal(quote.receiveUi, WITHDRAW_QUOTE_FIXTURE.estOutputUsd);
  assert.equal(quote.receiveSymbol, 'USDC');
  assert.equal(quote.timeSeconds, 120 + 20);
});

test('Pacifica → USDC for 10: the $1 withdrawal fee is in the total', async () => {
  // No deps: a Pacifica withdraw alone quotes from constants, the way the
  // $1 fee leaves the chain.
  const quote = await quoteMove(PACIFICA_TO_USDC, 10);

  assert.equal(quote.fees.appUsd, 1);
  assert.equal(quote.fees.networkUsd, 0.001);
  assert.equal(quote.fees.totalUsd, 1.001);
  assert.equal(quote.receiveUi, 9);
  assert.equal(quote.receiveSymbol, 'USDC');
  assert.equal(quote.timeSeconds, 20);
});

test('USDC → Polymarket deposits quote the bridge to pUSD with the same fee mapping', async () => {
  const bridgeRequests: unknown[] = [];
  const deps: MoveQuoteDeps = {
    recipients: { polymarket: POLYMARKET_RECIPIENT },
    fetchBridgeQuote: async (request) => {
      bridgeRequests.push(request);
      return DEPOSIT_QUOTE_FIXTURE;
    },
  };

  const quote = await quoteMove(USDC_TO_POLYMARKET, 10, deps);

  // One bridge quote, Solana USDC → Polygon pUSD, 10 USDC in base units.
  assert.deepEqual(bridgeRequests, [
    {
      fromAmountBaseUnit: '10000000',
      fromChainId: '1151111081099710',
      fromTokenAddress: USDC_MINT,
      recipientAddress: POLYMARKET_RECIPIENT,
      toChainId: '137',
      toTokenAddress: '0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb',
    },
  ]);
  const breakdown = DEPOSIT_QUOTE_FIXTURE.estFeeBreakdown;
  const expectedAppFee = (breakdown.appFeeUsd ?? 0) + (breakdown.fillCostUsd ?? 0);
  assert.equal(quote.fees.appUsd, expectedAppFee);
  assert.equal(quote.fees.networkUsd, (breakdown.gasUsd ?? 0) + 0.001);
  assert.equal(quote.receiveUi, DEPOSIT_QUOTE_FIXTURE.estOutputUsd);
  assert.equal(quote.timeSeconds, 120);
});

test('a Polymarket withdraw below the minimum refuses with the same text', async () => {
  const asset = recordedSolanaUsdcAsset();
  // Replays the preserved fetchWithdrawalQuote's first guard against the
  // recorded asset list; the production function stays unchanged.
  const minimum = `Minimum withdrawal is $${asset.minCheckoutUsd.toFixed(2)} USDC.`;
  const deps: MoveQuoteDeps = {
    recipients: { solana: SOLANA_RECIPIENT },
    fetchWithdrawalQuote: async (amount) => {
      if (amount < asset.minCheckoutUsd) throw new Error(minimum);
      return { asset, quote: WITHDRAW_QUOTE_FIXTURE };
    },
  };

  await assert.rejects(
    quoteMove(POLYMARKET_TO_PHOENIX_CHAIN, 1.5, deps),
    (err: unknown) =>
      err instanceof MoveQuoteUnavailable && err.name === 'MoveQuoteUnavailable' && err.message === minimum,
  );
});

test('SOL → Phoenix chains the steps: the deposit gets the swap output', async () => {
  const deps: MoveQuoteDeps = {
    createSwapOrder: async () => ORDER_FIXTURE,
  };

  // Steps chain: the swap's outAmountAtomic is the USDC the Phoenix deposit
  // receives (no fee), so receive is the swap output after 20 s + 20 s.
  const quote = await quoteMove(SOL_TO_PHOENIX_CHAIN, 1, deps);

  assert.equal(quote.receiveSymbol, 'USDC');
  assert.equal(quote.receiveUi, Number(BigInt(ORDER_FIXTURE.outAmountAtomic)) / 10 ** 6);
  assert.equal(quote.fees.appUsd, 0);
  assert.equal(quote.fees.swapUsd, (ORDER_FIXTURE.inUsdValue as number) - (ORDER_FIXTURE.outUsdValue as number));
  assert.equal(quote.fees.networkUsd, 0.002); // swap tx + the deposit's Solana send
  assert.equal(quote.timeSeconds, 40);
});

test('a swap priced above its input adds no negative fee (#1062)', async () => {
  // The recorded SOL → USDC order with only its two USD values flipped, so
  // the output prices above the input; everything else stays recorded.
  const order: SwapOrderResponse = {
    ...ORDER_FIXTURE,
    inUsdValue: ORDER_FIXTURE.outUsdValue as number,
    outUsdValue: ORDER_FIXTURE.inUsdValue as number,
  };
  const deps: MoveQuoteDeps = { createSwapOrder: async () => order };

  const quote = await quoteMove(SOL_TO_PHOENIX, 1, deps);

  assert.equal(quote.fees.swapUsd, 0);
  assert.equal(quote.fees.networkUsd, 0.002);
  assert.equal(quote.fees.appUsd, 0);
  assert.equal(quote.fees.totalUsd, quote.fees.networkUsd + quote.fees.appUsd);
  for (const value of [quote.fees.networkUsd, quote.fees.appUsd, quote.fees.swapUsd, quote.fees.totalUsd]) {
    assert.ok(value >= 0, `no fee line is negative, got ${value}`);
  }
  assert.equal(quote.receiveSymbol, 'USDC');
  assert.equal(quote.receiveUi, Number(BigInt(order.outAmountAtomic)) / 10 ** 6);
});

// --- useMoveQuote2 ---

type OrderResolver = (response: SwapOrderResponse) => void;

/**
 * A swap-step deps fake whose answers are handed over one at a time, so a
 * test decides when the second quote lands (the acceptance timing).
 */
function swapStepHarness() {
  const resolvers: OrderResolver[] = [];
  const deps: MoveQuoteDeps = {
    createSwapOrder: () => new Promise<SwapOrderResponse>((resolve) => { resolvers.push(resolve); }),
  };
  return {
    deps,
    callCount: () => resolvers.length,
    respond(index: number, response: SwapOrderResponse): void { resolvers[index](response); },
  };
}

function hookHarness() {
  let result: UseMoveQuote2 | null = null;
  let renderer: ReactTestRenderer | null = null;

  const Host = (props: { plan: MovePlan; amount: number | string; deps: MoveQuoteDeps; draftKey?: string }) => {
    result = useMoveQuote2(props.plan, props.amount, props.deps, props.draftKey);
    return null;
  };

  const current = (): UseMoveQuote2 => {
    assert.ok(result, 'useMoveQuote2 has not rendered');
    return result;
  };

  return {
    current,
    async mount(plan: MovePlan, amount: number | string, deps: MoveQuoteDeps, draftKey?: string): Promise<void> {
      await act(async () => {
        renderer = create(React.createElement(Host, { plan, amount, deps, draftKey }));
      });
    },
    async update(plan: MovePlan, amount: number | string, deps: MoveQuoteDeps, draftKey?: string): Promise<void> {
      assert.ok(renderer, 'harness was not mounted');
      await act(async () => {
        renderer?.update(React.createElement(Host, { plan, amount, deps, draftKey }));
      });
    },
    async tick(t: test.TestContext, ms: number): Promise<void> {
      await act(async () => {
        t.mock.timers.tick(ms);
      });
    },
    /** Lets a settled quote flow through the hook's promise chain. */
    async settle(): Promise<void> {
      await act(async () => {
        for (let hop = 0; hop < 20; hop += 1) await Promise.resolve();
        await new Promise<void>((resolve) => setImmediate(resolve));
      });
    },
    async dispose(): Promise<void> {
      assert.ok(renderer, 'harness was not mounted');
      const unmounting = renderer;
      renderer = null;
      await act(async () => {
        unmounting.unmount();
      });
    },
  };
}

test('a changed draft key hides the previous estimate until the new route quote lands', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const fake = swapStepHarness();
  const h = hookHarness();
  try {
    await h.mount(SOL_TO_PHOENIX, '1', fake.deps, 'native-sol');
    await h.tick(t, MOVE_QUOTE_DEBOUNCE_MS);
    await h.settle();
    fake.respond(0, ORDER_FIXTURE);
    await h.settle();
    assert.ok(h.current().quote);

    await h.update(SOL_TO_PHOENIX, '1', fake.deps, 'wrapped-sol');
    assert.equal(h.current().quote, null);
    await h.tick(t, MOVE_QUOTE_DEBOUNCE_MS);
    await h.settle();
    assert.equal(fake.callCount(), 2);
    fake.respond(1, { ...ORDER_FIXTURE, outAmountAtomic: '110561332' });
    await h.settle();
    assert.equal(h.current().quote?.receiveUi, 110.561332);
  } finally {
    await h.dispose();
  }
});

test('a second quote loading keeps the first quote visible with refreshing: true', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const fake = swapStepHarness();
  const h = hookHarness();
  try {
    await h.mount(SOL_TO_PHOENIX, '1', fake.deps);
    await h.tick(t, MOVE_QUOTE_DEBOUNCE_MS);
    await h.settle();
    assert.equal(fake.callCount(), 1);
    assert.equal(h.current().refreshing, true);
    fake.respond(0, ORDER_FIXTURE);
    await h.settle();
    const firstQuote = h.current().quote;
    assert.ok(firstQuote, 'the first quote landed');
    assert.equal(h.current().refreshing, false);
    assert.equal(h.current().error, null);

    // A new amount starts a second quote; the first stays until it lands.
    await h.update(SOL_TO_PHOENIX, '2', fake.deps);
    assert.equal(h.current().quote, firstQuote);
    assert.equal(h.current().refreshing, true);
    await h.tick(t, MOVE_QUOTE_DEBOUNCE_MS);
    await h.settle();
    assert.equal(fake.callCount(), 2);
    assert.equal(h.current().quote, firstQuote);
    assert.equal(h.current().refreshing, true);
    assert.equal(h.current().error, null);

    // The second answer replaces it (a derived variant of the recorded
    // order: 2 SOL at the same recorded price).
    fake.respond(1, { ...ORDER_FIXTURE, outAmountAtomic: '110561332' });
    await h.settle();
    assert.equal(h.current().refreshing, false);
    assert.notEqual(h.current().quote, firstQuote);
    assert.equal(h.current().error, null);
  } finally {
    await h.dispose();
  }
});

test('it re-quotes every 10 s while it can quote', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const fake = swapStepHarness();
  const h = hookHarness();
  try {
    await h.mount(SOL_TO_PHOENIX, '1', fake.deps);
    await h.tick(t, MOVE_QUOTE_DEBOUNCE_MS);
    await h.settle();
    fake.respond(0, ORDER_FIXTURE);
    await h.settle();
    assert.equal(fake.callCount(), 1);
    assert.equal(h.current().refreshing, false);

    // One refresh interval tick starts the next quote without new input.
    await h.tick(t, MOVE_QUOTE_REFRESH_MS);
    await h.settle();
    assert.equal(fake.callCount(), 2);
    assert.equal(h.current().refreshing, true);
    fake.respond(1, ORDER_FIXTURE);
    await h.settle();
    assert.equal(h.current().refreshing, false);
    assert.equal(fake.callCount(), 2);
  } finally {
    await h.dispose();
  }
});

test('nothing to quote resets to a clean hold', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const fake = swapStepHarness();
  const h = hookHarness();
  try {
    // The plan is rejected (To never picked): no quote, no refresh.
    await h.mount(UNPICKED_PLAN, '1', fake.deps);
    await h.tick(t, MOVE_QUOTE_DEBOUNCE_MS);
    await h.tick(t, MOVE_QUOTE_REFRESH_MS);
    await h.settle();
    assert.equal(fake.callCount(), 0);
    assert.equal(h.current().quote, null);
    assert.equal(h.current().refreshing, false);
    assert.equal(h.current().error, null);

    // A planned move without an amount is also idle.
    await h.update(SOL_TO_PHOENIX, '', fake.deps);
    await h.tick(t, MOVE_QUOTE_DEBOUNCE_MS);
    await h.tick(t, MOVE_QUOTE_REFRESH_MS);
    await h.settle();
    assert.equal(fake.callCount(), 0);
    assert.equal(h.current().quote, null);
    assert.equal(h.current().refreshing, false);
    assert.equal(h.current().error, null);
  } finally {
    await h.dispose();
  }
});

test('a failed second quote keeps the held quote and sets the error', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const failures = [new Error('The quote is unavailable right now. Try again.')];
  const deps: MoveQuoteDeps = {
    createSwapOrder: async (request) => {
      if (request.amountAtomic === '1000000000') return ORDER_FIXTURE;
      throw failures[0];
    },
  };
  const h = hookHarness();
  try {
    await h.mount(SOL_TO_PHOENIX, '1', deps);
    await h.tick(t, MOVE_QUOTE_DEBOUNCE_MS);
    await h.settle();
    const firstQuote = h.current().quote;
    assert.ok(firstQuote, 'the first quote landed');

    // The second quote fails; the first stays and the error names the miss.
    await h.update(SOL_TO_PHOENIX, '2', deps);
    await h.tick(t, MOVE_QUOTE_DEBOUNCE_MS);
    await h.settle();
    assert.equal(h.current().quote, firstQuote);
    assert.equal(h.current().refreshing, false);
    assert.equal(h.current().error, failures[0].message);
  } finally {
    await h.dispose();
  }
});

test('Move never revives an old estimate or error after changing recipients and returning', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const h = hookHarness();
  let failed = false;
  const a = {
    recipients: { polymarket: 'a' },
    fetchBridgeQuote: async () => {
      if (failed) throw new Error('Minimum withdrawal is $2.00 USDC.');
      return DEPOSIT_QUOTE_FIXTURE;
    },
  };
  const b = { ...a, recipients: { polymarket: 'b' } };
  try {
    await h.mount(USDC_TO_POLYMARKET, '10', a, 'a');
    await h.tick(t, MOVE_QUOTE_DEBOUNCE_MS);
    await h.settle();
    const first = h.current().quote;
    assert.ok(first);
    failed = true;
    await h.tick(t, MOVE_QUOTE_REFRESH_MS - MOVE_QUOTE_DEBOUNCE_MS);
    await h.settle();
    assert.equal(h.current().quote, first);
    assert.ok(h.current().error);
    assert.equal(quoteFailure(USDC_TO_POLYMARKET, h.current().error, 1), 'Quote unavailable');
    await h.update(USDC_TO_POLYMARKET, '10', b, 'b');
    assert.equal(h.current().quote, null);
    assert.equal(h.current().error, null);
    await h.update(USDC_TO_POLYMARKET, '10', a, 'a');
    assert.equal(h.current().quote, null);
    assert.equal(h.current().error, null);
    assert.equal(h.current().refreshing, true);
  } finally {
    await h.dispose();
  }
});

test('Move validates reported fees, positive output, units and timing before presenting an estimate', async () => {
  const quote = await quoteMove(PACIFICA_TO_USDC, 10, {});
  assert.ok(PACIFICA_TO_USDC.ok);
  assert.equal(authorization(PACIFICA_TO_USDC.steps[0]), 'Sign a Pacifica withdrawal message');
  assert.ok(usableQuote(PACIFICA_TO_USDC, quote));
  for (const patch of [
    { receiveUi: 0 }, { receiveUi: Infinity }, { receiveSymbol: 'SOL' }, { timeSeconds: 0 },
    { timeSeconds: NaN }, { fees: { ...quote.fees, totalUsd: 0 } }, { fees: { ...quote.fees, appUsd: -1 } },
  ]) assert.equal(usableQuote(PACIFICA_TO_USDC, { ...quote, ...patch }), false);
});
