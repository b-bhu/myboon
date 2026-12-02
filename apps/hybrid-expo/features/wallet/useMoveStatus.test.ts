/**
 * useMoveStatus behaviour tests (issue #817) — one test per acceptance item:
 * the 3 s interval with the request id, `notFound` keeps polling without an
 * error, a final status stops the poll with the last status kept for #818,
 * the 10 minute cap stops the poll behind "Still running", and a failed poll
 * retries on the next tick while the last step stays on screen.
 *
 * node:test's mock timers drive the 3 s interval; the fake fetch is
 * useMoveQuote.test.ts's deferred fake — `respond` and `fail` stage answers
 * by call number, and the cap test flips the fake to auto-answering so two
 * hundred ticks do not need two hundred staged answers.
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/useMoveStatus.test.ts
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { WalletMoveQuote, WalletMoveStatus } from '@myboon/shared/wallet-move';

import { useMoveStatus, type UseMoveStatusResult } from './useMoveStatus';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const API_BASE = 'https://api-tests.example';
const REQUEST_ID = 'move-request-1';
const STATUS_URL = `${API_BASE}/wallet/move/status/${REQUEST_ID}`;
// Three Relay step entries: the quote's passed-through steps give N = 3.
const QUOTE_THREE_STEPS: Pick<WalletMoveQuote, 'step'> = { step: [{ item: 1 }, { item: 2 }, { item: 3 }] } as const;

const PENDING: WalletMoveStatus = {
  requestId: REQUEST_ID,
  state: 'pending',
  relayStatus: 'pending',
  final: false,
  txHashes: [],
};
const NOT_FOUND: WalletMoveStatus = {
  requestId: REQUEST_ID,
  state: 'pending',
  relayStatus: 'unknown',
  final: false,
  txHashes: [],
  notFound: true,
};
const FINAL_SUCCESS: WalletMoveStatus = {
  requestId: REQUEST_ID,
  state: 'done',
  relayStatus: 'success',
  final: true,
  txHashes: ['fill-tx'],
};

type FakeResponse = { ok: boolean; status: number; json: () => Promise<unknown> };

const fakeResponse = (status: number, body: unknown): FakeResponse => ({
  ok: status >= 200 && status <= 299,
  status,
  json: async () => body,
});

/**
 * Replaces globalThis.fetch with the deferred fake and points the API base at
 * a test URL. With `auto` the fake answers every call itself (the cap test);
 * otherwise `respond`/`fail` stage answers by call number. Call `restore()`
 * in a finally block.
 */
function installFakeFetch(auto?: { status: number; body: unknown }) {
  const originalFetch = globalThis.fetch;
  const previousBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  process.env.EXPO_PUBLIC_API_BASE_URL = API_BASE;

  const calls: string[] = [];
  const deferreds: { resolve: (response: FakeResponse) => void; reject: (error: unknown) => void }[] = [];

  globalThis.fetch = ((input: RequestInfo | URL) => {
    calls.push(String(input));
    if (auto) return Promise.resolve(fakeResponse(auto.status, auto.body));
    return new Promise<FakeResponse>((resolve, reject) => {
      deferreds.push({ resolve, reject });
    });
  }) as typeof fetch;

  return {
    calls,
    respond(callIndex: number, status: number, body: unknown): void {
      deferreds[callIndex].resolve(fakeResponse(status, body));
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
function moveStatusHarness() {
  let result: UseMoveStatusResult | null = null;
  let renderer: ReactTestRenderer | null = null;

  const Host = (props: { requestId: string | null; quote: Pick<WalletMoveQuote, 'step'> | null }) => {
    result = useMoveStatus(props);
    return null;
  };

  const current = (): UseMoveStatusResult => {
    assert.ok(result, 'useMoveStatus has not rendered');
    return result;
  };

  return {
    current,
    async mount(props: { requestId: string | null; quote: Pick<WalletMoveQuote, 'step'> | null }): Promise<void> {
      await act(async () => {
        renderer = create(React.createElement(Host, props));
      });
    },
    /** Fires the pending interval timer. */
    async tick(t: test.TestContext, ms: number): Promise<void> {
      await act(async () => {
        t.mock.timers.tick(ms);
      });
    },
    /** Lets resolved fetches flow through the hook's promise chain. */
    async settle(): Promise<void> {
      await act(async () => {
        for (let hop = 0; hop < 20; hop += 1) await Promise.resolve();
        await new Promise<void>((resolve) => setImmediate(resolve));
      });
    },
    async dispose(): Promise<void> {
      if (renderer === null) return;
      const unmounting = renderer;
      renderer = null;
      await act(async () => {
        unmounting.unmount();
      });
    },
  };
}

test('polls the status route every 3 seconds with the request id', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const fake = installFakeFetch();
  const h = moveStatusHarness();
  try {
    await h.mount({ requestId: REQUEST_ID, quote: QUOTE_THREE_STEPS });
    await h.settle();
    assert.deepEqual(fake.calls, [STATUS_URL]);

    fake.respond(0, 200, PENDING);
    await h.tick(t, 3_000);
    await h.settle();
    assert.equal(fake.calls.length, 2);

    fake.respond(1, 200, PENDING);
    await h.tick(t, 3_000);
    await h.settle();
    assert.deepEqual(fake.calls, [STATUS_URL, STATUS_URL, STATUS_URL]);
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('relayStatus pending shows step 2 of 3 and Pending', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const fake = installFakeFetch();
  const h = moveStatusHarness();
  try {
    await h.mount({ requestId: REQUEST_ID, quote: QUOTE_THREE_STEPS });
    fake.respond(0, 200, PENDING);
    await h.settle();
    assert.deepEqual(h.current().progress, { small: 'Step 2 of 3', strong: 'Pending' });
    assert.equal(h.current().capped, false);
    assert.equal(h.current().lastStatus?.requestId, REQUEST_ID);
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('notFound keeps polling and is not an error', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const fake = installFakeFetch();
  const h = moveStatusHarness();
  try {
    await h.mount({ requestId: REQUEST_ID, quote: QUOTE_THREE_STEPS });
    fake.respond(0, 200, NOT_FOUND);
    await h.settle();
    assert.deepEqual(h.current().progress, { small: 'Step 2 of 3', strong: 'Unknown' });
    assert.equal(h.current().capped, false);

    await h.tick(t, 3_000);
    fake.respond(1, 200, NOT_FOUND);
    await h.settle();
    assert.equal(fake.calls.length, 2, 'notFound must keep the 3 s poll going');

    await h.tick(t, 3_000);
    fake.respond(2, 200, PENDING);
    await h.settle();
    assert.equal(fake.calls.length, 3);
    assert.deepEqual(h.current().progress, { small: 'Step 2 of 3', strong: 'Pending' });
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('final stops the poll and keeps the last status for #818', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const fake = installFakeFetch();
  const h = moveStatusHarness();
  try {
    await h.mount({ requestId: REQUEST_ID, quote: QUOTE_THREE_STEPS });
    fake.respond(0, 200, PENDING);
    await h.settle();

    await h.tick(t, 3_000);
    fake.respond(1, 200, FINAL_SUCCESS);
    await h.settle();
    assert.equal(fake.calls.length, 2);
    assert.equal(h.current().lastStatus?.final, true);
    assert.deepEqual(h.current().progress, { small: 'Step 2 of 3', strong: 'Success' });

    // No more ticks may fire: the poll has stopped.
    await h.tick(t, 3_000);
    await h.settle();
    await h.tick(t, 3_000);
    await h.settle();
    assert.equal(fake.calls.length, 2);
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('the 10 minute cap stops the poll and shows Still running', async (t) => {
  // The fake answers every poll itself: two hundred ticks never need staging.
  const fake = installFakeFetch({ status: 200, body: NOT_FOUND });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const h = moveStatusHarness();
  try {
    await h.mount({ requestId: REQUEST_ID, quote: QUOTE_THREE_STEPS });
    await h.settle();
    assert.equal(fake.calls.length, 1);

    // Mount poll + 199 interval fires reach 10 minutes; the 200th tick caps.
    await h.tick(t, 600_000);
    await h.settle();
    assert.equal(fake.calls.length, 200);
    assert.equal(h.current().capped, true);
    assert.deepEqual(h.current().progress, { small: 'Step 2 of 3', strong: 'Still running' });

    // The cap does not resume by itself.
    await h.tick(t, 3_000);
    await h.settle();
    assert.equal(fake.calls.length, 200);
    assert.equal(h.current().capped, true);
  } finally {
    await h.dispose();
    fake.restore();
  }
});

test('a failed poll retries on the next tick and the last step stays on screen', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const fake = installFakeFetch();
  const h = moveStatusHarness();
  try {
    await h.mount({ requestId: REQUEST_ID, quote: QUOTE_THREE_STEPS });
    fake.respond(0, 200, PENDING);
    await h.settle();
    assert.deepEqual(h.current().progress, { small: 'Step 2 of 3', strong: 'Pending' });

    // The tick's poll request fails; the last step stays on the slider.
    await h.tick(t, 3_000);
    fake.fail(1, new Error('offline'));
    await h.settle();
    assert.equal(fake.calls.length, 2);
    assert.deepEqual(h.current().progress, { small: 'Step 2 of 3', strong: 'Pending' });
    assert.equal(h.current().capped, false);

    // The next tick fires the retry.
    await h.tick(t, 3_000);
    fake.respond(2, 200, PENDING);
    await h.settle();
    assert.equal(fake.calls.length, 3, 'the next tick must fire the retry');
    assert.deepEqual(h.current().progress, { small: 'Step 2 of 3', strong: 'Pending' });
  } finally {
    await h.dispose();
    fake.restore();
  }
});
