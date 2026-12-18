import assert from 'node:assert/strict';
import test from 'node:test';
import type { PositionLedgerEvent } from '@myboon/shared/meteora';
import { createPositionHistory, performanceInput, performanceStatus, type PositionReference } from './meteora-performance';

const ref: PositionReference = { wallet: 'wallet1', pool: 'pool', address: 'position', state: 'opened' };
const closed: PositionReference = { ...ref, state: 'closed', signature: 'confirmed' };
const store = () => {
  const map = new Map<string, string>();
  return {
    map, async getItem(key: string) { return map.get(key) ?? null; },
    async setItem(key: string, value: string) { map.set(key, value); },
  };
};

test('wallet isolation and restart retain only confirmed references and close signature', async () => {
  const storage = store();
  const history = createPositionHistory(storage);
  await history.record({ ...ref, signature: 'open-signature', balance: 42 } as PositionReference);
  assert.deepEqual(await createPositionHistory(storage).list(ref.wallet), [ref]);
  assert.deepEqual(await history.list('wallet2'), []);
  await history.record({ ...ref, state: 'closed' });
  assert.deepEqual(await history.list(ref.wallet), [ref]);
  await Promise.all([history.record(closed), history.record(ref)]);
  assert.deepEqual(await createPositionHistory(storage).list(ref.wallet), [closed]);
  storage.map.clear();
  assert.deepEqual(await history.list(ref.wallet), []);
});

test('missing and delayed history cannot invent a close or complete the provider record', () => {
  assert.equal(performanceStatus(ref, [], false), 'Status unavailable');
  assert.equal(performanceStatus(ref, [], true), 'Open');
  assert.equal(performanceStatus(closed, [], false), 'Closed');
  const delayed = performanceInput(closed, { coverage: 'complete', events: [] }, [], undefined, undefined, 500);
  assert.equal(delayed.coverage, 'partial');
  assert.equal(delayed.remaining?.principalUsd, '0');
  const event = { walletAddress: ref.wallet, poolAddress: ref.pool, positionAddress: ref.address,
    eventType: 'close', signature: closed.signature } as PositionLedgerEvent;
  assert.equal(performanceStatus(ref, [event], false), 'Closed');
  assert.equal(performanceStatus({ ...ref, wallet: 'wallet2' }, [event], false), 'Status unavailable');
});

test('a historical mark comes only from the actual event time and matching owner', () => {
  const event = {
    walletAddress: ref.wallet, poolAddress: ref.pool, positionAddress: ref.address,
    eventType: 'add', amountX: '2', amountXUsd: '10', blockTime: 100,
  } as PositionLedgerEvent;
  const ledger = { coverage: 'unknown' as const, events: [event, { ...event, blockTime: 200, walletAddress: 'other' }] };
  const input = performanceInput(ref, ledger, [], undefined, ['X', 'Y'], 400);
  assert.deepEqual(input.marks, [{ mint: 'X', usd: '5', blockTime: 100 }]);
  assert.equal(input.remaining, null);
});

import { verifiedCoverage } from './meteora-performance';
test('bounded corroboration requires the creation and every intervening successful signature', () => {
  const ledger = { events: ['create', 'claim'].map(signature => ({ signature } as PositionLedgerEvent)),
    coverage: 'unknown' as const };
  assert.equal(verifiedCoverage(ledger, ['claim', 'create'], 'create'), 'complete');
  assert.equal(verifiedCoverage(ledger, ['claim', 'add', 'create'], 'create'), 'partial');
  assert.equal(verifiedCoverage(ledger, ['claim'], 'create'), 'unknown');
  assert.equal(verifiedCoverage(ledger, null, 'create'), 'unknown');
  assert.equal(verifiedCoverage(ledger, ['claim', 'create'], null), 'unknown');
  assert.equal(verifiedCoverage({ ...ledger, coverage: 'partial' }, ['claim', 'create'], 'create'), 'partial');
});
