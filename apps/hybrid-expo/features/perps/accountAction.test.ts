import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './profile/fixtures';
import { accountAction } from './accountAction';

test('Phoenix registration, activation, reconciliation and restricted states', () => {
  const a = fixture('A');
  assert.equal(accountAction(a), 'Trade');
  assert.equal(accountAction({ ...a, status: 'restricted' }), 'Trading restricted');
  assert.equal(accountAction({ ...a, status: 'unregistered', accounts: undefined }), 'Open Phoenix account');
  assert.equal(
    accountAction({ ...a, status: 'activation_required', accounts: undefined }),
    'Activate Phoenix account',
  );
  assert.equal(
    accountAction({ ...a, status: 'unregistered', pending: { kind: 'standard', expiry: 100 } }),
    'Check registration status',
  );
});

test('deposit only for a verified empty portfolio, never based on free margin alone', () => {
  const a = fixture('A'),
    cross = a.accounts!.find((c) => c.subaccountIndex === 0)!;
  const empty = {
    ...cross,
    depositedUsdc: 0,
    availableMarginUsd: 0,
    withdrawableUsdc: 0,
    positions: [],
    orders: [],
    triggers: [],
  };
  const zero = { ...a, equityUsd: 0, accounts: [empty] };
  assert.equal(accountAction(zero), 'Deposit to trade');
  for (const patch of [
    { depositedUsdc: 1 },
    { depositedUsdc: undefined },
    { positions: cross.positions },
    { orders: cross.orders },
    { triggers: cross.triggers },
  ]) {
    assert.equal(accountAction({ ...zero, accounts: [{ ...empty, ...patch }] }), 'Trade');
  }
  assert.equal(accountAction({ ...zero, equityUsd: null }), 'Trade');
  assert.equal(accountAction({ ...zero, accounts: [empty, a.accounts![0]] }), 'Trade');
});
