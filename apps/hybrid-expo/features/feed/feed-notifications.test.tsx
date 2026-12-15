import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as alerts from './alerts';
import * as reminders from './event-reminders';
import type { CalendarEvent } from './calendar.types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const source = readFileSync(new URL('./components/feed-notifications.android.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
} });

const story = { slug: 'google', name: 'Google' };
const accountKey = 'alerts.v1.alice';
const installationKey = 'feed.installation';
const recordKey = 'alerts.v2.device-identifier';
const saved = { stories: true, activity: false, entities: ['google'] };

async function fixture(target: Partial<typeof story>, delivery: unknown, prefs?: typeof saved, granted = true) {
  const calls: string[] = [];
  const store = new Map([['feed.installation', 'device-identifier']]);
  if (prefs) store.set(recordKey, JSON.stringify({ owner: accountKey, prefs }));
  const state = { resume: () => {}, fail: '', body: {}, delivery, ok: true, granted, user: 'alice', message: '', confirm: () => {} };
  const mocks: Record<string, unknown> = {
    react: React,
    'expo-crypto': { randomUUID: () => 'device-identifier' },
    'react-native': {
      AppState: { addEventListener: (_: string, fn: (status: string) => void) => {
        state.resume = () => fn('active');
        return { remove() {} };
      } },
      Text: 'Text', View: 'View', Pressable: 'Pressable', StyleSheet: { create: Object },
      Alert: { alert: (_: string, message: string, buttons: { onPress: () => void }[]) => {
        state.message = message;
        state.confirm = buttons[1].onPress;
      } },
    },
    'expo-notifications': {
      AndroidImportance: { DEFAULT: 3 },
      setNotificationChannelAsync: async () => calls.push('channel'),
      getPermissionsAsync: async () => {
        calls.push('check permission');
        return { granted: state.granted, canAskAgain: true };
      },
      requestPermissionsAsync: async () => { calls.push('prompt'); return { granted: false }; },
      getExpoPushTokenAsync: async () => { calls.push('token'); return { data: 'secret' }; },
    },
    '@react-native-async-storage/async-storage': { default: {
      getItem: async (key: string) => store.get(key),
      removeItem: async (key: string) => store.delete(key),
      setItem: async (key: string, value: string) => {
        if (state.fail === key || (state.fail === 'commit' && JSON.parse(value).prefs)) throw new Error();
        store.set(key, value);
      },
    } },
    '@privy-io/expo': { usePrivy: () => ({
      user: { id: state.user }, getAccessToken: async () => { calls.push('auth'); return 'auth'; },
    }) },
    '@/lib/api': {
      resolveApiBaseUrl: () => '',
      fetchWithTimeout: async (url: string, options?: RequestInit) => {
        calls.push((options?.method ?? 'GET') + ' ' + url);
        if (options) {
          const body = JSON.parse(String(options.body));
          state.body = body;
          assert.equal(body.installation, store.get(installationKey));
          if (state.fail === 'network') throw new Error();
          const ok = state.ok && state.fail !== 'reject';
          return { ok, status: ok ? options.method === 'DELETE' ? 204 : 200 : 401,
            json: async () => state.fail === 'response' ? alerts.defaults : body };
        }
        return { ok: state.ok, json: async () => ({ delivery: state.delivery }) };
      },
    },
    '../event-reminders': { reminderQueue: () => ({}) },
    '../alerts': alerts, '../feed-design': { FEED_TOKENS: { colors: {} } },
  };
  const exports = {} as { AlertSettings: React.ComponentType<{ slug?: string; name?: string }> };
  runInNewContext(outputText, { React, exports, require: (name: string) => mocks[name] });
  let tree!: ReactTestRenderer;
  const render = () => React.createElement(exports.AlertSettings, target);
  await act(async () => { tree = create(render()); });
  return {
    state, calls, store, view: () => JSON.stringify(tree.toJSON()),
    rerender: () => act(async () => tree.update(render())),
    press: () => act(async () => { tree.root.findByProps({ accessibilityRole: 'button' }).props.onPress(); }),
    confirm: () => act(async () => state.confirm()),
  };
}

const check = 'GET /notifications/capabilities';
test('unavailable alerts leave Story empty and explain the state in the bell without setup', async () => {
  const detail = await fixture(story, false);
  const bell = await fixture({}, false);
  assert.equal(detail.view(), 'null');
  assert.match(bell.view(), /Alerts are unavailable/);
  assert.doesNotMatch(bell.view(), /Notify me/);
  assert.deepEqual(detail.calls, [check]);
  assert.deepEqual(bell.calls, [check]);
});

test('malformed capability fails closed and retry only checks delivery', async () => {
  const f = await fixture({}, 'true');
  assert.match(f.view(), /Retry/);
  assert.doesNotMatch(f.view(), /Notify me/);
  f.state.delivery = true;
  await f.press();
  assert.match(f.view(), /Open a story/);
  assert.match(f.view(), /Notify me about unusual market activity/);
  assert.deepEqual(f.calls, [check, check]);
});

test('Story consent names the topic and rechecks delivery before auth or permission', async () => {
  const f = await fixture(story, true);
  assert.match(f.view(), /Notify me about new Google updates/);
  await f.press();
  assert.match(f.state.message, /this device about new Google updates/);
  assert.deepEqual(f.calls, [check]);
  f.state.delivery = false;
  await f.confirm();
  assert.deepEqual(f.calls, [check, check]);
  assert.doesNotMatch(f.view(), /Notify me/);
});

test('denial never registers, and successful opt-in stores only user preferences', async () => {
  const f = await fixture(story, true);
  f.state.granted = false;
  await f.press();
  await f.confirm();
  assert.deepEqual(f.calls, [check, check, 'auth', 'channel', 'check permission', 'prompt']);
  assert.equal(f.store.has(recordKey), false);
  f.state.granted = true;
  await f.press();
  await f.confirm();
  assert.deepEqual(f.calls.slice(-3), ['token', 'PUT /notifications/preferences', 'check permission']);
  assert.deepEqual(JSON.parse(f.store.get(recordKey)!).prefs, saved);
  assert.match(f.view(), /Stop (all Feed )?alerts/);
  f.state.user = 'bob';
  await f.rerender();
  assert.match(f.view(), /Notify me/);
});

test('last opt-out remains available without delivery or permission', async () => {
  const f = await fixture(story, false, saved);
  assert.match(f.view(), /Stop (all Feed )?alerts/);
  assert.deepEqual(f.calls, [check]);
  await f.press();
  assert.deepEqual(f.calls, [check, 'auth', 'DELETE /notifications/preferences']);
  assert.deepEqual(JSON.parse(f.store.get(recordKey)!).prefs, alerts.defaults);
});

test('rejected removal keeps the saved alert visible for another attempt', async () => {
  const f = await fixture(story, false, saved);
  f.state.ok = false;
  await f.press();
  assert.match(f.view(), /Could not save/);
  assert.match(f.view(), /Stop (all Feed )?alerts/);
  assert.deepEqual(JSON.parse(f.store.get(recordKey)!).prefs, saved);
});

test('partial opt-out never asks for permission and preserves other alerts when permission returns', async () => {
  const f = await fixture({}, true, { ...saved, activity: true }, false);
  assert.match(f.view(), /Notifications are off in Android settings/);
  assert.deepEqual(f.calls, [check, 'check permission']);
  assert.match(f.view(), /Stop all Feed alerts/);
  f.state.granted = true;
  await act(async () => f.state.resume());
  assert.match(f.view(), /Stop alerts for unusual market activity/);
  await f.press();
  assert.deepEqual(JSON.parse(f.store.get(recordKey)!).prefs, saved);
  assert.equal(f.calls.includes('prompt'), false);
});

test('revocation on resume offers device-wide removal without a token or a prompt', async () => {
  const f = await fixture({}, true, { ...saved, activity: true });
  f.state.granted = false;
  await act(async () => f.state.resume());
  assert.match(f.view(), /Stop all Feed alerts/);
  assert.doesNotMatch(f.view(), /Stop alerts for unusual/);
  await f.press();
  assert.deepEqual(f.state.body, { installation: 'device-identifier' });
  assert.deepEqual(f.calls.slice(-2), ['auth', 'DELETE /notifications/preferences']);
});

test('installation and recovery record must be durable before PUT', async () => {
  for (const key of [installationKey, recordKey]) {
    const f = await fixture(story, true);
    f.store.delete(installationKey);
    f.state.fail = key;
    await f.press();
    await f.confirm();
    assert.match(f.view(), /Could not save/);
    assert.equal(f.calls.includes('PUT /notifications/preferences'), false);
  }
});

test('unconfirmed saves survive resume and allow deletion without claiming success', async () => {
  for (const fail of ['commit', 'network', 'response']) {
    const f = await fixture(story, true);
    f.state.fail = fail;
    await f.press();
    await f.confirm();
    assert.match(f.view(), /Could not save/);
    assert.doesNotMatch(f.view(), /Stop alerts for/);
    assert.doesNotMatch(f.store.get(recordKey)!, /secret/);
    f.state.fail = '';
    await act(async () => f.state.resume());
    assert.match(f.view(), /Could not confirm/);
    await f.press();
    assert.equal(f.calls.at(-1), 'DELETE /notifications/preferences');
    assert.deepEqual(JSON.parse(f.store.get(recordKey)!).prefs, alerts.defaults);
  }
});

test('repeated confirmation writes once, and rejection never becomes saved consent', async () => {
  const f = await fixture(story, true);
  await f.press();
  f.state.fail = 'reject';
  await act(async () => { f.state.confirm(); f.state.confirm(); });
  assert.equal(f.calls.filter(call => call.startsWith('PUT')).length, 1);
  assert.doesNotMatch(f.view(), /Stop/);
  assert.equal(f.store.has(recordKey), false);
});

test('stale account confirmation cannot register and switching devices ignores old saves', async () => {
  const f = await fixture(story, true);
  await f.press();
  f.state.user = 'bob';
  await f.rerender();
  await f.confirm();
  assert.equal(f.calls.includes('auth'), false);
  await f.press();
  await f.confirm();
  assert.match(f.view(), /Stop alerts/);
  f.store.set(installationKey, 'replacement-device');
  await act(async () => f.state.resume());
  assert.match(f.view(), /Notify me/);
});

const occurrence = {
  type: 'economic', title: 'Inflation', date: '2099-11-01', country: 'US', timePrecision: 'time',
  id: 'backpack:economic:' + 'a'.repeat(24), startsAt: '2099-11-01T23:59:00Z',
} as CalendarEvent;

type Request = { identifier: string; content: { data: reminders.Reminder }; trigger: { date: Date } };
type Response = { notification: { date: number; request: {
  identifier: string; content: { data: unknown };
} } };
async function calendarFixture() {
  const requests = new Map<string, Request>();
  const routes: unknown[] = [];
  const state = { granted: false, fail: '', prompts: 0, message: '', confirm: () => {},
    ready: false, onReady: () => {}, cold: null as Response | null, warm: (_: Response) => {}, resume: () => {} };
  const router = { push: (route: unknown) => routes.push(route) };
  const mocks: Record<string, unknown> = {
    react: React, '../event-reminders': reminders, '../alerts': alerts,
    '../feed-design': { FEED_TOKENS: { colors: {} } }, 'expo-router': {
      useRouter: () => router,
      useNavigationContainerRef: () => ({
        isReady: () => state.ready,
        addListener: (event: string, callback: () => void) => {
          assert.equal(event, 'ready');
          state.onReady = callback;
          return () => {};
        },
      }),
    },
    'react-native': {
      Text: 'Text', View: 'View', Pressable: 'Pressable', StyleSheet: { create: Object },
      Alert: { alert: (_: string, message: string, buttons: { onPress: () => void }[]) => {
        state.message = message;
        state.confirm = buttons[1].onPress;
      } },
      AppState: { addEventListener: (_: string, fn: (status: string) => void) => {
        state.resume = () => fn('active');
        return { remove() {} };
      } },
    },
    'expo-notifications': {
      AndroidImportance: { DEFAULT: 3 }, SchedulableTriggerInputTypes: { DATE: 'date' },
      setNotificationChannelAsync: async () => {},
      getPermissionsAsync: async () => ({ granted: state.granted, canAskAgain: true }),
      requestPermissionsAsync: async () => { state.prompts++; return { granted: false }; },
      getAllScheduledNotificationsAsync: async () => {
        if (state.fail === 'list') throw new Error();
        return [...requests.values()];
      },
      scheduleNotificationAsync: async (request: Request) => {
        if (state.fail === 'add') throw new Error();
        requests.set(request.identifier, request);
      },
      cancelScheduledNotificationAsync: async (id: string) => {
        if (state.fail === 'remove') throw new Error();
        requests.delete(id);
      },
      setNotificationHandler() {},
      getLastNotificationResponse: () => state.cold,
      clearLastNotificationResponse: () => { state.cold = null; },
      addNotificationResponseReceivedListener(fn: typeof state.warm) {
        state.warm = fn;
        return { remove() {} };
      },
    },
  };
  const exports = {} as typeof import('./components/feed-notifications.android');
  runInNewContext(outputText, { React, exports, require: (name: string) => mocks[name] });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(exports.ReminderButton, { event: occurrence })); });
  return {
    state, requests, routes, view: () => JSON.stringify(tree.toJSON()),
    press: (accessibilityLabel: string) => act(async () => { tree.root.findByProps({ accessibilityLabel }).props.onPress(); }),
    confirm: () => act(async () => state.confirm()),
    listen: () => act(async () => tree.update(React.createElement(exports.NotificationListener))),
  };
}

test('Android asks only after local-time confirmation and shows actual state through denial and scheduler failures', async () => {
  const f = await calendarFixture();
  await f.press('Remind me');
  assert.ok(f.state.message.includes(new Date(occurrence.startsAt!).toLocaleString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  })));
  assert.equal(f.state.prompts, 0);
  await f.confirm();
  assert.equal(f.state.prompts, 1);
  assert.equal(f.requests.size, 0);
  assert.match(f.view(), /Open settings/);
  f.state.granted = true;
  f.state.fail = 'add';
  await f.press('Remind me');
  await f.confirm();
  assert.match(f.view(), /Could not set reminder/);
  assert.doesNotMatch(f.view(), /Remove reminder|Open settings/);
  f.state.fail = '';
  await f.press('Remind me');
  await f.confirm();
  assert.equal(f.requests.size, 1);
  f.state.fail = 'remove';
  await f.press('Remove reminder');
  assert.match(f.view(), /Could not remove reminder/);
  f.state.fail = 'list';
  await act(async () => f.state.resume());
  assert.match(f.view(), /Cannot check reminders/);
  f.state.fail = '';
  f.state.granted = false;
  await f.press('Retry');
  assert.match(f.view(), /Notifications are disabled/);
  await f.press('Remove reminder');
  assert.equal(f.requests.size, 0);
  assert.equal(f.state.prompts, 1);
  assert.match(f.view(), /Remind me/);
});

test('a native scheduled payload opens the exact occurrence once on cold launch and routes a later warm tap', async () => {
  const f = await calendarFixture();
  f.state.granted = true;
  await f.press('Remind me');
  await f.confirm();
  const request = [...f.requests.values()][0]!;
  assert.equal(request.trigger.date.getTime(), Date.parse(occurrence.startsAt!));
  const cold = { notification: { date: 1, request } };
  f.state.cold = cold;
  await f.listen();
  assert.equal(f.routes.length, 0);
  assert.equal(f.state.cold, cold);
  f.state.warm(cold);
  assert.equal(f.routes.length, 0);
  f.state.ready = true;
  f.state.onReady();
  assert.equal(f.state.cold, null);
  f.state.warm(cold);
  const eventId = 'backpack:economic:' + 'b'.repeat(24);
  const day = '2099-12-01';
  f.state.warm({ notification: { date: 2, request: {
    ...request, identifier: 'calendar-' + eventId, content: { data: { ...request.content.data, eventId, day } },
  } } });
  assert.deepEqual(f.routes, [
    { pathname: '/feed', params: { tab: 'Calendar', day: occurrence.date, eventId: occurrence.id } },
    { pathname: '/feed', params: { tab: 'Calendar', day, eventId } },
  ]);
});

test('notification taps open only public story, activity or latest targets and ignore untrusted routes', async () => {
  const f = await calendarFixture();
  f.state.ready = true;
  await f.listen();
  const updateId = '2574cd2a-d252-47a9-9416-7ac204a48182';
  const targets = [
    { kind: 'story', slug: 'google', route: '/wallet' },
    { kind: 'activity', activityEventId: 'event_123' },
    { kind: 'latest', updateId },
    { kind: 'story', slug: '../wallet' },
    { kind: 'unknown', route: '/wallet' },
  ];
  targets.forEach((data, date) => f.state.warm({
    notification: { date, request: { identifier: String(date), content: { data } } },
  }));
  assert.deepEqual(f.routes, [
    '/story/google',
    { pathname: '/feed', params: { tab: 'Activity', activityEventId: 'event_123' } },
    { pathname: '/feed', params: { tab: 'Latest', updateId } },
    '/feed', '/feed',
  ]);
});
