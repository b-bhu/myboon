import assert from 'node:assert/strict';
import {
  createMemoryMeteoraPendingStorage,
  createMeteoraPendingStore,
  parseMeteoraPendingExecution,
  isPositionSyncOnly,
  type MeteoraPendingExecution,
} from './meteora.pending';

function pending(
  intentId: string,
  walletAddress = 'wallet-a',
  network: MeteoraPendingExecution['network'] = 'mainnet-beta',
): MeteoraPendingExecution {
  return {
    version: 1,
    intentId,
    planId: 'plan-1',
    previewId: 'preview-1',
    walletAddress,
    network,
    poolAddress: 'pool-a',
    action: 'create_position',
    resourceAddress: 'position-a',
    status: 'submitted',
    totalSteps: 1,
    steps: [{
      index: 0,
      signature: 'signature-a',
      blockhash: 'blockhash-a',
      lastValidBlockHeight: 100,
      status: 'submitted',
      submittedAt: 1,
      confirmedAt: null,
      explorerUrl: 'https://explorer.solana.com/tx/signature-a',
      errorCode: null,
    }],
    createdAt: 1,
    updatedAt: 1,
    expiresAt: 30_000,
    preparedBlockhash: null,
    preparedLastValidBlockHeight: null,
  };
}

async function testStoreRoundTripAndScope(): Promise<void> {
  const storage = createMemoryMeteoraPendingStorage();
  const store = createMeteoraPendingStore(storage);
  await Promise.all([
    store.save(pending('intent-mainnet')),
    createMeteoraPendingStore(storage).save(pending('intent-devnet', 'wallet-a', 'devnet')),
  ]);
  await store.save(pending('intent-other-wallet', 'wallet-b'));

  assert.equal((await store.get(pending('intent-mainnet')))?.intentId, 'intent-mainnet');
  assert.equal(await store.findActive('WALLET-A', 'mainnet-beta'), null);
  const active = await store.findActive('wallet-a', 'mainnet-beta');
  assert.equal(active?.intentId, 'intent-mainnet');
  assert.equal((await store.findActive('wallet-a', 'devnet'))?.intentId, 'intent-devnet');
  assert.equal((await store.findActive('wallet-c', 'mainnet-beta')), null);

  await store.remove(pending('intent-mainnet'));
  assert.equal(await store.get(pending('intent-mainnet')), null);
  assert.deepEqual(await store.list('wallet-a', 'mainnet-beta'), []);
  assert.equal((await store.list('wallet-b', 'mainnet-beta'))[0].intentId, 'intent-other-wallet');
}

async function testOnlyPublicMetadataPersists(): Promise<void> {
  const values = new Map<string, string>();
  const storage = {
    async getItem(key: string) {
      return values.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      values.set(key, value);
    },
    async removeItem(key: string) {
      values.delete(key);
    },
  };
  const store = createMeteoraPendingStore(storage);
  const unsafe = {
    ...pending('intent-safe'),
    secretKey: [1, 2, 3],
    serializedTransaction: 'must-not-persist',
  } as MeteoraPendingExecution;
  await store.save(unsafe);

  const serialized = [...values.values()].join('\n');
  assert.equal(serialized.includes('secretKey'), false);
  assert.equal(serialized.includes('serializedTransaction'), false);
  assert.equal(serialized.includes('signature-a'), true);
}

function testParserBoundaries(): void {
  assert.equal(parseMeteoraPendingExecution(null), null);
  assert.equal(parseMeteoraPendingExecution({}), null);
  assert.equal(parseMeteoraPendingExecution({ ...pending('bad-total'), totalSteps: 0 }), null);
  assert.equal(parseMeteoraPendingExecution({
    ...pending('bad-step'),
    steps: [{ ...pending('x').steps[0], lastValidBlockHeight: 1.5 }],
  }), null);
  assert.equal(parseMeteoraPendingExecution(pending('valid'))?.intentId, 'valid');
  assert.equal(parseMeteoraPendingExecution({
    ...pending('prepared'),
    status: 'prepared',
    steps: [],
  })?.status, 'prepared');
}

async function testMigrationAndIsolation() {
  const storage = createMemoryMeteoraPendingStorage();
  const legacy = '@myboon/meteora/pending/v1/';
  const prefix = '@myboon/meteora/pending/v2/mainnet-beta/';
  const first = pending('first');
  const other = pending('other', 'wallet-b');
  const failed = { ...pending('failed'), status: 'onchain_failed' as const };
  await storage.setItem(legacy + 'index', JSON.stringify(['first', 'removed', 'other', 'failed']));
  for (const entry of [first, other, failed]) {
    await storage.setItem(legacy + 'item/' + entry.intentId, JSON.stringify(entry));
  }
  const interrupted = createMeteoraPendingStore({ ...storage, removeItem: async () => { throw new Error('interrupted'); } });
  await assert.rejects(interrupted.list('wallet-a', 'mainnet-beta'), /interrupted/);
  const store = createMeteoraPendingStore(storage);
  assert.deepEqual(await store.list('wallet-a', 'mainnet-beta'), [first]);
  assert.equal(await storage.getItem(legacy + 'index'), null);
  assert.deepEqual(await store.get(other), other);
  await storage.setItem(prefix + 'wallet-b', '{');
  await assert.rejects(store.get(other), /Check wallet activity/);
  assert.deepEqual(await store.get(first), first);
  await store.save({ ...first, status: 'onchain_failed' });
  assert.equal(await store.get(first), null);
}

async function testUnresolvedHandoffsTakePriority() {
  const store = createMeteoraPendingStore();
  const receipt = pending('confirmed');
  receipt.status = 'confirmed_syncing';
  receipt.updatedAt = 999;
  receipt.steps[0].status = 'confirmed';
  const uncertain = pending('uncertain');
  uncertain.status = 'confirmation_unknown';
  assert.equal(isPositionSyncOnly(receipt), true);
  assert.equal(isPositionSyncOnly({ ...receipt, resourceAddress: null }), false);
  assert.equal(isPositionSyncOnly({ ...receipt, totalSteps: 2 }), false);
  assert.equal(isPositionSyncOnly({ ...receipt, steps: [receipt.steps[0], receipt.steps[0]], totalSteps: 2 }), false);
  assert.equal(isPositionSyncOnly({ ...receipt, steps: uncertain.steps }), false);
  await Promise.all([store.save(uncertain), store.save(receipt)]);
  assert.deepEqual(await store.findActive('wallet-a', 'mainnet-beta'), uncertain);
  await store.remove(uncertain);
  assert.deepEqual(await store.findActive('wallet-a', 'mainnet-beta'), receipt);
}

async function main(): Promise<void> {
  await testUnresolvedHandoffsTakePriority();
  await testMigrationAndIsolation();
  await testStoreRoundTripAndScope();
  for (const suffix of ['index', 'item/intent']) {
    const storage = createMemoryMeteoraPendingStorage();
    const store = createMeteoraPendingStore(storage);
    await storage.setItem('@myboon/meteora/pending/v1/index', JSON.stringify(['intent']));
    await storage.setItem('@myboon/meteora/pending/v1/' + suffix, '{');
    await assert.rejects(store.findActive('wallet-a', 'mainnet-beta'), /Check wallet activity/);
  }
  await testOnlyPublicMetadataPersists();
  testParserBoundaries();
  console.log('Meteora pending metadata tests passed');
}

void main();
