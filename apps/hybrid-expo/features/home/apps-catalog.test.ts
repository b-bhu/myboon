import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appGroups, catalog, launchApp } from './apps-catalog';

test('catalog is independent of wallet state and hides empty sections', () => {
  assert.deepEqual(appGroups().map(group => group.task), ['Trade', 'Predict', 'Earn']);
  assert.deepEqual(appGroups(entry => entry.id === 'spot').map(group => group.task), ['Trade']);
  // Both Feed destination surfaces use this exact cue for browse-only apps.
  assert.deepEqual(catalog.filter(entry => entry.purpose.includes('Read only')).map(entry => entry.id),
    ['orca', 'raydium', 'kamino']);
  assert.deepEqual(catalog.map(entry => entry.route), ['/spot', 'swap', '/markets/phoenix', '/markets/polymarket', '/markets/meteora', '/markets/orca', '/markets/raydium', '/markets/kamino']);
});

test('a failed navigation can be retried without launching another app', () => {
  const entry = catalog[0];
  assert.equal(launchApp(entry, () => { throw Error(); }), entry.id);
  const routes: string[] = [];
  assert.equal(launchApp(entry, route => routes.push(route)), null);
  assert.deepEqual(routes, ['/spot']);
});
