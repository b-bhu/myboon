import assert from 'node:assert/strict';
import {
  Keypair,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  type SignatureStatus,
} from '@solana/web3.js';
import { mock } from 'node:test';
import { executionUpdate, normalizeExecutionResult } from './meteora.execution-adapter';
import { confirmedMutation, confirmedPosition, openingStep } from './meteora.create-progress';
import {
  confirmationPollDelay,
  createMemoryMeteoraPendingStorage,
  createMeteoraPendingStore,
  createMeteoraExecutionController,
  getMeteoraWalletReadiness,
  type MeteoraExecutionConnection,
  type MeteoraExecutionProgress,
  type NativeMeteoraExecutionRequest,
} from './meteora.execution';
import {
  createMeteoraExecutionController as createWebExecutionController,
  createWebMeteoraPendingStorage,
} from './meteora.execution.web';

const walletKeypair = Keypair.generate();
const poolAddress = Keypair.generate().publicKey.toBase58();

function transaction(requiredSigner?: Keypair): Transaction {
  const keys = requiredSigner
    ? [{ pubkey: requiredSigner.publicKey, isSigner: true, isWritable: true }]
    : [];
  return new Transaction().add(new TransactionInstruction({
    programId: SystemProgram.programId,
    keys,
    data: Buffer.alloc(0),
  }));
}

function status(confirmationStatus: SignatureStatus['confirmationStatus'] = 'confirmed'): SignatureStatus {
  return { slot: 1, confirmations: 1, confirmationStatus, err: null };
}

class FakeConnection implements MeteoraExecutionConnection {
  latestCalls = 0;
  simulateCalls = 0;
  statusCalls = 0;
  polled: string[] = [];
  blockHeight = 1;
  simulationErrors: unknown[] = [];
  statuses: (SignatureStatus | Error | null)[] = [];
  events: string[] = [];
  simulatedTransactions: Transaction[] = [];

  async getLatestBlockhash() {
    this.latestCalls += 1;
    this.events.push(`blockhash:${this.latestCalls}`);
    return {
      blockhash: Keypair.generate().publicKey.toBase58(),
      lastValidBlockHeight: 100 + this.latestCalls,
    };
  }

  async simulateTransaction(value: Transaction) {
    this.simulateCalls += 1;
    this.events.push(`simulate:${this.simulateCalls}`);
    this.simulatedTransactions.push(value);
    return {
      value: {
        err: this.simulationErrors[this.simulateCalls - 1] ?? null,
        logs: [],
      },
    };
  }

  async getSignatureStatuses(signatures: string[], config?: { searchTransactionHistory?: boolean }) {
    this.statusCalls += 1;
    assert.equal(config?.searchTransactionHistory, true);
    this.polled.push(...signatures);
    const next = this.statuses.length ? this.statuses.shift()! : status();
    if (next instanceof Error) throw next;
    return { value: [next] };
  }

  async getBlockHeight() {
    return this.blockHeight;
  }
}

function request(
  overrides: Partial<NativeMeteoraExecutionRequest> = {},
): NativeMeteoraExecutionRequest {
  return {
    intentId: `intent-${Math.random()}`,
    network: 'mainnet-beta',
    poolAddress,
    action: 'create_position',
    wallet: {
      connected: true,
      address: walletKeypair.publicKey.toBase58(),
      source: 'mwa',
      signAndSendTransaction: async () => 'signature-default',
    },
    build: async () => ({
      action: 'create_position',
      poolAddress,
      resourceAddress: Keypair.generate().publicKey.toBase58(),
      transactions: [transaction()],
      additionalSigners: [],
    }),
    ...overrides,
  };
}

function controller(connection: FakeConnection) {
  return createMeteoraExecutionController({
    connection,
    pendingStore: createMeteoraPendingStore(createMemoryMeteoraPendingStorage()),
    confirmationTimeoutMs: 20,
    now: () => 10_000,
  });
}

function testReadinessBoundaries(): void {
  assert.equal(getMeteoraWalletReadiness({
    connected: false,
    address: null,
    isPreparing: true,
  }).status, 'wallet_preparing');
  assert.equal(getMeteoraWalletReadiness({
    connected: false,
    address: null,
  }).status, 'disconnected');
  assert.equal(getMeteoraWalletReadiness({
    connected: true,
    address: walletKeypair.publicKey.toBase58(),
  }).status, 'wallet_unsupported');
  assert.equal(getMeteoraWalletReadiness({
    connected: true,
    address: walletKeypair.publicKey.toBase58(),
    signAndSendTransaction: async () => 'signature',
  }).status, 'ready');
}

async function testSequentialHappyPathAndRequiredSigner(): Promise<void> {
  const connection = new FakeConnection();
  const requiredSigner = Keypair.generate();
  const events: string[] = [];
  const progress: MeteoraExecutionProgress[] = [];
  let walletCalls = 0;
  const execution = controller(connection);
  const response = await execution.execute(request({
    wallet: {
      connected: true,
      address: walletKeypair.publicKey.toBase58(),
      signAndSendTransaction: async (tx) => {
        walletCalls += 1;
        events.push(`wallet:${walletCalls}`);
        const requiredSignature = tx.signatures.find(
          (entry) => entry.publicKey.equals(requiredSigner.publicKey),
        );
        if (walletCalls === 1) assert.ok(requiredSignature?.signature);
        return `signature-${walletCalls}`;
      },
    },
    build: async () => ({
      action: 'create_position',
      poolAddress,
      resourceAddress: requiredSigner.publicKey.toBase58(),
      transactions: [transaction(requiredSigner), transaction()],
      additionalSigners: [requiredSigner, Keypair.generate()],
    }),
    onProgress: (value) => progress.push(value),
  }));

  assert.equal(response.status, 'complete');
  assert.deepEqual(response.signatures, ['signature-1', 'signature-2']);
  assert.equal(progress.filter(p => confirmedPosition(p)).length, 1);
  const final = progress.find(p => p.stage === 'confirmed_syncing')!;
  assert.equal(confirmedPosition(final)?.address, requiredSigner.publicKey.toBase58());
  for (const action of ['add_liquidity', 'remove_liquidity', 'claim', 'close_position']) {
    const update = { ...final, pending: { ...final.pending!, action } };
    const expected = { action, poolAddress, resourceAddress: requiredSigner.publicKey.toBase58() };
    const wallet = walletKeypair.publicKey.toBase58();
    assert.deepEqual(confirmedMutation(update, expected, wallet), { signature: 'signature-2' });
    assert.equal(confirmedMutation({ ...update, signatures: ['signature-1'] }, expected, wallet), undefined);
    assert.equal(confirmedMutation(update, { ...expected, resourceAddress: 'other' }, wallet), undefined);
    assert.equal(confirmedMutation(update, expected, 'other'), undefined);
    assert.equal(confirmedMutation(final, expected, wallet), undefined);
  }
  assert.equal(confirmedPosition({ ...final, signatures: ['signature-1'] }), undefined);
  assert.equal(confirmedPosition({ ...final, pending: { ...final.pending!, action: 'close_position' } }), undefined);
  assert.equal(walletCalls, 2);
  assert.equal(connection.latestCalls, 2);
  assert.equal(connection.simulateCalls, 2);
  assert.deepEqual(connection.polled, ['signature-1', 'signature-2']);
  assert.notEqual(
    connection.simulatedTransactions[0]?.recentBlockhash,
    connection.simulatedTransactions[1]?.recentBlockhash,
  );
  assert.deepEqual(
    progress.map((value) => value.stage),
    [
      'validation',
      'building',
      'simulating',
      'awaiting_wallet',
      'submitted',
      'confirming',
      'simulating',
      'awaiting_wallet',
      'submitted',
      'confirming',
      'confirmed_syncing',
      'complete',
    ],
  );
  assert.equal(response.explorerUrls[0], 'https://explorer.solana.com/tx/signature-1');
  assert.equal(execution.activeIntentId(), null);
  assert.deepEqual(events, ['wallet:1', 'wallet:2']);
}

async function testSimulationFailureBlocksWallet(): Promise<void> {
  const connection = new FakeConnection();
  connection.simulationErrors = [{ InstructionError: [0, 'Custom'] }];
  let walletCalls = 0;
  const response = await controller(connection).execute(request({
    wallet: {
      connected: true,
      address: walletKeypair.publicKey.toBase58(),
      signAndSendTransaction: async () => {
        walletCalls += 1;
        return 'should-not-send';
      },
    },
  }));

  assert.equal(response.status, 'simulation_failed');
  assert.equal(response.error?.code, 'SIMULATION_FAILED');
  assert.equal(walletCalls, 0);
  assert.equal(connection.statusCalls, 0);
}

async function testExpiryBeforeBuildAndBlockhashExpiry(): Promise<void> {
  const connection = new FakeConnection();
  let buildCalls = 0;
  const expired = await controller(connection).execute(request({
    expiresAt: 9_999,
    build: async () => {
      buildCalls += 1;
      return {
        action: 'create_position',
        poolAddress,
        resourceAddress: null,
        transactions: [transaction()],
        additionalSigners: [],
      };
    },
  }));
  assert.equal(expired.status, 'expired_before_submit');
  assert.equal(expired.error?.code, 'PREVIEW_EXPIRED');
  assert.equal(buildCalls, 0);

  const blockhashConnection = new FakeConnection();
  blockhashConnection.blockHeight = 10_000;
  let walletCalls = 0;
  const blockhashExpired = await controller(blockhashConnection).execute(request({
    wallet: {
      connected: true,
      address: walletKeypair.publicKey.toBase58(),
      signAndSendTransaction: async () => {
        walletCalls += 1;
        return 'should-not-send';
      },
    },
  }));
  assert.equal(blockhashExpired.status, 'expired_before_submit');
  assert.equal(blockhashExpired.error?.code, 'BLOCKHASH_EXPIRED');
  assert.equal(walletCalls, 0);
}

async function testWalletRejectionAndMissingSigner(): Promise<void> {
  const rejected = await controller(new FakeConnection()).execute(request({
    wallet: {
      connected: true,
      address: walletKeypair.publicKey.toBase58(),
      signAndSendTransaction: async () => {
        throw Object.assign(new Error('User rejected request'), { code: 4001 });
      },
    },
  }));
  assert.equal(rejected.status, 'wallet_rejected');
  assert.equal(rejected.error?.code, 'WALLET_REJECTED');

  const required = Keypair.generate();
  let walletCalls = 0;
  const missing = await controller(new FakeConnection()).execute(request({
    wallet: {
      connected: true,
      address: walletKeypair.publicKey.toBase58(),
      signAndSendTransaction: async () => {
        walletCalls += 1;
        return 'should-not-send';
      },
    },
    build: async () => ({
      action: 'create_position',
      poolAddress,
      resourceAddress: required.publicKey.toBase58(),
      transactions: [transaction(required)],
      additionalSigners: [],
    }),
  }));
  assert.equal(missing.status, 'failed');
  assert.equal(missing.error?.code, 'MISSING_REQUIRED_SIGNER');
  assert.equal(walletCalls, 0);
}

async function testPartialCompletion(): Promise<void> {
  const connection = new FakeConnection();
  connection.simulationErrors = [null, { InstructionError: [0, 'Custom'] }];
  let walletCalls = 0;
  const response = await controller(connection).execute(request({
    wallet: {
      connected: true,
      address: walletKeypair.publicKey.toBase58(),
      signAndSendTransaction: async () => {
        walletCalls += 1;
        return `partial-signature-${walletCalls}`;
      },
    },
    build: async () => ({
      action: 'create_position',
      poolAddress,
      resourceAddress: Keypair.generate().publicKey.toBase58(),
      transactions: [transaction(), transaction()],
      additionalSigners: [],
    }),
  }));

  assert.equal(response.status, 'partially_complete');
  assert.equal(response.error?.code, 'SIMULATION_FAILED');
  assert.deepEqual(response.signatures, ['partial-signature-1']);
  assert.equal(walletCalls, 1);
  assert.equal(response.pending?.status, 'partially_complete');
}

async function testAdaptivePollingAndEarlyReceipt(): Promise<void> {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 50].map(confirmationPollDelay),
    [350, 600, 1000, 1500, 2000, 2000, 3000, 3000]);
  assert.deepEqual((['building', 'simulating', 'awaiting_wallet', 'submitted', 'confirming', 'error'] as const)
    .map(openingStep), [0, 1, 2, 3, 3, null]);
  const connection = new FakeConnection();
  connection.statuses = [status('processed'), new Error('temporary outage'), status()];
  const store = createMeteoraPendingStore(createMemoryMeteoraPendingStorage());
  const execution = createMeteoraExecutionController({ connection, pendingStore: store });
  let release!: (ok: boolean) => void;
  const gate = new Promise<boolean>(resolve => { release = resolve; });
  const receipts: string[] = [];
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  try {
    const task = execution.execute(request({
      reconcile: () => gate,
      onProgress: update => {
        const opened = confirmedPosition(update);
        if (opened) receipts.push(opened.signature);
      },
    }));
    await flush();
    assert.equal(connection.statusCalls, 1);
    mock.timers.tick(349);
    await flush();
    assert.equal(connection.statusCalls, 1);
    mock.timers.tick(1);
    await flush();
    assert.equal(connection.statusCalls, 2);
    mock.timers.tick(599);
    await flush();
    assert.deepEqual(receipts, []);
    mock.timers.tick(1);
    await flush();
    assert.deepEqual(receipts, ['signature-default']);
    assert.equal((await store.list(walletKeypair.publicKey.toBase58(), 'mainnet-beta'))[0].status, 'confirmed_syncing');
    assert.equal(execution.activeIntentId(), null);
    release(true);
    assert.equal((await task).status, 'complete');
    assert.deepEqual(await store.list(walletKeypair.publicKey.toBase58(), 'mainnet-beta'), []);
    assert.deepEqual(connection.polled, Array(3).fill('signature-default'));
    assert.equal(connection.simulateCalls, 1);
  } finally {
    release(true);
    mock.timers.reset();
  }
}

async function testHttpPolling(): Promise<void> {
  const connection = new FakeConnection();
  connection.statuses = [new Error('temporary RPC outage'), null, status('processed'), status(), status('finalized')];
  const execution = createMeteoraExecutionController({
    connection, commitment: 'finalized', confirmationPollIntervalMs: 1, confirmationTimeoutMs: 1000,
    pendingStorage: createMemoryMeteoraPendingStorage(),
  });
  const response = await execution.execute(request());
  assert.equal(response.status, 'complete');
  assert.deepEqual(connection.polled, Array(5).fill('signature-default'));
  assert.equal(connection.latestCalls, 1);
  assert.deepEqual(response.signatures, ['signature-default']);
}

async function testExpiryAfterSubmissionRechecksHistory(): Promise<void> {
  for (const lands of [true, false]) {
    const connection = new FakeConnection();
    connection.statuses = [null, lands ? status() : null];
    const response = await controller(connection).execute(request({
      onProgress: update => {
        if (update.stage === 'submitted') connection.blockHeight = 102;
      },
    }));
    assert.equal(response.status, lands ? 'complete' : 'confirmation_unknown');
    assert.deepEqual(connection.polled, ['signature-default', 'signature-default']);
    if (!lands) assert.equal(response.pending?.steps[0]?.status, 'confirmation_unknown');
  }
}

async function testHungStatusReadIsBounded(): Promise<void> {
  const connection = new FakeConnection();
  connection.getSignatureStatuses = () => new Promise(() => {});
  const response = await controller(connection).execute(request());
  assert.equal(response.status, 'confirmation_unknown');
  assert.equal(response.pending?.steps[0]?.signature, 'signature-default');
}

async function testUnknownConfirmationNeverResendsAndCanRecover(): Promise<void> {
  const connection = new FakeConnection();
  connection.statuses = [null, null];
  const store = createMeteoraPendingStore(createMemoryMeteoraPendingStorage());
  let walletCalls = 0;
  const execution = createMeteoraExecutionController({
    connection,
    pendingStore: store,
    confirmationTimeoutMs: 20,
    now: () => 10_000,
  });
  const first = await execution.execute(request({
    intentId: 'unknown-intent',
    network: 'devnet',
    wallet: {
      connected: true,
      address: walletKeypair.publicKey.toBase58(),
      signAndSendTransaction: async () => {
        walletCalls += 1;
        return 'unknown-signature';
      },
    },
  }));
  assert.equal(first.status, 'confirmation_unknown');
  assert.equal(first.error?.code, 'CONFIRMATION_UNKNOWN');
  assert.equal(walletCalls, 1);
  assert.equal(first.explorerUrls[0]?.endsWith('?cluster=devnet'), true);

  const saved = await store.findActive(walletKeypair.publicKey.toBase58(), 'devnet');
  assert.ok(saved);
  const recovered = await execution.recover(saved, {
    walletAddress: walletKeypair.publicKey.toBase58(),
    network: 'devnet',
  });
  assert.equal(recovered.status, 'confirmation_unknown');
  const confirmed = await execution.recover(saved, {
    walletAddress: walletKeypair.publicKey.toBase58(),
    network: 'devnet',
  });
  assert.equal(confirmed.status, 'complete');
  assert.equal(walletCalls, 1);
  assert.equal(connection.latestCalls, 1);
}

async function testDuplicateAndWalletScopeGuards(): Promise<void> {
  const connection = new FakeConnection();
  let releaseBuild: () => void = () => {};
  const waitForBuild = new Promise<void>((resolve) => {
    releaseBuild = resolve;
  });
  const execution = controller(connection);
  const firstPromise = execution.execute(request({
    intentId: 'active-first',
    build: async () => {
      await waitForBuild;
      return {
        action: 'create_position',
        poolAddress,
        resourceAddress: null,
        transactions: [transaction()],
        additionalSigners: [],
      };
    },
  }));
  for (let attempt = 0; attempt < 20 && execution.activeIntentId() === null; attempt += 1) {
    await Promise.resolve();
  }
  assert.equal(execution.activeIntentId(), 'active-first');
  const duplicate = await execution.execute(request({ intentId: 'active-second' }));
  assert.equal(duplicate.error?.code, 'DUPLICATE_ACTIVE_INTENT');
  releaseBuild();
  await firstPromise;

  const changedConnection = new FakeConnection();
  const changed = await createMeteoraExecutionController({
    connection: changedConnection,
    pendingStore: createMeteoraPendingStore(createMemoryMeteoraPendingStorage()),
    now: () => 10_000,
    getWalletSnapshot: () => ({
      connected: true,
      address: Keypair.generate().publicKey.toBase58(),
      signAndSendTransaction: async () => 'wrong-wallet',
    }),
  }).execute(request());
  assert.equal(changed.error?.code, 'WALLET_CHANGED');
  assert.equal(changedConnection.simulateCalls, 0);
}

async function testCrossControllerMutexAndPreparedPersistence(): Promise<void> {
  const connection = new FakeConnection();
  const store = createMeteoraPendingStore(createMemoryMeteoraPendingStorage());
  let releaseBuild: () => void = () => {};
  const waitForBuild = new Promise<void>((resolve) => {
    releaseBuild = resolve;
  });
  const firstController = createMeteoraExecutionController({
    connection,
    pendingStore: store,
    now: () => 10_000,
  });
  const secondController = createMeteoraExecutionController({
    connection,
    pendingStore: store,
    now: () => 10_000,
  });
  const firstPromise = firstController.execute(request({
    intentId: 'cross-controller-first',
    build: async () => {
      await waitForBuild;
      return {
        action: 'create_position',
        poolAddress,
        resourceAddress: Keypair.generate().publicKey.toBase58(),
        transactions: [transaction()],
        additionalSigners: [],
      };
    },
  }));
  await Promise.resolve();
  const duplicate = await secondController.execute(request({
    intentId: 'cross-controller-second',
  }));
  assert.equal(duplicate.error?.code, 'DUPLICATE_ACTIVE_INTENT');
  releaseBuild();
  await firstPromise;

  const preparedStore = createMeteoraPendingStore(createMemoryMeteoraPendingStorage());
  const preparedController = createMeteoraExecutionController({
    connection: new FakeConnection(),
    pendingStore: preparedStore,
    now: () => 20_000,
  });
  let sawPrepared = false;
  const preparedResult = await preparedController.execute(request({
    intentId: 'prepared-before-wallet',
    wallet: {
      connected: true,
      address: walletKeypair.publicKey.toBase58(),
      signAndSendTransaction: async () => {
        const saved = await preparedStore.findActive(walletKeypair.publicKey.toBase58(), 'mainnet-beta');
        sawPrepared = saved?.status === 'prepared'
          && saved.steps.length === 0
          && !!saved.resourceAddress;
        throw Object.assign(new Error('User rejected request'), { code: 4001 });
      },
    },
  }));
  assert.equal(sawPrepared, true);
  assert.equal(preparedResult.status, 'wallet_rejected');
  assert.equal(await preparedStore.findActive(walletKeypair.publicKey.toBase58(), 'mainnet-beta'), null);
}

async function testPreparedRecoveryUsesResourceReconciliation(): Promise<void> {
  const store = createMeteoraPendingStore(createMemoryMeteoraPendingStorage());
  const prepared = {
    version: 1 as const,
    intentId: 'prepared-recovery',
    planId: 'plan',
    previewId: 'preview',
    walletAddress: walletKeypair.publicKey.toBase58(),
    network: 'mainnet-beta' as const,
    poolAddress,
    action: 'create_position',
    resourceAddress: Keypair.generate().publicKey.toBase58(),
    status: 'prepared' as const,
    totalSteps: 1,
    steps: [],
    createdAt: 1,
    updatedAt: 1,
    expiresAt: null,
    preparedBlockhash: 'prepared-blockhash',
    preparedLastValidBlockHeight: 100,
  };
  await store.save(prepared);
  const execution = createMeteoraExecutionController({
    connection: new FakeConnection(),
    pendingStore: store,
    now: () => 20_000,
  });
  const found = await execution.recover(prepared, {
    walletAddress: prepared.walletAddress,
    network: prepared.network,
    reconcile: async () => true,
  });
  assert.equal(found.status, 'complete');
  assert.equal(await store.get(prepared), null);

  const lateConnection = new FakeConnection();
  lateConnection.blockHeight = 101;
  const uncertain = createMeteoraExecutionController({ connection: lateConnection, pendingStore: store });
  for (const action of ['claim', 'remove_liquidity', 'add_liquidity', 'close_position']) {
    const record = { ...prepared, intentId: 'handoff-' + action, action };
    await store.save(record);
    const outcome = await uncertain.recover(record, {
      walletAddress: record.walletAddress, network: record.network,
      reconcile: async () => action !== 'close_position',
    });
    assert.equal(outcome.status, 'confirmation_unknown');
    assert.equal((await store.get(record))?.status, 'confirmation_unknown');
    await store.remove(record);
  }

  for (const inspectCreate of [
    undefined,
    async () => { throw new Error('RPC unavailable'); },
    async () => 'unknown' as const,
  ]) {
    await store.save(prepared);
    const outcome = await uncertain.recover(prepared, { inspectCreate, reconcile: async () => false });
    assert.equal(outcome.status, 'confirmation_unknown');
    assert.equal((await store.get(prepared))?.status, 'confirmation_unknown');
    assert.equal((await uncertain.execute(request())).error?.code, 'DUPLICATE_ACTIVE_INTENT');
    await store.remove(prepared);
  }
  const multi = { ...prepared, totalSteps: 2 };
  await store.save(multi);
  assert.equal((await uncertain.recover(multi, { reconcile: async () => true })).status, 'confirmation_unknown');
  await store.remove(prepared);

  const expiredPrepared = {
    ...prepared,
    intentId: 'prepared-expired',
    resourceAddress: Keypair.generate().publicKey.toBase58(),
  };
  await store.save(expiredPrepared);
  const expiredConnection = new FakeConnection();
  expiredConnection.blockHeight = 101;
  const expired = await createMeteoraExecutionController({
    connection: expiredConnection,
    pendingStore: store,
    now: () => 20_000,
  }).recover(expiredPrepared, {
    walletAddress: expiredPrepared.walletAddress,
    network: expiredPrepared.network,
    inspectCreate: async () => 'expired_absent',
  });
  assert.equal(expired.status, 'expired_before_submit');
  assert.equal(expired.error?.code, 'BLOCKHASH_EXPIRED');
  assert.equal(await store.get(expiredPrepared), null);
}

async function testLostHandoff() {
  for (const totalSteps of [1, 2]) {
    const connection = new FakeConnection();
    const store = createMeteoraPendingStore();
    const execution = createMeteoraExecutionController({ connection, pendingStore: store });
    const walletAddress = walletKeypair.publicKey.toBase58();
    let sends = 0;
    let checked = false;
    const response = await execution.execute(request({
      intentId: 'same',
      build: async () => ({
        action: 'create_position', poolAddress, resourceAddress: 'resource',
        transactions: Array.from({ length: totalSteps }, () => transaction()), additionalSigners: [],
      }),
      wallet: {
        connected: true, address: walletAddress,
        signAndSendTransaction: async () => {
          if (++sends < totalSteps) return 'step-one';
          const handoff = await store.findActive(walletAddress, 'mainnet-beta');
          assert.equal(handoff?.preparedLastValidBlockHeight, 100 + sends);
          assert.equal(handoff?.status, 'prepared');
          assert.equal((await execution.execute(request({ intentId: 'same' }))).error?.code, 'DUPLICATE_ACTIVE_INTENT');
          assert.equal((await execution.recover(handoff!, { reconcile: async () => true })).error?.code, 'DUPLICATE_ACTIVE_INTENT');
          checked = true;
          throw new Error('Gateway rejected the response');
        },
      },
    }));
    assert.ok(checked);
    assert.equal(response.error?.code, 'CONFIRMATION_UNKNOWN');
    const saved = await store.findActive(walletAddress, 'mainnet-beta');
    assert.ok(saved);
    const recovered = await execution.recover(saved);
    assert.equal(recovered.status, totalSteps === 1 ? 'confirmation_unknown' : 'partially_complete');
    assert.equal(sends, totalSteps);
    assert.ok(await store.findActive(walletAddress, 'mainnet-beta'));
  }
}

async function testReviewedHandoffRelease() {
  const address = walletKeypair.publicKey.toBase58();
  for (const action of ['claim', 'remove_liquidity', 'add_liquidity', 'close_position']) {
    const connection = new FakeConnection();
    const store = createMeteoraPendingStore();
    const engine = createMeteoraExecutionController({ connection, pendingStore: store });
    let calls = 0;
    const split = action === 'claim';
    const result = await engine.execute(request({
      action, build: async () => ({
        action, poolAddress, resourceAddress: Keypair.generate().publicKey.toBase58(),
        transactions: split ? [transaction(), transaction()] : [transaction()], additionalSigners: [],
      }),
      wallet: { connected: true, address, signAndSendTransaction: async () => {
        if (++calls === 1 && split) return 'first-signature';
        throw new Error(split ? 'User rejected' : 'Wallet transport lost');
      } },
    }));
    assert.equal(result.status, split ? 'partially_complete' : 'confirmation_unknown');
    const saved = await store.findActive(address, 'mainnet-beta');
    assert.ok(saved);
    const { pending } = await engine.recover(saved, { walletAddress: address, network: 'mainnet-beta' });
    assert.ok(pending);
    connection.blockHeight = pending.preparedLastValidBlockHeight!;
    assert.equal(await engine.releaseReviewedHandoff(pending, () => true), false);
    connection.blockHeight++;
    if (split) {
      connection.statuses = [new Error('RPC down'), status(), status('finalized'), status('finalized')];
      assert.equal(await engine.canReviewHandoff(pending), false);
      assert.equal(await engine.canReviewHandoff(pending), false);
    }
    assert.equal(await engine.canReviewHandoff(pending), true);
    assert.equal(await engine.releaseReviewedHandoff(pending, () => false), false);
    assert.equal(await engine.releaseReviewedHandoff({ ...pending, updatedAt: 0 }, () => true), false);
    assert.equal((await engine.execute(request())).error?.code, 'DUPLICATE_ACTIVE_INTENT');
    assert.equal(await engine.releaseReviewedHandoff(pending, () => true), true);
    assert.equal(await store.findActive(address, 'mainnet-beta'), null);
    assert.equal(calls, split ? 2 : 1);
  }
}

async function testSyncIsPositionScopedDuringReconciliation() {
  const storage = createMemoryMeteoraPendingStorage();
  const store = createMeteoraPendingStore(storage);
  const connection = new FakeConnection();
  const engine = createMeteoraExecutionController({ connection, pendingStore: store });
  const other = createMeteoraExecutionController({ connection, pendingStorage: storage });
  const target = Keypair.generate().publicKey.toBase58();
  const address = walletKeypair.publicKey.toBase58();
  const samePosition = () => request({
    action: 'remove_liquidity',
    build: async () => ({ action: 'remove_liquidity', poolAddress, resourceAddress: target,
      transactions: [transaction()], additionalSigners: [] }),
  });
  let entered!: () => void;
  let release!: (ok: boolean) => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<boolean>(resolve => { release = resolve; });
  const first = engine.execute({ ...samePosition(), reconcile: () => { entered(); return gate; } });
  await started;
  try {
    const receipt = await store.findActive(address, 'mainnet-beta');
    assert.ok(receipt);
    assert.equal((await other.recover(receipt)).error?.code, 'DUPLICATE_ACTIVE_INTENT');
    assert.equal((await other.execute(samePosition())).error?.code, 'DUPLICATE_ACTIVE_INTENT');
    assert.equal(connection.simulateCalls, 1);
    const next = await other.execute(request({ reconcile: () => false }));
    assert.equal(next.status, 'confirmed_syncing');
    assert.equal((await store.list(address, 'mainnet-beta')).length, 2);
    assert.equal((await other.execute(samePosition())).error?.code, 'DUPLICATE_ACTIVE_INTENT');
  } finally {
    release(true);
  }
  assert.equal((await first).status, 'complete');
  assert.equal((await store.list(address, 'mainnet-beta')).length, 1);
  assert.equal((await other.execute(samePosition())).status, 'complete');
}

async function testConfirmationSurvivesCleanupFailure() {
  const storage = createMemoryMeteoraPendingStorage();
  const store = createMeteoraPendingStore({
    ...storage, removeItem: async () => { throw new Error('Disk unavailable'); },
  });
  const engine = createMeteoraExecutionController({ connection: new FakeConnection(), pendingStore: store });
  const receipt = await engine.execute(request());
  assert.equal(receipt.status, 'confirmed_syncing');
  assert.equal(normalizeExecutionResult(receipt).state, 'syncing');
  assert.ok(receipt.pending);
  assert.deepEqual(await store.get(receipt.pending), receipt.pending);
}

async function testStalledReconciliation() {
  const store = createMeteoraPendingStore();
  const engine = createMeteoraExecutionController({
    connection: new FakeConnection(), pendingStore: store, confirmationTimeoutMs: 20,
  });
  const response = await engine.execute(request({ reconcile: () => new Promise<boolean>(() => {}) }));
  assert.equal(response.status, 'confirmed_syncing');
  assert.equal(response.pending?.steps[0].status, 'confirmed');
  assert.equal(engine.activeIntentId(), null);
  const saved = await store.findActive(walletKeypair.publicKey.toBase58(), 'mainnet-beta');
  assert.ok(saved);
  assert.equal((await engine.recover(saved, { reconcile: async () => true })).status, 'complete');
  assert.equal(await store.get(saved), null);
}

async function testReviewFinalizedWithoutPosition() {
  const connection = new FakeConnection();
  const store = createMeteoraPendingStore();
  const engine = createMeteoraExecutionController({ connection, pendingStore: store });
  let sends = 0;
  const address = walletKeypair.publicKey.toBase58();
  const missing = async () => false;
  const response = await engine.execute(request({
    action: 'claim',
    build: async () => ({ action: 'claim', poolAddress, resourceAddress: Keypair.generate().publicKey.toBase58(),
      transactions: [transaction(), transaction()], additionalSigners: [] }),
    wallet: { connected: true, address, signAndSendTransaction: async () => 'claim-' + ++sends },
    reconcile: missing,
  }));
  assert.ok(response.pending);
  const { pending } = await engine.recover(response.pending, { reconcile: missing });
  assert.ok(pending);
  assert.equal(pending.status, 'confirmed_syncing');
  assert.equal(await engine.canReviewHandoff({ ...pending, steps: pending.steps.slice(0, 1) }), false);
  assert.equal(await engine.canReviewHandoff({ ...pending, steps: [pending.steps[0], pending.steps[0]] }), false);
  for (const inconclusive of [status(), null, new Error('Offline'), { ...status('finalized'), err: 'failure' }]) {
    connection.statuses = [status('finalized'), inconclusive];
    assert.equal(await engine.canReviewHandoff(pending), false);
  }
  connection.statuses = [status('finalized'), status('finalized')];
  assert.equal(await engine.canReviewHandoff(pending), true);
  const same = request({
    build: async () => ({ action: 'create_position', poolAddress, resourceAddress: pending.resourceAddress,
      transactions: [transaction()], additionalSigners: [] }),
  });
  assert.equal((await engine.execute(same)).error?.code, 'DUPLICATE_ACTIVE_INTENT');
  assert.equal((await engine.execute(request({ intentId: pending.intentId }))).error?.code, 'DUPLICATE_ACTIVE_INTENT');
  assert.equal((await engine.execute(request())).status, 'complete');
  connection.statuses = [new Error('offline')];
  assert.equal((await engine.recover(pending)).status, 'confirmed_syncing');
  assert.deepEqual(await store.get(pending), pending);
  // Finality is verified again at release, even after a successful precheck.
  assert.equal(await engine.releaseReviewedHandoff(pending, () => true), false);
  assert.ok(await store.findActive(address, 'mainnet-beta'));
  connection.statuses = [status('finalized'), status('finalized')];
  assert.equal(await engine.releaseReviewedHandoff(pending, () => true), true);
  assert.equal(await store.findActive(address, 'mainnet-beta'), null);
  assert.equal(sends, 2);
}

async function testPersistenceFailureBlocksWalletPrompt(): Promise<void> {
  let walletCalls = 0;
  const response = await createMeteoraExecutionController({
    connection: new FakeConnection(),
    pendingStore: {
      async get() { return null; },
      async list() { return []; },
      async save() { throw new Error('storage unavailable'); },
      async remove() {},
      async findActive() { return null; },
    },
    now: () => 20_000,
  }).execute(request({
    wallet: {
      connected: true,
      address: walletKeypair.publicKey.toBase58(),
      signAndSendTransaction: async () => {
        walletCalls += 1;
        return 'must-not-send';
      },
    },
  }));
  assert.equal(response.error?.code, 'PENDING_PERSIST_FAILED');
  assert.equal(walletCalls, 0);
}

async function testStartedMultiStepPlanContinuesPastPreviewExpiry(): Promise<void> {
  const connection = new FakeConnection();
  let now = 10_000;
  let walletCalls = 0;
  const execution = createMeteoraExecutionController({
    connection,
    pendingStore: createMeteoraPendingStore(createMemoryMeteoraPendingStorage()),
    now: () => now,
  });
  const response = await execution.execute(request({
    expiresAt: 10_100,
    wallet: {
      connected: true,
      address: walletKeypair.publicKey.toBase58(),
      signAndSendTransaction: async () => {
        walletCalls += 1;
        if (walletCalls === 1) now = 20_000;
        return `expiry-signature-${walletCalls}`;
      },
    },
    build: async () => ({
      action: 'create_position',
      poolAddress,
      resourceAddress: Keypair.generate().publicKey.toBase58(),
      transactions: [transaction(), transaction()],
      additionalSigners: [],
    }),
  }));
  assert.equal(response.status, 'complete');
  assert.equal(walletCalls, 2);
}

async function testOnchainFailureAndSyncPending(): Promise<void> {
  const failedConnection = new FakeConnection();
  failedConnection.statuses = [{ ...status(), err: { InstructionError: [0, 'Custom'] } }];
  const failed = await controller(failedConnection).execute(request());
  assert.equal(failed.status, 'onchain_failed');
  assert.equal(failed.error?.code, 'ONCHAIN_FAILED');
  assert.equal(failed.signatures.length, 1);

  const syncPending = await controller(new FakeConnection()).execute(request({
    reconcile: async () => false,
  }));
  assert.equal(syncPending.status, 'confirmed_syncing');
  assert.equal(syncPending.error?.code, 'SYNC_PENDING');
  assert.ok(syncPending.pending);
}

// Web reuses the same engine as native (browser wallets satisfy the same
// signAndSendTransaction/Connection shape) — only the pending-storage backend
// differs, so this exercises the real happy path through the web entry point
// rather than a separate "guarded/unsupported" contract.
async function testWebExecutionRunsTheRealEngine(): Promise<void> {
  const connection = new FakeConnection();
  const web = createWebExecutionController({
    connection,
    pendingStore: createMeteoraPendingStore(createMemoryMeteoraPendingStorage()),
  });

  const response = await web.execute(request({
    build: async () => ({
      action: 'create_position',
      poolAddress,
      resourceAddress: null,
      transactions: [transaction()],
      additionalSigners: [],
    }),
  }));
  assert.equal(response.status, 'complete');
  assert.equal(response.signatures.length, 1);
}

async function testWebPendingStorageIsBrowserBacked(): Promise<void> {
  const store = new Map<string, string>();
  const fakeLocalStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  };
  const originalWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { localStorage: fakeLocalStorage };
  try {
    const storage = createWebMeteoraPendingStorage();
    await storage.setItem('k', 'v');
    assert.equal(await storage.getItem('k'), 'v');
    assert.equal(store.get('k'), 'v');
    await storage.removeItem('k');
    assert.equal(await storage.getItem('k'), null);
  } finally {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
}

async function testWebStorageWriteFailureBlocksWalletPrompt(): Promise<void> {
  const originalWindow = (globalThis as { window?: unknown }).window;
  let walletCalls = 0;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: () => null,
      setItem: () => { throw new Error('Browser storage quota exceeded'); },
      removeItem: () => {},
    },
  };
  try {
    const response = await createWebExecutionController({
      connection: new FakeConnection(),
      pendingStorage: createWebMeteoraPendingStorage(),
      now: () => 20_000,
    }).execute(request({
      wallet: {
        connected: true,
        address: walletKeypair.publicKey.toBase58(),
        source: 'web',
        signAndSendTransaction: async () => {
          walletCalls += 1;
          return 'must-not-send';
        },
      },
    }));
    assert.equal(response.error?.code, 'PENDING_PERSIST_FAILED');
    assert.equal(walletCalls, 0);
    assert.deepEqual(response.signatures, []);
  } finally {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
}

async function main(): Promise<void> {
  await testReviewFinalizedWithoutPosition();
  await testReviewedHandoffRelease();
  await testStalledReconciliation();
  await testSyncIsPositionScopedDuringReconciliation();
  await testConfirmationSurvivesCleanupFailure();
  testReadinessBoundaries();
  await testSequentialHappyPathAndRequiredSigner();
  await testSimulationFailureBlocksWallet();
  await testExpiryBeforeBuildAndBlockhashExpiry();
  await testWalletRejectionAndMissingSigner();
  await testPartialCompletion();
  await testAdaptivePollingAndEarlyReceipt();
  await testHttpPolling();
  const abort = new AbortController();
  const cancelled = new FakeConnection();
  cancelled.getSignatureStatuses = async () => {
    abort.abort();
    return new Promise<never>(() => {});
  };
  const progress: MeteoraExecutionProgress[] = [];
  const interrupted = await createMeteoraExecutionController({
    connection: cancelled, confirmationSignal: abort.signal,
    pendingStorage: createMemoryMeteoraPendingStorage(),
  }).execute(request({ onProgress: update => progress.push(update) }));
  assert.equal(executionUpdate(progress.at(-1)!).state, 'submitted');
  assert.equal(normalizeExecutionResult(interrupted).state, 'submitted');
  assert.equal(executionUpdate({ ...progress.at(-1)!, stage: 'failed' }).state, 'submitted');
  assert.equal(normalizeExecutionResult({ ...interrupted, status: 'failed' }).state, 'submitted');
  assert.equal(interrupted.status, 'confirmation_unknown');
  assert.deepEqual(interrupted.signatures, ['signature-default']);
  await testExpiryAfterSubmissionRechecksHistory();
  await testHungStatusReadIsBounded();
  await testUnknownConfirmationNeverResendsAndCanRecover();
  await testDuplicateAndWalletScopeGuards();
  await testCrossControllerMutexAndPreparedPersistence();
  await testPreparedRecoveryUsesResourceReconciliation();
  await testLostHandoff();
  await testPersistenceFailureBlocksWalletPrompt();
  await testStartedMultiStepPlanContinuesPastPreviewExpiry();
  await testOnchainFailureAndSyncPending();
  await testWebExecutionRunsTheRealEngine();
  await testWebPendingStorageIsBrowserBacked();
  await testWebStorageWriteFailureBlocksWalletPrompt();
  console.log('Meteora mobile execution tests passed');
}

void main();
