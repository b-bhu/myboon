import test from 'node:test';
import assert from 'node:assert/strict';

// Node runs each test file in its own process. Set the build profile before
// loading the same policy, launcher, Feed and Move modules used by the app.
process.env.EXPO_PUBLIC_RELEASE_1 = '1';

test('release discovery excludes hidden venues, including saved pins and stale launch callbacks', async () => {
  const { appGroups, launchApp, catalog } = await import('../home/apps-catalog');
  const { readPreferences, comparePools, marketOrder, launcherOrder, changePin } = await import('../home/shortcuts/preferences');
  const visible = ['meteora', 'phoenix', 'polymarket', 'spot', 'swap'];
  assert.deepEqual(appGroups().flatMap(group => group.entries.map(app => app.id)).sort(), visible);
  assert.deepEqual([...launcherOrder].sort(), visible);
  assert.deepEqual([...marketOrder].sort(), visible);
  const pins = { orca: [{ id: 'orca:pool', label: 'old' }] };
  const prefs = readPreferences(JSON.stringify({ comparePools: true, pins }));
  assert.equal(comparePools(prefs), false);
  const changed = changePin(prefs, 'spot', { options: [], defaults: [] }, 'spot:test');
  assert.deepEqual(changed.pins.orca, pins.orca);
  assert.equal(changed.comparePools, true);
  for (const id of ['orca', 'raydium', 'kamino']) {
    const calls: string[] = [];
    assert.equal(launchApp(catalog.find(app => app.id === id)!, route => calls.push(route)), id);
    assert.deepEqual(calls, []);
  }
});

test('release blocks new exposure while retaining existing positions, exits and Wallet sources', async () => {
  const { canExecutePosition, requireEntry, availability } = await import('../../lib/app-availability');
  const { moveDestinations, moveSourcesFrom, planMove } = await import('../wallet/move/move-plan');
  const { applyMovePrefill } = await import('../wallet/move-prefill');
  const { tokenTradeRoutes } = await import('./takeAction.routes');
  for (const id of ['phoenix', 'polymarket', 'meteora', 'swap', 'unknown']) {
    assert.throws(() => requireEntry(id), /unavailable/);
  }
  assert.equal(availability('orca', false), 'discovery');
  assert.equal(availability('unknown', false), 'hidden');
  assert.equal(availability('spot', true), 'enabled');
  for (const kind of ['create_position', 'add_liquidity', 'zap_in', 'unknown']) assert.equal(canExecutePosition(kind), false);
  for (const kind of ['claim', 'remove_liquidity', 'close_position']) assert.equal(canExecutePosition(kind), true);
  const token = { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC',
    name: 'USDC', decimals: 6, balanceAtomic: '5000000', usdValue: 5 };
  assert.deepEqual(tokenTradeRoutes(token).map(r => r.label), ['Spot']);
  const cash = { kind: 'token', token } as const;
  const values = { amountUi: 1, amountUsd: 1, fromBalanceUi: 5, solBalanceUi: 1 };
  assert.deepEqual(moveDestinations([token]).map(option => option.id), [token.address]);
  for (const app of ['phoenix', 'polymarket'] as const) {
    const place = { kind: 'app', app } as const;
    assert.equal(applyMovePrefill({ to: app }).to, null);
    assert.deepEqual(applyMovePrefill({ from: app }).from?.place, place);
    assert.ok(moveSourcesFrom(null, []).some(row => row.id === app));
    assert.equal(planMove({ ...values, from: cash, to: place }).ok, false);
    const exit = planMove({ ...values, from: place, to: cash });
    assert.ok(exit.ok);
    assert.deepEqual(exit.steps.map(step => step.kind), ['withdraw']);
  }
});
