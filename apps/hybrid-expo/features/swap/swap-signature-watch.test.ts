import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Connection } from '@solana/web3.js';
import {
  createSwapSignatureWatch,
  decideSwapSignatureOutcome,
} from './swap-signature-watch';

const confirmed = { err: null, confirmationStatus: 'confirmed' };
const processed = { err: null, confirmationStatus: 'processed' };
// Jupiter's slippage failure in the chain's own layout.
const chainError = { err: { InstructionError: [0, { Custom: 6001 }] }, confirmationStatus: 'processed' };

type WatchConnection = Pick<Connection, 'getSignatureStatuses' | 'getBlockHeight'>;
const asRpc = (connection: unknown) => connection as WatchConnection;

test('a confirmed or finalized cluster status is definite either way', () => {
  assert.deepEqual(
    decideSwapSignatureOutcome({ status: confirmed, blockHeight: 10, lastValidBlockHeight: '100' }),
    { kind: 'confirmed' },
  );
  assert.deepEqual(
    decideSwapSignatureOutcome({
      status: { ...confirmed, confirmationStatus: 'finalized' },
      blockHeight: 10,
      lastValidBlockHeight: '100',
    }),
    { kind: 'confirmed' },
  );
});

test('a chain error fails the swap with the reason the chain reports', () => {
  const outcome = decideSwapSignatureOutcome({ status: chainError, blockHeight: 10, lastValidBlockHeight: '100' });
  assert.equal(outcome.kind, 'failed');
  assert.match((outcome as { reason: string | null }).reason ?? '', /6001/);
});

test('a processed status or an unseen young signature says nothing yet', () => {
  assert.deepEqual(
    decideSwapSignatureOutcome({ status: processed, blockHeight: 10, lastValidBlockHeight: '100' }),
    { kind: 'unsettled' },
  );
  assert.deepEqual(
    decideSwapSignatureOutcome({ status: null, blockHeight: 99, lastValidBlockHeight: '100' }),
    { kind: 'unsettled' },
  );
  // A transaction already seen on chain cannot be dismissed by blockhash expiry alone.
  assert.deepEqual(
    decideSwapSignatureOutcome({ status: processed, blockHeight: 201, lastValidBlockHeight: '200' }),
    { kind: 'unsettled' },
  );
});

test("no status past the order's last valid block height can no longer land: expired", () => {
  assert.deepEqual(
    decideSwapSignatureOutcome({ status: null, blockHeight: 201, lastValidBlockHeight: '200' }),
    { kind: 'expired' },
  );
  // The block height must be past it, not on it.
  assert.deepEqual(
    decideSwapSignatureOutcome({ status: null, blockHeight: 200, lastValidBlockHeight: '200' }),
    { kind: 'unsettled' },
  );
  assert.deepEqual(
    decideSwapSignatureOutcome({ status: null, blockHeight: 199, lastValidBlockHeight: '200' }),
    { kind: 'unsettled' },
  );
  // Without the expiry in the order, or with a broken one, nothing expires.
  assert.deepEqual(
    decideSwapSignatureOutcome({ status: null, blockHeight: 999, lastValidBlockHeight: null }),
    { kind: 'unsettled' },
  );
  assert.deepEqual(
    decideSwapSignatureOutcome({ status: null, blockHeight: 999, lastValidBlockHeight: 'x' }),
    { kind: 'unsettled' },
  );
});

test('the watch keeps polling until the signature turns definite', async () => {
  let reads = 0;
  const statuses: (typeof confirmed | typeof processed | null)[] = [null, processed, confirmed];
  const connection = asRpc({
    getSignatureStatuses: async () => ({ value: [statuses[reads] ?? null] }),
    getBlockHeight: async () => 10,
  });
  let time = 0;
  const watch = createSwapSignatureWatch({
    connection,
    signature: 'sig',
    lastValidBlockHeight: '1000',
    timeoutMs: 6_000,
    intervalMs: 1_500,
    now: () => time,
    sleep: async () => {
      time += 1_500;
      reads += 1;
    },
  });
  assert.equal(watch.peek(), null);
  assert.deepEqual(await watch.outcome(), { kind: 'confirmed' });
  assert.equal(reads, 2);
  assert.deepEqual(watch.peek(), { kind: 'confirmed' });
});

test('the watch resolves the error the chain reports and the expiry of an unseen order', async () => {
  let read = 0;
  const failing = asRpc({
    getSignatureStatuses: async () => ({ value: [read === 0 ? null : chainError] }),
    getBlockHeight: async () => 10,
  });
  let time = 0;
  const failingWatch = createSwapSignatureWatch({
    connection: failing,
    signature: 'sig',
    lastValidBlockHeight: '1000',
    timeoutMs: 6_000,
    intervalMs: 1_500,
    now: () => time,
    sleep: async () => {
      time += 1_500;
      read = 1;
    },
  });
  const outcome = await failingWatch.outcome();
  assert.equal(outcome.kind, 'failed');
  assert.match((outcome as { reason: string | null }).reason ?? '', /6001/);

  let expired = false;
  const expiring = asRpc({
    getSignatureStatuses: async () => ({ value: [null] }),
    getBlockHeight: async () => (expired ? 999_999_999 : 10),
  });
  let clock = 0;
  const expiringWatch = createSwapSignatureWatch({
    connection: expiring,
    signature: 'sig',
    lastValidBlockHeight: '1000',
    timeoutMs: 6_000,
    intervalMs: 1_500,
    now: () => clock,
    sleep: async () => {
      clock += 1_500;
      expired = true;
    },
  });
  assert.deepEqual(await expiringWatch.outcome(), { kind: 'expired' });
});

test('a status read that fails is not a verdict: the watch ends unsettled', async () => {
  const connection = asRpc({
    getSignatureStatuses: async () => {
      throw new Error('Fixture RPC is offline');
    },
    getBlockHeight: async () => 10,
  });
  const watch = createSwapSignatureWatch({
    connection,
    signature: 'sig',
    lastValidBlockHeight: '1000',
    now: () => 0,
  });
  assert.deepEqual(await watch.outcome(), { kind: 'unsettled' });
  assert.equal(watch.peek(), null);
});

test('a stopped watch answers unsettled and releases its pending read', async () => {
  let reads = 0;
  const connection = asRpc({
    getSignatureStatuses: async () => {
      reads += 1;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return { value: [null] };
    },
    getBlockHeight: async () => 10,
  });
  const watch = createSwapSignatureWatch({
    connection,
    signature: 'sig',
    lastValidBlockHeight: '1000',
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const readsWhenStopped = reads;
  watch.stop();
  assert.deepEqual(await watch.outcome(), { kind: 'unsettled' });
  assert.equal(reads, readsWhenStopped, 'only the read in flight was allowed to finish');
});
