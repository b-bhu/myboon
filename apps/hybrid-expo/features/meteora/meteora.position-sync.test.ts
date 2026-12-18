import assert from 'node:assert/strict';
import test from 'node:test';
import { createPositionSync } from './meteora.position-sync';

test('hide only the confirmed close across stale pool and wallet reads, including after navigation', () => {
  let time = 0;
  const sync = createPositionSync(() => time);
  const change = { wallet: 'wallet', pool: 'pool', address: 'a' };
  const rows = [{ address: 'a' }, { address: 'b' }];
  sync.confirmed({ ...change, state: 'closed' });
  assert.deepEqual(sync.reconcile('wallet', 'pool', rows), { visible: [rows[1]], pending: true });
  assert.equal(sync.reconcile('wallet', 'pool', [rows[1]!]).pending, false);
  assert.deepEqual(sync.reconcile('wallet', null, rows).visible, [rows[1]]);
  assert.equal(sync.reconcile('another', 'pool', rows).visible, rows);
  assert.equal(sync.reconcile('wallet', 'other', rows).visible, rows);
  time += 120_000;
  assert.equal(sync.reconcile('wallet', 'pool', rows).visible, rows);
});

test('an open waits for a real row and a subsequent close supersedes that expectation', () => {
  const sync = createPositionSync();
  const change = { wallet: 'w', pool: 'p', address: 'new' };
  sync.confirmed({ ...change, state: 'opened' });
  assert.deepEqual(sync.reconcile('w', 'p', []), { visible: [], pending: true });
  assert.equal(sync.reconcile('w', 'p', [{ address: 'new' }]).pending, false);
  sync.confirmed({ ...change, state: 'closed' });
  assert.deepEqual(sync.reconcile('w', 'p', []), { visible: [], pending: false });
});

test('confirmed close notifies detail once and preserves the signature', () => {
  const sync = createPositionSync();
  const signatures: (string | undefined)[] = [];
  const unsubscribe = sync.subscribe(change => signatures.push(change.signature));
  const close = { wallet: 'w', pool: 'p', address: 'x', state: 'closed' as const, signature: 'confirmed' };
  sync.confirmed(close);
  unsubscribe();
  sync.confirmed(close);
  assert.deepEqual(signatures, ['confirmed']);
});
