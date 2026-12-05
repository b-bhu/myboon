/**
 * Tests for the Phoenix/Pacifica Move legs (issue #1047).
 *
 * The eight acceptance items of the issue are covered directly: the Phoenix
 * builders are fed their live-recorded fixtures (never hand-built shapes,
 * wallet-move-flow.md §5 lesson 1), the Pacifica deposit tx is compared byte
 * for byte against `buildDepositInstruction`, the withdrawal poll is driven
 * by an injected fake clock (the `{ sleep, now }` deps seam) so the 5 s poll
 * and 5 min timeout run instantly, and every wallet prompt rejection maps to
 * `MoveStepCancelled`. Network, connection and signing are stubbed — no live
 * call in this file.
 *
 * Run: cd apps/hybrid-expo && pnpm exec tsx --test features/wallet/move/legs/perps.test.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PublicKey } from '@solana/web3.js';
import { buildDepositInstruction } from '@/features/perps/perps.deposit-api';
import type { SignMessageFn } from '@/features/perps/perps.signed-api';
import {
  depositToPacifica,
  depositToPhoenix,
  PACIFICA_POLL_MS,
  PACIFICA_TIMEOUT_MS,
  withdrawFromPacifica,
  withdrawFromPhoenix,
} from './perps';
import type { MoveLegConnection, MovePerpsWallet } from './perps';
import { BALANCE_READ_FAILED, MoveStepCancelled, MoveStepFailed, MoveStepUnknown } from '../move-errors';

/** The public Phoenix trader the fixtures were recorded with (their `_source`). */
const TRADER = 'sp1nLqqjVZ1kTusFjJmHp1xHDpH6M4F7KXCr1iJ3xpX';

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__');
const depositFixture = JSON.parse(readFileSync(path.join(fixturesDir, 'phoenix-deposit.json'), 'utf8')) as {
  instructions: unknown[];
  _source: { authority: string };
};
const withdrawFixture = JSON.parse(readFileSync(path.join(fixturesDir, 'phoenix-withdraw.json'), 'utf8')) as {
  instructions: unknown[];
  _source: { authority: string };
};

interface FetchCall {
  url: string;
  body: Record<string, unknown>;
}

function stubFetch(handler: (url: string, body: Record<string, unknown>) => Response): { calls: FetchCall[]; restore(): void } {
  const calls: FetchCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    } catch {
      body = {};
    }
    calls.push({ url, body });
    return handler(url, body);
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = original) };
}

function phoenixFetch(calls: { deposit?: unknown; withdraw?: unknown }) {
  return stubFetch((url) => {
    if (url.includes('/perps/phoenix/tx/deposit')) return new Response(JSON.stringify(calls.deposit ?? depositFixture), { status: 200 });
    if (url.includes('/perps/phoenix/tx/withdraw')) return new Response(JSON.stringify(calls.withdraw ?? withdrawFixture), { status: 200 });
    throw new Error(`unexpected fetch: ${url}`);
  });
}

function makeWallet(rejection?: unknown): { wallet: MovePerpsWallet; sent: { instructions: { data: Buffer; programId: PublicKey; keys: { pubkey: PublicKey }[]; }[] }[] } {
  const sent: {
    instructions: { data: Buffer; programId: PublicKey; keys: { pubkey: PublicKey }[] }[];
  }[] = [];
  const wallet: MovePerpsWallet = {
    address: TRADER,
    signAndSendTransaction: async (transaction) => {
      sent.push(transaction as never);
      if (rejection) throw rejection;
      return 'sig-' + sent.length;
    },
  };
  return { wallet, sent };
}

function makeConnection(balance: () => number): { connection: MoveLegConnection; reads: number[]; confirmations: string[] } {
  const reads: number[] = [];
  const confirmations: string[] = [];
  const connection: MoveLegConnection = {
    async getLatestBlockhash() {
      return { blockhash: 'fake-blockhash', lastValidBlockHeight: 12345 };
    },
    async confirmTransaction(signature) {
      confirmations.push(signature);
      return {};
    },
    async getTokenAccountBalance() {
      const uiAmount = balance();
      reads.push(uiAmount);
      return { value: { uiAmount } };
    },
  };
  return { connection, reads, confirmations };
}

/** A fake clock: `now` reads the tick and `sleep` advances it by the poll step. */
function makeClock(): { now: () => number; sleep: (ms: number) => Promise<void>; tick: () => number } {
  let time = 0;
  return {
    now: () => time,
    sleep: async (ms: number) => {
      time += ms;
    },
    tick: () => time,
  };
}

function rejectedSignMessage(): { signMessage: SignMessageFn; calls: () => number } {
  const prompt = { calls: 0 };
  const signMessage = (async () => {
    prompt.calls += 1;
    throw Object.assign(new Error('The user rejected the message'), { code: 4001 });
  }) as SignMessageFn;
  return { signMessage, calls: () => prompt.calls };
}

function acceptingSignMessage(): SignMessageFn {
  return async () => new Uint8Array([1, 2, 3]);
}

describe('perps legs constants', () => {
  it('exports the issue numbers once', () => {
    assert.equal(PACIFICA_POLL_MS, 5000);
    assert.equal(PACIFICA_TIMEOUT_MS, 300_000);
  });
});

describe('depositToPhoenix', () => {
  it('builds with the wallet as authority and amountUsdc, sends and confirms', async () => {
    assert.equal(depositFixture._source.authority, TRADER);
    const { wallet, sent } = makeWallet();
    const { connection, confirmations } = makeConnection(() => 0);
    const { calls, restore } = phoenixFetch({});

    try {
      const result = await depositToPhoenix({ amountUi: 10, wallet, connection });
      assert.equal(result.signature, 'sig-1');
      assert.deepEqual(confirmations, ['sig-1']);
      assert.equal(calls.length, 1);
      assert.ok(calls[0].url.endsWith('/perps/phoenix/tx/deposit'));
      assert.deepEqual(calls[0].body, { authority: TRADER, amountUsdc: 10 });
      assert.equal(sent.length, 1);
      assert.equal(sent[0].instructions.length, depositFixture.instructions.length);
    } finally {
      restore();
    }
  });
});

describe('withdrawFromPhoenix', () => {
  it('builds with buildPhoenixWithdraw, sends and confirms', async () => {
    const { wallet, sent } = makeWallet();
    const { connection, confirmations } = makeConnection(() => 0);
    const { calls, restore } = phoenixFetch({});

    try {
      const result = await withdrawFromPhoenix({ amountUi: 10, wallet, connection });
      assert.equal(result.signature, 'sig-1');
      assert.deepEqual(confirmations, ['sig-1']);
      assert.ok(calls[0].url.endsWith('/perps/phoenix/tx/withdraw'));
      assert.deepEqual(calls[0].body, { authority: TRADER, amountUsdc: 10 });
      assert.equal(sent[0].instructions.length, withdrawFixture.instructions.length);
    } finally {
      restore();
    }
  });
});

describe('depositToPacifica', () => {
  it('sends the buildDepositInstruction transaction for that wallet and amount', async () => {
    const { wallet, sent } = makeWallet();
    const { connection, confirmations } = makeConnection(() => 0);
    const { calls, restore } = phoenixFetch({});

    try {
      const result = await depositToPacifica({ amountUi: 10, wallet, connection });
      assert.equal(result.signature, 'sig-1');
      assert.deepEqual(confirmations, ['sig-1']);
      assert.equal(calls.length, 0);
      assert.equal(sent.length, 1);

      const expected = buildDepositInstruction(new PublicKey(TRADER), 10);
      const actual = sent[0].instructions[0];
      assert.equal(Buffer.from(actual.data).toString('hex'), Buffer.from(expected.data).toString('hex'));
      assert.equal(actual.programId.toBase58(), expected.programId.toBase58());
      assert.equal(actual.keys[0].pubkey.toBase58(), TRADER);
    } finally {
      restore();
    }
  });

  it('refuses 0.5 USDC before any prompt', async () => {
    const { wallet, sent } = makeWallet();
    const { connection } = makeConnection(() => 0);
    const { calls, restore } = phoenixFetch({});

    try {
      await assert.rejects(
        () => depositToPacifica({ amountUi: 0.5, wallet, connection }),
        (err: unknown) => err instanceof MoveStepFailed
          && err.message === 'Pacifica needs at least $1'
          && (err as MoveStepFailed).step === 'deposit',
      );
      assert.equal(calls.length, 0);
      assert.equal(sent.length, 0);
    } finally {
      restore();
    }
  });
});

describe('withdrawFromPacifica', () => {
  it('requests the withdrawal then resolves when the balance reaches baseline + amount − fee on the 2nd poll', async () => {
    const { wallet } = makeWallet();
    const { connection, reads } = makeConnection(() => (reads.length === 0 ? 5 : 14));
    const clock = makeClock();
    const signMessage = acceptingSignMessage();
    const { calls, restore } = stubFetch((url) => {
      assert.ok(url.includes('/account/withdraw'));
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    });

    try {
      const result = await withdrawFromPacifica(
        { amountUi: 10, wallet, signMessage, connection },
        { now: clock.now, sleep: clock.sleep },
      );

      assert.equal(result.requestedAt, 0);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].body.amount, '10.000000');
      assert.equal(calls[0].body.account, TRADER);
      assert.deepEqual(reads, [5, 14]);
      assert.equal(clock.tick(), PACIFICA_POLL_MS);
    } finally {
      restore();
    }
  });

  it('a balance of 13.5 never reaches baseline + amount − 1 and times out as unknown', async () => {
    const { wallet } = makeWallet();
    const { connection, reads } = makeConnection(() => 13.5);
    const clock = makeClock();
    const { calls, restore } = stubFetch(() => new Response(JSON.stringify({ success: true }), { status: 200 }));

    try {
      await assert.rejects(
        () => withdrawFromPacifica({ amountUi: 10, wallet, signMessage: acceptingSignMessage(), connection }, { now: clock.now, sleep: clock.sleep }),
        (err: unknown) => err instanceof MoveStepUnknown && (err as MoveStepUnknown).signature === '',
      );
      assert.equal(clock.tick(), PACIFICA_TIMEOUT_MS);
      assert.equal(calls.length, 1);
      assert.equal(reads.length, 61);
    } finally {
      restore();
    }
  });

  it('refuses a withdrawal of $1 or less before any prompt', async () => {
    const { wallet } = makeWallet();
    const { connection, reads } = makeConnection(() => 5);
    const prompt = rejectedSignMessage();
    const { calls, restore } = phoenixFetch({});

    try {
      await assert.rejects(
        () => withdrawFromPacifica({ amountUi: 1, wallet, signMessage: prompt.signMessage, connection }),
        (err: unknown) => err instanceof MoveStepFailed && err.message === 'Pacifica charges $1 to withdraw',
      );
      assert.equal(calls.length, 0);
      assert.equal(prompt.calls(), 0);
      assert.deepEqual(reads, []);
    } finally {
      restore();
    }
  });
});

describe('withdrawFromPacifica balance reads (#1059)', () => {
  /** A connection whose token-account read answers per call: a uiAmount, null (missing account) or a thrown Error. */
  function makeReadConnection(answer: (callNo: number) => number | null | Error): { connection: MoveLegConnection; readCalls: () => number } {
    let readCalls = 0;
    const connection: MoveLegConnection = {
      async getLatestBlockhash() {
        return { blockhash: 'fake-blockhash', lastValidBlockHeight: 1 };
      },
      async confirmTransaction() {
        return {};
      },
      async getTokenAccountBalance() {
        readCalls += 1;
        const value = answer(readCalls);
        if (value instanceof Error) throw value;
        return { value: value === null ? null : { uiAmount: value } };
      },
    };
    return { connection, readCalls: () => readCalls };
  }

  it('a failed baseline read fails with BALANCE_READ_FAILED before any withdrawal request', async () => {
    const { wallet } = makeWallet();
    const { connection, readCalls } = makeReadConnection(() => new Error('RPC is down'));
    const { calls, restore } = stubFetch(() => {
      throw new Error('no withdrawal should be requested when the baseline read fails');
    });
    const failures: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => failures.push(args.map(String).join(' '));

    try {
      await assert.rejects(
        () => withdrawFromPacifica({ amountUi: 10, wallet, signMessage: acceptingSignMessage(), connection }),
        (err: unknown) => err instanceof MoveStepFailed && err.message === BALANCE_READ_FAILED,
      );
      assert.equal(calls.length, 0);
      assert.equal(readCalls(), 1);
      assert.ok(failures.some((line) => line.includes('RPC is down')));
    } finally {
      console.warn = originalWarn;
      restore();
    }
  });

  it('a missing token account still reads as 0, so the withdrawal proceeds', async () => {
    const { wallet } = makeWallet();
    // The first read (the baseline) sees no token account (`value: null` → 0); the poll then sees the payout.
    const { connection, readCalls } = makeReadConnection((call) => (call === 1 ? null : 13.5));
    const clock = makeClock();
    const { calls, restore } = stubFetch((url) => {
      assert.ok(url.includes('/account/withdraw'));
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    });

    try {
      const result = await withdrawFromPacifica(
        { amountUi: 10, wallet, signMessage: acceptingSignMessage(), connection },
        { now: clock.now, sleep: clock.sleep },
      );
      assert.equal(result.requestedAt, 0);
      assert.equal(calls.length, 1);
      assert.equal(readCalls(), 2);
      assert.equal(clock.tick(), PACIFICA_POLL_MS);
    } finally {
      restore();
    }
  });

  it('failed poll reads are skipped and the deadline still ends the wait as unknown', async () => {
    const { wallet } = makeWallet();
    // One good read (the baseline), then every poll read fails.
    const { connection, readCalls } = makeReadConnection((call) => (call === 1 ? 5 : new Error('poll read is down')));
    const clock = makeClock();
    const { calls, restore } = stubFetch(() => new Response(JSON.stringify({ success: true }), { status: 200 }));
    const failures: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => failures.push(args.map(String).join(' '));

    try {
      await assert.rejects(
        () => withdrawFromPacifica({ amountUi: 10, wallet, signMessage: acceptingSignMessage(), connection }, { now: clock.now, sleep: clock.sleep }),
        (err: unknown) => err instanceof MoveStepUnknown && (err as MoveStepUnknown).signature === '',
      );
      assert.equal(clock.tick(), PACIFICA_TIMEOUT_MS);
      assert.equal(calls.length, 1); // the withdrawal request itself
      assert.equal(readCalls(), 61); // the baseline + 60 skipped polls
      assert.ok(failures.some((line) => line.includes('poll read failed')));
    } finally {
      console.warn = originalWarn;
      restore();
    }
  });
});

describe('rejected prompts', () => {
  it('depositToPhoenix → cancelled', async () => {
    const { wallet, sent } = makeWallet(Object.assign(new Error('User rejected the request'), { code: 4001 }));
    const { connection } = makeConnection(() => 0);
    const { calls, restore } = phoenixFetch({});

    try {
      await assert.rejects(
        () => depositToPhoenix({ amountUi: 10, wallet, connection }),
        (err: unknown) => err instanceof MoveStepCancelled,
      );
      assert.equal(calls.length, 1);
      assert.equal(sent.length, 1);
    } finally {
      restore();
    }
  });

  it('withdrawFromPhoenix → cancelled', async () => {
    const { wallet } = makeWallet(Object.assign(new Error('User rejected the request'), { code: 4001 }));
    const { connection } = makeConnection(() => 0);
    const { restore } = phoenixFetch({});

    try {
      await assert.rejects(
        () => withdrawFromPhoenix({ amountUi: 10, wallet, connection }),
        (err: unknown) => err instanceof MoveStepCancelled,
      );
    } finally {
      restore();
    }
  });

  it('depositToPacifica → cancelled by the prompt text alone', async () => {
    const { wallet, sent } = makeWallet(Object.assign(new Error('The user dismissed the send prompt'), {}));
    const { connection } = makeConnection(() => 0);
    const { restore } = phoenixFetch({});

    try {
      await assert.rejects(
        () => depositToPacifica({ amountUi: 10, wallet, connection }),
        (err: unknown) => err instanceof MoveStepCancelled,
      );
      assert.equal(sent.length, 1);
    } finally {
      restore();
    }
  });

  it('withdrawFromPacifica → cancelled by the signMessage prompt', async () => {
    const { wallet } = makeWallet();
    const { connection, reads } = makeConnection(() => 5);
    const prompt = rejectedSignMessage();
    const { calls, restore } = stubFetch(() => {
      throw new Error('no request should leave: the prompt was rejected first');
    });

    try {
      await assert.rejects(
        () => withdrawFromPacifica({ amountUi: 10, wallet, signMessage: prompt.signMessage, connection }),
        (err: unknown) => err instanceof MoveStepCancelled,
      );
      assert.equal(prompt.calls(), 1);
      assert.equal(calls.length, 0);
      assert.deepEqual(reads, [5]);
    } finally {
      restore();
    }
  });
});

describe('other failures', () => {
  it('a failed Phoenix deposit keeps the money copy and warns only', async () => {
    const { wallet } = makeWallet(new Error('RPC is down'));
    const { connection } = makeConnection(() => 0);
    const { restore } = phoenixFetch({});

    const warnings: string[] = [];
    const errors: string[] = [];
    const originalWarn = console.warn;
    const originalError = console.error;
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '));
    console.error = (...args: unknown[]) => errors.push(args.map(String).join(' '));

    try {
      await assert.rejects(
        () => depositToPhoenix({ amountUi: 10, wallet, connection }),
        (err: unknown) => err instanceof MoveStepFailed
          && (err as MoveStepFailed).step === 'deposit'
          && err.message === "Phoenix couldn't take this deposit. Your USDC is still in your Solana wallet.",
      );
      assert.ok(warnings.some((line) => line.includes('[move][deposit]') && line.includes('RPC is down')));
    } finally {
      console.warn = originalWarn;
      console.error = originalError;
      restore();
    }
  });

  it('a rejected Pacifica withdrawal keeps the money-in-Pacifica copy', async () => {
    const { wallet } = makeWallet();
    const { connection } = makeConnection(() => 5);
    const { calls, restore } = stubFetch(() => new Response(JSON.stringify({ success: false, error: 'insufficient' }), { status: 200 }));

    try {
      await assert.rejects(
        () => withdrawFromPacifica({ amountUi: 10, wallet, signMessage: acceptingSignMessage(), connection }),
        (err: unknown) => err instanceof MoveStepFailed
          && (err as MoveStepFailed).step === 'withdraw'
          && err.message === "Pacifica couldn't send the money. It is still in Pacifica.",
      );
      assert.equal(calls.length, 1);
    } finally {
      restore();
    }
  });
});

describe('a confirm that never settles (#1060)', () => {
  /** The connection the legs see: the confirm is recorded, then its outcome never settles. */
  function makeConfirmThrowingConnection(confirmError: unknown): { connection: MoveLegConnection; confirmCalls(): string[] } {
    const confirmCalls: string[] = [];
    const connection: MoveLegConnection = {
      async getLatestBlockhash() {
        return { blockhash: 'fake-blockhash', lastValidBlockHeight: 1 };
      },
      async confirmTransaction(signature) {
        confirmCalls.push(signature);
        throw confirmError;
      },
      async getTokenAccountBalance() {
        return { value: null };
      },
    };
    return { connection, confirmCalls: () => confirmCalls };
  }

  function captureWarnings(): { warnings: string[]; restore(): void } {
    const original = console.warn;
    const warnings: string[] = [];
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '));
    return { warnings, restore: () => (console.warn = original) };
  }

  it('depositToPhoenix whose confirm throws after the send is MoveStepUnknown with the signature', async () => {
    const { wallet, sent } = makeWallet();
    const { connection, confirmCalls } = makeConfirmThrowingConnection(new Error('connection lost mid-confirm'));
    const { restore } = phoenixFetch({});
    const { warnings, restore: restoreWarnings } = captureWarnings();

    try {
      await assert.rejects(
        () => depositToPhoenix({ amountUi: 10, wallet, connection }),
        (err: unknown) => err instanceof MoveStepUnknown && (err as MoveStepUnknown).signature === 'sig-1',
      );
      assert.equal(sent.length, 1); // sent once; its outcome is now the check's job
      assert.deepEqual(confirmCalls(), ['sig-1']);
      assert.ok(warnings.some((line) => line.includes('[move][deposit] confirm failed') && line.includes('connection lost mid-confirm')));
    } finally {
      restoreWarnings();
      restore();
    }
  });

  it('withdrawFromPhoenix whose confirm throws is MoveStepUnknown too — not the money-in-Phoenix Failed', async () => {
    const { wallet } = makeWallet();
    const { connection } = makeConfirmThrowingConnection(new Error('RPC timed out'));
    const { restore } = phoenixFetch({});
    const { restore: restoreWarnings } = captureWarnings();

    try {
      await assert.rejects(
        () => withdrawFromPhoenix({ amountUi: 10, wallet, connection }),
        (err: unknown) => err instanceof MoveStepUnknown && (err as MoveStepUnknown).signature === 'sig-1',
      );
    } finally {
      restoreWarnings();
      restore();
    }
  });

  it('depositToPacifica whose confirm throws is MoveStepUnknown with the signature', async () => {
    const { wallet, sent } = makeWallet();
    const { connection } = makeConfirmThrowingConnection(new Error('RPC is down'));
    const { restore } = phoenixFetch({});
    const { restore: restoreWarnings } = captureWarnings();

    try {
      await assert.rejects(
        () => depositToPacifica({ amountUi: 10, wallet, connection }),
        (err: unknown) => err instanceof MoveStepUnknown && (err as MoveStepUnknown).signature === 'sig-1',
      );
      assert.equal(sent.length, 1);
    } finally {
      restoreWarnings();
      restore();
    }
  });

  it('once sent, even a rejection-shaped confirm error is unknown — Retry must never re-run the leg', async () => {
    const { wallet, sent } = makeWallet();
    const { connection } = makeConfirmThrowingConnection(Object.assign(new Error('User rejected the request'), { code: 4001 }));
    const { restore } = phoenixFetch({});
    const { restore: restoreWarnings } = captureWarnings();

    try {
      await assert.rejects(
        () => depositToPhoenix({ amountUi: 10, wallet, connection }),
        (err: unknown) => err instanceof MoveStepUnknown && (err as MoveStepUnknown).signature === 'sig-1',
      );
      assert.equal(sent.length, 1);
    } finally {
      restoreWarnings();
      restore();
    }
  });
});
