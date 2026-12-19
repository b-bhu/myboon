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

const amounts = (x: string, y = '0', totalUsd = 5) => ({
  x: { amount: x, usd: totalUsd }, y: { amount: y, usd: 0 }, totalUsd,
});
const before = {
  address: 'a', poolAddress: 'p', poolName: 'pool', lowerBinId: 1, upperBinId: 2,
  minPrice: null, maxPrice: null, outOfRange: false, pnlUsd: null, pnlPct: null,
  feeTvl24hPct: null, poolUnclaimedFeesUsd: null,
  balances: amounts('1'), unclaimedFees: amounts('0.001'),
};

test('cached amounts and price-only updates stay pending until the intended token movement', () => {
  const other = { ...before, address: 'b' };
  for (const option of ['add', 'remove', 'claim'] as const) {
    const sync = createPositionSync();
    sync.managed('w', before, option);
    const old = { ...before, balances: amounts('1.000', '0', 7) };
    const fresh = { ...before, ...(
      option === 'claim' ? { unclaimedFees: amounts('0') } :
        { balances: amounts(option === 'add' ? '1.00000000000000001' : '0') }
    ) };
    for (const row of [old, { ...fresh, lowerBinId: 2 }, { ...old, balances: undefined }]) {
      const visible = option === 'claim' ? [{ ...row, unclaimedFees: undefined }, other] : [other];
      assert.deepEqual(sync.reconcile('w', null, [row, other]), { visible, pending: true, updating: true });
    }
    assert.equal(sync.reconcile('w', null, []).pending, true);
    assert.equal(sync.reconcile('w', null, [{ ...fresh, poolAddress: 'other' }]).pending, true);
    assert.equal(sync.reconcile('another', null, [old]).pending, false);
    assert.equal(sync.reconcile('w', 'p', [fresh]).pending, false);
    assert.equal(sync.reconcile('w', null, [fresh]).pending, false);
    assert.equal(sync.reconcile('w', null, [old]).pending, true);
  }
});

test('a swap in the active bin must not acknowledge a deposit or 25% withdrawal', () => {
  const sync = createPositionSync();
  const initial = { ...before, activePrice: 59.99, balances: amounts('0.00572061', '0.777787', 1.12) };
  const swap = { ...initial, balances: amounts('0.00572066', '0.777786', 1.12) };
  sync.managed('w', initial, 'remove', 'sig', { x: '0.001440499', y: '0.194438' });
  assert.equal(sync.reconcile('w', null, [swap]).pending, true);
  const withdrawn = { ...initial, balances: amounts('0.004321536', '0.583315', 0.84) };
  assert.equal(sync.reconcile('w', null, [withdrawn]).pending, false);
  sync.managed('w', initial, 'add', 'sig2', { x: '0', y: '0.5' });
  assert.equal(sync.reconcile('w', null, [swap]).pending, true);
  const deposited = { ...initial, balances: amounts('0.00570', '1.279', 1.62) };
  assert.equal(sync.reconcile('w', null, [deposited]).pending, false);
});

test('fees can be earned and claimed between two zero-fee portfolio reads', () => {
  const sync = createPositionSync();
  const zero = { ...before, unclaimedFees: amounts('0.000000000', '0', 0) };
  sync.managed('w', zero, 'claim');
  assert.deepEqual(sync.reconcile('w', null, [zero]), { visible: [zero], pending: false });
  const lagging = sync.reconcile('w', null, [before]);
  assert.equal(lagging.visible[0]?.balances, before.balances);
  assert.equal(lagging.visible[0]?.unclaimedFees, undefined);
  assert.equal(lagging.pending, true);
});

test('close supersedes pending add and suppresses only the matching receipt warning', () => {
  const sync = createPositionSync();
  sync.managed('w', before, 'add');
  sync.managed('w', before, 'close', 'sig');
  assert.ok(sync.wasClosed('w', 'p', 'a'));
  assert.ok(sync.wasClosed('w', 'p'));
  assert.ok(!sync.wasClosed('w'));
  assert.ok(!sync.wasClosed('w', 'p', ''));
  assert.ok(!sync.wasClosed('w', 'other', 'a'));
  assert.ok(!sync.wasClosed('other', 'p', 'a'));
  assert.ok(!sync.wasClosed('w', 'p', 'other'));
  assert.deepEqual(sync.reconcile('w', null, [before]), { visible: [], pending: true });
  assert.deepEqual(sync.reconcile('w', null, []), { visible: [], pending: false });
});
