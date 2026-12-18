import assert from 'node:assert/strict';
import test from 'node:test';
import { createEvmOnce, ensureSolana, type SolanaSetup } from '../../hooks/embeddedSetup';

function fixture(status: SolanaSetup['status']) {
  const calls: string[] = [];
  const state: SolanaSetup = {
    owner: 'alice', eligible: true, status, recorded: true, address: null,
    recover: async () => { calls.push('recover'); },
    reconnect: async () => { calls.push('reconnect'); state.address = 'existing'; },
    create: async () => { calls.push('create'); state.address = 'new'; },
  };
  return { state, calls, read: () => state };
}

test('recovery reconnects the existing provider once across concurrent requests', async () => {
  const { calls, read } = fixture('needs-recovery');
  await Promise.all([ensureSolana(read), ensureSolana(read)]);
  assert.deepEqual(calls, ['recover', 'reconnect']);
});

for (const status of ['disconnected', 'error', 'not-created'] as const) {
  test('a recorded wallet is never replaced when SDK reports ' + status, async () => {
    const { calls, read } = fixture(status);
    await ensureSolana(read);
    assert.deepEqual(calls, ['reconnect']);
  });
}

test('provider failure can lead to recovery and retry with the same wallet', async () => {
  const { state, calls, read } = fixture('error');
  const reconnect = state.reconnect;
  state.reconnect = async () => {
    calls.push('first attempt');
    state.status = 'needs-recovery';
    state.reconnect = reconnect;
    throw Object.assign(new Error('unavailable'), { code: 'embedded_wallet_needs_recovery' });
  };
  await ensureSolana(read);
  assert.deepEqual(calls, ['first attempt', 'recover', 'reconnect']);
});

test('wallet-only accounts cannot create an embedded wallet and fresh email accounts can', async () => {
  const { state, calls, read } = fixture('not-created');
  state.recorded = false;
  state.eligible = false;
  await assert.rejects(ensureSolana(read), /external wallet/);
  assert.deepEqual(calls, []);
  state.eligible = true;
  await ensureSolana(read);
  assert.deepEqual(calls, ['create']);
});

test('an old recovery cannot connect a different account', async () => {
  const { state, calls, read } = fixture('needs-recovery');
  state.recover = async () => { state.owner = 'bob'; };
  await assert.rejects(ensureSolana(read), /Account changed/);
  assert.deepEqual(calls, []);
});

test('recovery failure is actionable and leaves the next attempt usable', async () => {
  const { state, calls, read } = fixture('needs-recovery');
  const recover = state.recover;
  state.recover = async () => { throw new Error('offline'); };
  await assert.rejects(ensureSolana(read), /recovery failed/);
  state.recover = recover;
  await ensureSolana(read);
  assert.deepEqual(calls, ['recover', 'reconnect']);
});

test('a stalled provider times out and late recovery cannot trigger a reconnect', async () => {
  const { state, calls, read } = fixture('needs-recovery');
  let finish!: () => void;
  state.recover = () => new Promise<void>((resolve) => { finish = resolve; });
  await assert.rejects(ensureSolana(read, 10), /timed out/);
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
});

test('a timeout followed by retry cannot race a second create', async () => {
  const { state, calls, read } = fixture('not-created');
  state.recorded = false;
  let finish!: () => void;
  state.create = () => {
    calls.push('create');
    return new Promise<void>((resolve) => { finish = resolve; });
  };
  await assert.rejects(ensureSolana(read, 10), /timed out/);
  const retry = ensureSolana(read);
  state.address = 'new';
  finish();
  await retry;
  assert.deepEqual(calls, ['create']);
});

test('EVM backfill and manual setup join only requests for the same account', async () => {
  let calls = 0;
  const create = async () => { calls++; return 'address-a'; };
  const first = createEvmOnce('a', create);
  const again = createEvmOnce('a', create);
  const other = createEvmOnce('b', async () => 'address-b');
  assert.deepEqual(await Promise.all([first, again, other]), ['address-a', 'address-a', 'address-b']);
  assert.equal(calls, 1);
  await assert.rejects(createEvmOnce('a', async () => { throw new Error('Unavailable'); }));
  assert.equal(await createEvmOnce('a', create), 'address-a');
  assert.equal(calls, 2);
});
