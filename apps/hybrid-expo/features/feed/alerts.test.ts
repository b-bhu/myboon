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
