/**
 * useMoveQuote behaviour tests (issue #814) — one test per acceptance item,
 * plus the HTTP 400 contract line.
 *
 * The fake fetch is a mutable deferred list: `respond(callNo, status, body)`
 * and `fail(callNo, error)` answer staged calls in any order, so a test can
 * prove a late answer for old input is never shown and that a failed request
 * can be retried into a success. Each fake response counts its own `json()`
 * reads, which is the observable proxy for "no state was set after unmount":
 * the hook checks its cancelled flag before touching the body.
 *
 * node:test's mock timers drive the 400 ms debounce; the harness renders the
 * hook through react-test-renderer with IS_REACT_ACT_ENVIRONMENT, the same
 * setup wallet-mode-switch.test.tsx uses.
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/useMoveQuote.test.ts
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useMoveQuote } from './useMoveQuote';
import type { MoveQuoteInput, UseMoveQuoteResult } from './useMoveQuote';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SOLANA_CHAIN_ID = 792703809;
const BASE_CHAIN_ID = 8453;
// Both are 32 chars from the base58 alphabet, so they pass the route's
// Solana-address shape like a real address would.
const SOLANA_ADDRESS = '11111111111111111111111111111111';
const SOLANA_ADDRESS_SECOND = '22222222222222222222222222222222';
const EVM_ADDRESS = '0x1111111111111111111111111111111111111111';
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

function makeInput(overrides?: Partial<MoveQuoteInput>): MoveQuoteInput {
  return {
    source: { chainId: SOLANA_CHAIN_ID, currency: 'SOL' },
    destination: { chainId: BASE_CHAIN_ID, currency: BASE_USDC },
    amount: '1',
    userAddress: SOLANA_ADDRESS,
    recipientAddress: EVM_ADDRESS,
    ...overrides,
  };
}

const QUOTE_FIXTURE = {
  requestId: '0xabc123',
  source: { chainId: SOLANA_CHAIN_ID, currency: 'SOL', amount: '1', amountUsd: '12.34' },
  destination: { chainId: BASE_CHAIN_ID, currency: BASE_USDC, amount: '12.1', amountUsd: '12.1' },
  fees: { executionUsd: '0.1', swapUsd: '0.05' },
  timeEstimateSeconds: 30,
  step: [{ kind: 'solana-sign-and-send' }],
} as const;

type FakeResponse = { ok: boolean; status: number; json: () => Promise<unknown> };
type RecordedCall = { url: string; body: Record<string, unknown> | null; signal: AbortSignal };

const API_BASE = 'https://api-tests.example/';

/**
 * Replaces globalThis.fetch with a deferred fake and points the API base at
 * a test URL. Call `restore()` in a finally block.
 */
function installFakeFetch() {
  const originalFetch = globalThis.fetch;
  const previousBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  process.env.EXPO_PUBLIC_API_BASE_URL = API_BASE;

  const calls: RecordedCall[] = [];
  const jsonReads: number[] = [];
  const deferreds: Array<{ resolve: (response: FakeResponse) => void; reject: (error: unknown) => void }> = [];

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      body: init?.body === undefined ? null : JSON.parse(String(init.body)) as Record<string, unknown>,
      signal: init?.signal instanceof AbortSignal ? init.signal : new AbortController().signal,
    });
    return new Promise<FakeResponse>((resolve, reject) => {
      deferreds.push({ resolve, reject });
    });
  }) as typeof fetch;

  return {
    calls,
    jsonReads,
    respond(callIndex: number, status: number, body: unknown): void {
      deferreds[callIndex].resolve({ ok: status >= 200 && status <= 299, status, json: async () => {
        jsonReads[callIndex] = (jsonReads[callIndex] ?? 0) + 1;
        return body;
      } });
    },
    fail(callIndex: number, error: unknown): void {
      deferreds[callIndex].reject(error);
    },
    restore(): void {
      globalThis.fetch = originalFetch;
      if (previousBaseUrl === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
      else process.env.EXPO_PUBLIC_API_BASE_URL = previousBaseUrl;
    },
  };
}

/** Renders the hook and keeps the latest result reachable for assertions. */
function moveQuoteHarness() {
  let result: UseMoveQuoteResult | null = null;
  let renderer: ReactTestRenderer | null = null;
  let mounted = false;

  const Host = (props: { input: MoveQuoteInput }) => {
    result = useMoveQuote(props.input);
    return null;
  };

  const current = (): UseMoveQuoteResult => {
    assert.ok(result, 'useMoveQuote has not rendered');
    return result;
  };

  return {
    current,
    async mount(input: MoveQuoteInput): Promise<void> {
      await act(async () => {
        renderer = create(React.createElement(Host, { input }));
      });
      mounted = true;
    },
    async update(input: MoveQuoteInput): Promise<void> {
      assert.ok(renderer, 'harness was not mounted');
      await act(async () => {
        renderer?.update(React.createElement(Host, { input }));
      });
    },
    /** Fires the pending debounce timer. */
    async tick(t: test.TestContext, ms: number): Promise<void> {
      await act(async () => {
        t.mock.timers.tick(ms);
      });
    },
    /** Lets a resolved fetch flow through the hook's promise chain. */
    async settle(): Promise<void> {
      await act(async () => {
        for (let hop = 0; hop < 20; hop += 1) await Promise.resolve();
        await new Promise<void>((resolve) => setImmediate(resolve));
      });
    },
    async unmount(): Promise<void> {
      assert.ok(renderer, 'harness was not mounted');
      const unmounting = renderer;
      renderer = null;
      mounted = false;
      await act(async () => {
        unmounting.unmount();
      });
    },
    async dispose(): Promise<void> {
      if (!mounted) return;
      await this.unmount();
    },
  };
}

test('a missing or zero amount sends nothing and stays idle', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = installFakeFetch();
  const h = moveQuoteHarness();
  try {
    await h.mount(makeInput({ amount: '' }));
    await h.tick(t, 400);
    await h.settle();
    assert.equal(fake.calls.length, 0);
    assert.equal(h.current().status, 'idle');
    assert.equal(h.current().quote, null);
    assert.equal(h.current().error, null);

    await h.update(makeInput({ amount: '0' }));
    await h.tick(t, 400);
    await h.settle();
    assert.equal(fake.calls.length, 0);
    assert.equal(h.current().status, 'idle');
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('a missing userAddress or recipientAddress sends nothing and stays idle', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = installFakeFetch();
  const h = moveQuoteHarness();
  try {
    await h.mount(makeInput({ userAddress: '' }));
    await h.tick(t, 400);
    await h.settle();
    assert.equal(fake.calls.length, 0);
    assert.equal(h.current().status, 'idle');

    await h.update(makeInput({ userAddress: null }));
    await h.tick(t, 400);
    await h.settle();
    assert.equal(fake.calls.length, 0);
    assert.equal(h.current().status, 'idle');

    await h.update(makeInput({ recipientAddress: null }));
    await h.tick(t, 400);
    await h.settle();
    assert.equal(fake.calls.length, 0);
    assert.equal(h.current().status, 'idle');
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('an amount changing from 1 to 2 within the wait sends exactly one request, with 2', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = installFakeFetch();
  const h = moveQuoteHarness();
  try {
    await h.mount(makeInput({ amount: '1' }));
    await h.tick(t, 200);
    assert.equal(fake.calls.length, 0);

    await h.update(makeInput({ amount: '2' }));
    await h.tick(t, 400);
    assert.equal(fake.calls.length, 1);
    assert.ok(fake.calls[0].url.endsWith('/wallet/move/quote'), fake.calls[0].url);
    assert.deepEqual(fake.calls[0].body, {
      source: { chainId: SOLANA_CHAIN_ID, currency: 'SOL' },
      destination: { chainId: BASE_CHAIN_ID, currency: BASE_USDC },
      amount: '2',
      userAddress: SOLANA_ADDRESS,
      recipientAddress: EVM_ADDRESS,
    });

    fake.respond(0, 200, { result: 'quoted', quote: QUOTE_FIXTURE });
    await h.settle();
    assert.equal(h.current().status, 'quoted');
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('the body always carries recipientAddress, the destination-chain address', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = installFakeFetch();
  const h = moveQuoteHarness();
  try {
    // Destination Solana: the recipient is the user's Solana address.
    await h.mount(makeInput({
      source: { chainId: BASE_CHAIN_ID, currency: BASE_USDC },
      destination: { chainId: SOLANA_CHAIN_ID, currency: 'SOL' },
      userAddress: EVM_ADDRESS,
      recipientAddress: SOLANA_ADDRESS,
    }));
    await h.tick(t, 400);
    assert.equal(fake.calls.length, 1);
    const firstBody = fake.calls[0].body;
    assert.ok(firstBody, 'the quote request records a JSON body');
    assert.deepEqual(Object.keys(firstBody).sort(), ['amount', 'destination', 'recipientAddress', 'source', 'userAddress']);
    assert.deepEqual(firstBody, {
      source: { chainId: BASE_CHAIN_ID, currency: BASE_USDC },
      destination: { chainId: SOLANA_CHAIN_ID, currency: 'SOL' },
      amount: '1',
      userAddress: EVM_ADDRESS,
      recipientAddress: SOLANA_ADDRESS,
    });

    // Destination Base: the recipient is the user's EVM / Base address.
    await h.update(makeInput({ userAddress: SOLANA_ADDRESS_SECOND, recipientAddress: EVM_ADDRESS }));
    await h.tick(t, 400);
    assert.equal(fake.calls.length, 2);
    assert.deepEqual(fake.calls[1].body, {
      source: { chainId: SOLANA_CHAIN_ID, currency: 'SOL' },
      destination: { chainId: BASE_CHAIN_ID, currency: BASE_USDC },
      amount: '1',
      userAddress: SOLANA_ADDRESS_SECOND,
      recipientAddress: EVM_ADDRESS,
    });
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('a quoted answer gives status quoted with the quote', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = installFakeFetch();
  const h = moveQuoteHarness();
  try {
    await h.mount(makeInput());
    await h.tick(t, 400);
    fake.respond(0, 200, { result: 'quoted', quote: QUOTE_FIXTURE });
    await h.settle();
    assert.equal(h.current().status, 'quoted');
    assert.deepEqual(h.current().quote, QUOTE_FIXTURE);
    assert.equal(h.current().error, null);
    assert.equal(h.current().reason, null);
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('a route_not_supported answer gives its status with the server reason', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = installFakeFetch();
  const h = moveQuoteHarness();
  try {
    await h.mount(makeInput());
    await h.tick(t, 400);
    const reason = 'Move launches on Solana and Base for now. Pick one of those chains to start the move.';
    fake.respond(0, 200, { result: 'route_not_supported', sourceChainId: 1, destinationChainId: 10, reason });
    await h.settle();
    assert.equal(h.current().status, 'route_not_supported');
    assert.equal(h.current().reason, reason);
    assert.equal(h.current().quote, null);
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('a 503 NOT_CONFIGURED answer gives error with the plain not-available text', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = installFakeFetch();
  const h = moveQuoteHarness();
  try {
    await h.mount(makeInput());
    await h.tick(t, 400);
    fake.respond(0, 503, { error: 'Move quotes are not available: the server is not configured.', code: 'NOT_CONFIGURED' });
    await h.settle();
    assert.equal(h.current().status, 'error');
    assert.equal(h.current().error, 'Move is not available right now');
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('an HTTP 400 answer gives error with the server error text', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = installFakeFetch();
  const h = moveQuoteHarness();
  try {
    await h.mount(makeInput());
    await h.tick(t, 400);
    const serverText = 'The amount must be a positive base-unit decimal string.';
    fake.respond(0, 400, { error: serverText, code: 'INVALID_AMOUNT' });
    await h.settle();
    assert.equal(h.current().status, 'error');
    assert.equal(h.current().error, serverText);
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('after a network failure retry() resends the same input immediately', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = installFakeFetch();
  const h = moveQuoteHarness();
  try {
    await h.mount(makeInput());
    await h.tick(t, 400);
    fake.fail(0, new Error('network down'));
    await h.settle();
    assert.equal(h.current().status, 'error');
    assert.ok(h.current().error !== null);

    // No extra 400 ms wait: the retry goes out in the same batch.
    await act(async () => {
      h.current().retry();
    });
    assert.equal(fake.calls.length, 2);
    assert.deepEqual(fake.calls[1].body, fake.calls[0].body);

    fake.respond(1, 200, { result: 'quoted', quote: QUOTE_FIXTURE });
    await h.settle();
    assert.equal(h.current().status, 'quoted');
    assert.deepEqual(h.current().quote, QUOTE_FIXTURE);
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('a late answer for old input is never shown', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = installFakeFetch();
  const h = moveQuoteHarness();
  try {
    await h.mount(makeInput());
    await h.tick(t, 400);
    assert.equal(fake.calls.length, 1);

    // Input changes while the old request is in flight: it is aborted and a
    // new request goes out for the new input.
    await h.update(makeInput({ amount: '2' }));
    await h.tick(t, 400);
    assert.equal(fake.calls.length, 2);
    assert.equal(fake.calls[0].signal.aborted, true);

    const newQuote = { ...QUOTE_FIXTURE, requestId: '0xnew' };
    fake.respond(1, 200, { result: 'quoted', quote: newQuote });
    await h.settle();
    assert.equal(h.current().status, 'quoted');
    assert.deepEqual(h.current().quote, newQuote);

    // The old answer arrives much later: it must not reach the screen.
    fake.respond(0, 200, { result: 'quoted', quote: QUOTE_FIXTURE });
    await h.settle();
    assert.equal(h.current().status, 'quoted');
    assert.deepEqual(h.current().quote, newQuote);
    assert.equal(fake.jsonReads[0] ?? 0, 0);
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('unmounting during a request sets no state after unmount', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = installFakeFetch();
  const h = moveQuoteHarness();
  try {
    await h.mount(makeInput());
    await h.tick(t, 400);
    assert.equal(fake.calls.length, 1);

    await h.unmount();
    assert.equal(fake.calls[0].signal.aborted, true);
    fake.respond(0, 200, { result: 'quoted', quote: QUOTE_FIXTURE });
    await h.settle();
    // The hook checked its cancelled flag before reading the body: no state
    // was set after unmount.
    assert.equal(fake.jsonReads[0] ?? 0, 0);
  } finally {
    await h.dispose();
    fake.restore();
  }
});
