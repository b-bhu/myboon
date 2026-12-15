import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertRoute, defaults, togglePreference } from './alerts';

test('category choices stay independent and a Story follows only the chosen slug', () => {
  const story = togglePreference(defaults, 'bitcoin');
  assert.deepEqual(story, { activity: false, stories: true, entities: ['bitcoin'] });
  const activity = togglePreference(story);
  assert.deepEqual(togglePreference(activity, 'bitcoin'), { ...defaults, activity: true });
  assert.equal(defaults.stories, false);
});

test('notification data carries typed public identifiers only', () => {
  assert.equal(alertRoute({ kind: 'story', slug: 'bitcoin' }), '/story/bitcoin');
  assert.equal(alertRoute({ kind: 'story', slug: '/swap' }), '/feed');
  assert.equal(alertRoute({ kind: 'swap', token: 'invalid' }), '/feed');
  const target = { kind: 'calendar', eventId: 'backpack:economic:' + 'a'.repeat(24), day: '2026-12-12' };
  assert.deepEqual(alertRoute(target), { pathname: '/feed', params: { eventId: target.eventId, day: target.day, tab: 'Calendar' } });
});

test('price taps resolve only reviewed public assets', () => {
  assert.equal(alertRoute({ kind: 'price', asset: 'BTC', route: '/swap' }), '/story/bitcoin');
  assert.equal(alertRoute({ kind: 'price', asset: 'SOL' }), '/story/solana');
  assert.equal(alertRoute({ kind: 'price', asset: '../wallet' }), '/feed');
});

test('Activity notifications bind the exact event and ignore arbitrary navigation fields', () => {
  const mint = 'So11111111111111111111111111111111111111112';
  const data = { kind: 'activity', activityEventId: 'trade-1', mint, tab: 'Swap', url: '/wallet', private: 'secret' };
  assert.deepEqual(alertRoute(data), { pathname: '/feed', params: { tab: 'Activity', activityEventId: 'trade-1', mint } });
  for (const overrides of [{ activityEventId: undefined }, { activityEventId: '../swap' }, { mint: 'A'.repeat(32) }])
    assert.deepEqual(alertRoute({ ...data, ...overrides }), { pathname: '/feed', params: { tab: 'Activity' } });
  assert.equal(alertRoute({ kind: 'latest', updateId: '-'.repeat(36) }), '/feed');
  assert.equal(alertRoute({ kind: 'calendar', day: '2026-02-31', eventId: 'backpack:economic:' + 'a'.repeat(24) }), '/feed');
});
