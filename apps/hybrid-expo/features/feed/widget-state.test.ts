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
  assert.doesNotMatch(java.replace('case "wallets":', ''), /putString|priceUsd|wallet|\/swap/);
  assert.match(java, /setUseCaches\(false\)/);
});

test('Calendar taps keep the exact public occurrence only while both event and observation are current', () => {
  const now = Date.parse('2026-12-14T23:55:00Z');
  const eventId = 'backpack:economic:0123456789abcdef01234567';
  const day = '2026-12-15';
  const expires = Date.parse(day + 'T00:05:00Z');
  const source = { tab: 'Calendar', observed: String(now), expires: String(expires), eventId, day,
    wallet: 'secret', mint: '1'.repeat(32), path: '/swap', price: 42000 };
  assert.deepEqual(widgetTarget(source, now), { tab: 'Calendar', eventId, day });
  assert.deepEqual(widgetTarget(source, expires), { tab: 'Calendar' });
  for (const override of [
    { eventId: eventId + '&tab=Latest' }, { day: '2026-12-14' }, { day: '2026-12-32' },
    { observed: now + 1 }, { observed: now - 3_600_001 }, { observed: [now] },
    { expires: undefined }, { expires: 'bad' }, { expires: [expires] },
    ...['offline', 'stale', 'withdrawn', 'unavailable'].map(status => ({ status })),
  ]) assert.deepEqual(widgetTarget({ ...source, ...override }, now), { tab: 'Calendar' });
});

test('date-only releases keep their stated day through local midnight', () => {
  const expires = new Date(2026, 11, 14, 23, 59, 59, 999).getTime();
  const target = { tab: 'Calendar', day: '2026-12-14', eventId: 'backpack:earnings:0123456789abcdef01234567' };
  const source = { ...target, expires, observed: expires - 60_000 };
  assert.deepEqual(widgetTarget(source, expires - 1), target);
  assert.deepEqual(widgetTarget(source, expires + 1), { tab: 'Calendar' });
});

test('Expo registers one private Android widget receiver even when the plugin runs twice', async () => {
  const app = JSON.parse(readFileSync(join(__dirname, '../../app.json'), 'utf8')).expo;
  assert.ok(app.plugins.includes('./plugins/feed-widget'));
  const configure = require('../../plugins/feed-widget');
  const config = configure(configure(app));
  const application = { $: { 'android:name': '.MainApplication' }, receiver: [] };
  const mod = await config.mods.android.manifest({
    ...config, modRequest: {}, modResults: { manifest: { application: [application] } },
  });
  const receivers = mod.modResults.manifest.application[0].receiver;
  assert.equal(receivers.length, 1);
  assert.equal(receivers[0].$['android:name'], '.FeedWidget');
  assert.equal(receivers[0].$['android:exported'], 'false');
  assert.equal(receivers[0]['meta-data'][0].$['android:resource'], '@xml/feed_widget_info');
});

test('Activity widget routes by current public event only and drops old token-only payloads', () => {
  const now = 1797327593318;
  const input = { tab: 'Activity', observed: now, activityEventId: 'sectors_12345', mint: 'So11111111111111111111111111111111111111112', route: '/swap' };
  assert.deepEqual(widgetTarget(input, now), { tab: 'Activity', activityEventId: input.activityEventId });
  for (const changes of [{ observed: now - 3600001 }, { observed: now + 1 }, { activityEventId: undefined },
    { activityEventId: 'trade&tab=Swap' }, { activityEventId: ['trade'] }, { status: 'withdrawn' }])
    assert.deepEqual(widgetTarget({ ...input, ...changes }, now), { tab: 'Activity' });
});
