import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { widgetTarget } from './widget-state';

test('widget targets are public IDs only, with a tab fallback for expiry and missing data', () => {
  const updateId = '926c080d-627a-4574-9bc2-df9473a7a4fa';
  const source = { tab: 'Latest', observed: '1000', updateId, wallet: 'secret', price: 42000 };
  assert.deepEqual(widgetTarget(source, 2000), { tab: 'Latest', updateId });
  assert.deepEqual(widgetTarget(source, 100000000), { tab: 'Latest' });
  assert.deepEqual(widgetTarget({ ...source, status: 'withdrawn' }, 2000), { tab: 'Latest' });
  assert.deepEqual(widgetTarget({ ...source, tab: 'Activity', status: 'offline' }, 2000), { tab: 'Activity' });
  assert.deepEqual(widgetTarget({ tab: 'Calendar' }), { tab: 'Calendar' });
  assert.deepEqual(widgetTarget({ tab: 'Swap', path: '/swap' }), { tab: 'Latest' });
});

test('Android receiver isolates instances, deletes on removal and does not retain responses', () => {
  const java = readFileSync(join(__dirname, '../../plugins/FeedWidget.java'), 'utf8');
  assert.match(java, /putInt\("mode" \+ id, mode\)/);
  assert.match(java, /remove\("mode" \+ id\)/);
  assert.doesNotMatch(java, /putString|priceUsd|wallet|\/swap/);
  assert.match(java, /setUseCaches\(false\)/);
});
