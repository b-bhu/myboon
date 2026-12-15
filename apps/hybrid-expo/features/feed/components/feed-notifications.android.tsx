import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigationContainerRef, useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { getRandomBytesAsync, randomUUID } from 'expo-crypto';
import { usePrivy } from '@privy-io/expo';
import type { AlertPreferences, PriceRule, NotificationHistoryItem } from '@myboon/shared/notifications';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import type { CalendarEvent, CalendarResult } from '../calendar.types';
import { NotificationsDisabled, reminderFor, reminderQueue, type Reminder, type Scheduler } from '../event-reminders';
import { alertRoute, alreadyReading, defaults, togglePreference } from '../alerts';
import { FEED_TOKENS } from '../feed-design';

const channel = 'feed-alerts';
const identifier = (id: string) => 'calendar-' + id;
const native: Scheduler = {
  async permission() {
    await Notifications.setNotificationChannelAsync(channel, {
      name: 'Feed reminders and updates', importance: Notifications.AndroidImportance.DEFAULT,
    });
    const permission = await Notifications.getPermissionsAsync();
    return permission.granted || (permission.canAskAgain && (await Notifications.requestPermissionsAsync()).granted);
  },
  async schedule(entry) {
    const settings = await Notifications.getPermissionsAsync();
    if (!settings.granted) throw new NotificationsDisabled();
    await Notifications.scheduleNotificationAsync({
      identifier: identifier(entry.eventId),
      content: { title: 'Calendar reminder', body: 'Your scheduled event is starting.',
        data: { kind: 'calendar', ...entry } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(entry.at), channelId: channel },
    });
  },
  cancel: id => Notifications.cancelScheduledNotificationAsync(identifier(id)),
  async list() {
    const pending = await Notifications.getAllScheduledNotificationsAsync();
    return pending.flatMap(item => {
      const entry = item.content.data;
      return entry?.kind === 'calendar' && typeof entry.eventId === 'string' && item.identifier === identifier(entry.eventId)
        ? [entry as unknown as Reminder] : [];
    });
  },
};
const reminders = reminderQueue(native);
const refreshControls = new Set<() => void>();
export function reconcileReminders(month: CalendarResult) {
  void reminders.sync(month).catch(() => {
    Alert.alert('Calendar', 'A reminder could not be updated. Open the event to check its schedule and retry.');
  }).finally(() => refreshControls.forEach(refresh => refresh()));
}

export function ReminderButton({ event }: { event: CalendarEvent }) {
  const entry = reminderFor(event);
  return entry ? <ReminderControl key={JSON.stringify([event.id, entry.at])} event={event} entry={entry} /> : null;
}

function ReminderControl({ event, entry }: { event: CalendarEvent; entry: Reminder }) {
  const [scheduled, show] = useState<boolean | null>(null);
  const [message, warn] = useState('');
  const [settings, offerSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const { eventId, at } = entry;
  const refresh = useCallback(async () => {
    const current = ++revision.current;
    try {
      const [list, permissions] = await Promise.all([native.list(), Notifications.getPermissionsAsync()]);
      if (current !== revision.current) return;
      const saved = list.some(item => item.eventId === eventId && item.at === at);
      show(saved);
      offerSettings(saved && !permissions.granted);
      warn(saved && !permissions.granted ? 'Notifications are disabled in Android settings.' : '');
    } catch {
      if (current !== revision.current) return;
      show(null);
      offerSettings(false);
      warn('Cannot check reminders.');
    }
  }, [eventId, at]);
  useEffect(() => {
    if (busy) return;
    refreshControls.add(refresh);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    return () => { revision.current++; refreshControls.delete(refresh); listener.remove(); };
  }, [busy, refresh]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function change() {
    setBusy(true);
    try {
      if (scheduled) await reminders.remove(entry);
      else await reminders.add(event);
      await refresh();
    } catch (cause) {
      await refresh();
      if (cause instanceof NotificationsDisabled) {
        offerSettings(true);
        warn(cause.message);
      } else warn(scheduled ? 'Could not remove reminder. Try again.' : 'Could not set reminder. Try again.');
    } finally { setBusy(false); }
  }

  if (!reminderFor(event)) return null;
  const disabled = busy || (scheduled === null && !message);
  const label = scheduled === null ? (message ? 'Retry' : 'Checking reminders…') : scheduled ? 'Remove reminder' : 'Remind me';
  return <View>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ busy, disabled }}
      style={styles.control} disabled={disabled} onPress={() => {
        if (scheduled === null) void refresh();
        else if (scheduled) void change();
        else Alert.alert('Set a reminder?', event.title + ' · ' + new Date(entry.at).toLocaleString(undefined, {
          day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
        }) +
          '\nAllow notifications to receive a local reminder on this device.', [
          { text: 'Cancel', style: 'cancel' }, { text: 'Set reminder', onPress: () => void change() },
        ]);
      }}><Text style={styles.action}>{label}</Text></Pressable>
    {message ? <Text style={styles.note}>{message}</Text> : null}
    {settings ? <Pressable accessibilityRole="button" style={styles.control} onPress={() => void Linking.openSettings()}>
      <Text style={styles.action}>Open settings</Text>
    </Pressable> : null}
  </View>;
}

export function NotificationListener() {
  const router = useRouter();
  const navigation = useNavigationContainerRef();
  const tapped = useRef(new Set<string>());
  const { user, getAccessToken, isReady: userReady } = usePrivy();
  const auth = useRef(getAccessToken);
  auth.current = getAccessToken;
  useEffect(() => {
    if (!user?.id && !userReady) return;
    let live = true;
    const sync = (token?: Notifications.DevicePushToken) =>
      void reconcileInstallation(user?.id, () => auth.current(), () => live, token);
    const rotation = Notifications.addPushTokenListener(sync);
    const resume = AppState.addEventListener('change', state => { if (state === 'active') sync(); });
    sync();
    return () => { live = false; rotation.remove(); resume.remove(); };
  }, [user?.id, userReady]);
  useEffect(() => {
    // On a cold start the native response can precede the root Stack.
    // Retain it until navigation is ready, including taps during startup.
    let pending: Notifications.NotificationResponse | null = null;
    function open(response: Notifications.NotificationResponse | null) {
      if (!response) return;
      const { request, date } = response.notification;
      const data = request.content.data ?? {};
      if (data.kind === 'verification') return;
      const key = typeof data.deliveryId === 'string' ? data.deliveryId : JSON.stringify([request.identifier, date]);
      if (tapped.current.has(key)) return;
      if (!navigation.isReady()) {
        pending = response;
        return;
      }
      router.push(alertRoute(request.content.data ?? {}));
      remember(tapped.current, key);
      pending = null;
      Notifications.clearLastNotificationResponse();
    }
    Notifications.setNotificationHandler({ handleNotification: async ({ request }) => {
      const data = request.content.data ?? {};
      const verification = data.kind === 'verification';
      const show = !verification && (typeof data.deliveryId !== 'string' || remember(displayed, data.deliveryId));
      if (verification) acceptChallenge(data);
      else if (show && data.kind !== 'calendar') refreshHistory.forEach(fn => fn());
      return { shouldShowBanner: show && !alreadyReading(data), shouldShowList: show, shouldPlaySound: false, shouldSetBadge: false };
    } });
    const unsubscribe = navigation.addListener('ready', () => open(pending));
    const listener = Notifications.addNotificationResponseReceivedListener(open);
    open(Notifications.getLastNotificationResponse());
    return () => { listener.remove(); unsubscribe(); };
  }, [navigation, router]);
  return null;
}

type AlertTarget = { slug?: string; name?: string; close?: () => void };
type Delivery = 'checking' | 'available' | 'off' | 'error';

async function checkDelivery(activity?: (enabled: boolean) => void): Promise<Delivery> {
  try {
    const response = await fetchWithTimeout(resolveApiBaseUrl() + '/notifications/capabilities');
    if (!response.ok) return 'error';
    const { delivery, activity: supported } = await response.json();
    activity?.(supported === true);
    return delivery === true ? 'available' : delivery === false ? 'off' : 'error';
  } catch { return 'error'; }
}

const installationKey = 'feed.installation';
const refreshAlerts = new Set<() => void>();
let writing = false;
let idle = Promise.resolve();
function beginWrite() {
  writing = true;
  let done!: () => void;
  idle = new Promise(resolve => { done = resolve; });
  return () => { writing = false; done(); };
}

type Auth = ReturnType<typeof usePrivy>['getAccessToken'];
const refreshHistory = new Set<() => void>();
const displayed = new Set<string>();
function remember(seen: Set<string>, key: string) {
  if (seen.has(key)) return false;
  seen.add(key);
  if (seen.size > 100) seen.delete(seen.values().next().value!);
  return true;
}

const proofKey = (id: string) => 'alerts.proof.' + id;
const tokenKey = (id: string) => 'alerts.token.' + id;
const path = (endpoint: string) => resolveApiBaseUrl() + '/notifications/' + endpoint;
const ownerKey = (id: string) => 'alerts.v1.' + encodeURIComponent(id);
const active = (p: AlertPreferences) => !!(p.activity || p.stories || p.general || p.prices || p.rules?.length);
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

async function headers(id: string, bearer: string | null, create = false) {
  if (!bearer) throw new Error('Signed out');
  let proof = await SecureStore.getItemAsync(proofKey(id));
  if (!proof && create) {
    proof = Array.from(await getRandomBytesAsync(32), byte => byte.toString(16).padStart(2, '0')).join('');
    await SecureStore.setItemAsync(proofKey(id), proof);
  }
  if (!proof || !/^[a-f0-9]{64}$/.test(proof)) throw new Error('Missing installation key');
  return { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json', 'X-Installation-Key': proof };
}

async function get(id: string, auth: Auth, endpoint: 'preferences' | 'history') {
  const response = await fetchWithTimeout(path(endpoint) + '?installation=' + encodeURIComponent(id), {
    headers: await headers(id, await auth()),
  });
  if (response.status === 404 && endpoint === 'preferences') return defaults;
  if (response.status !== 200) throw new Error('Unavailable');
  return response.json();
}

// A data-only push can arrive before the HTTP 202. Never persist or display the code.
let acceptChallenge: (data: Record<string, unknown>) => void = () => {};
let retryAfter = 0;
async function register(id: string, bearer: string, token: string | null, next: AlertPreferences) {
  const base = await headers(id, bearer, true);
  const send = (challenge?: string) => fetchWithTimeout(path('preferences'), {
    method: token === null ? 'DELETE' : 'PUT',
    headers: challenge ? { ...base, 'X-Notification-Challenge': challenge } : base,
    body: JSON.stringify(token === null ? { installation: id } : { ...next, installation: id, token }),
  });
  if (token === null) return send();
  if (Date.now() < retryAfter) throw new Error('Verification cooling down');
  const code = new Promise<string>(resolve => {
    acceptChallenge = data => {
      if (data.kind === 'verification' && data.installation === id &&
        typeof data.challenge === 'string' && /^[a-f0-9]{64}$/.test(data.challenge)) resolve(data.challenge);
    };
  });
  const listener = Notifications.addNotificationReceivedListener(n => acceptChallenge(n.request.content.data ?? {}));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await send();
    if (result.status === 429) retryAfter = Date.now() + 30000;
    if (result.status !== 202) return result;
    if ((await result.json()).challenge !== true) throw new Error('Invalid verification');
    const challenge = await Promise.race([code, new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), 30000);
    })]);
    if (!challenge) throw new Error('Verification timed out');
    const confirmed = await send(challenge);
    if (confirmed.status !== 200) retryAfter = Date.now() + 30000;
    return confirmed;
  } catch (error) {
    retryAfter = Date.now() + 30000;
    throw error;
  } finally {
    clearTimeout(timer);
    listener.remove();
    acceptChallenge = () => {};
  }
}

async function pushToken(devicePushToken?: Notifications.DevicePushToken) {
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) throw new Error('Missing EAS project');
  return (await Notifications.getExpoPushTokenAsync({ projectId, devicePushToken })).data;
}

function preferences(value: unknown): AlertPreferences {
  const saved = value as AlertPreferences;
  if (typeof saved?.activity !== 'boolean' || typeof saved.stories !== 'boolean' ||
      Object.keys(saved).some(k => !['activity','stories','entities','general','prices','rules','timezone'].includes(k)) ||
      !Array.isArray(saved.entities) || saved.entities.length > 100 ||
      !saved.entities.every(v => typeof v === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/.test(v)) ||
      new Set(saved.entities).size !== saved.entities.length ||
      saved.stories !== (saved.entities.length > 0)) throw new Error('Invalid preferences');
  const { activity, stories, entities, general, prices, rules, timezone } = saved;
  if ((general !== undefined && typeof general !== 'boolean') ||
    (prices !== undefined && typeof prices !== 'boolean') ||
    (timezone !== undefined && typeof timezone !== 'string') ||
    (rules !== undefined && (!Array.isArray(rules) || rules.length > 20))) throw new Error('Invalid preferences');
  if (timezone !== undefined) Intl.DateTimeFormat(undefined, { timeZone: timezone });
  const parsed = rules?.map(rule => {
    const { id, asset, direction, usd, armed } = rule;
    if (Object.keys(rule).length !== 5) throw new Error('Invalid rule');
    if (typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id) ||
      (asset !== 'BTC' && asset !== 'SOL') || (direction !== 'above' && direction !== 'below') ||
      !(Number.isFinite(usd) && usd > 0 && usd <= 1e12) || typeof armed !== 'boolean') throw new Error('Invalid rule');
    return { id, asset, direction, usd, armed };
  });
  if (parsed && new Set(parsed.map(r => r.id)).size !== parsed.length) throw new Error('Duplicate rules');
  return { activity, stories, entities, general, prices, rules: parsed, timezone };
}

// Only one account can own this installation. A pending write survives a crash,
// ambiguous response or failed local commit and can always be cleared by DELETE.
async function readAlerts(owner: string, auth?: Auth) {
  const installation = await AsyncStorage.getItem(installationKey);
  if (installation != null && !/^[a-zA-Z0-9_-]{16,128}$/.test(installation)) throw new Error('Invalid installation');
  const key = 'alerts.v2.' + installation;
  const raw = installation ? await AsyncStorage.getItem(key) : null;
  const record = raw ? JSON.parse(raw) : null;
  if (record?.removing) return { installation, raw, pending: true, prefs: defaults };
  if (record?.owner === owner) {
    if (auth && installation && record.verified && !record.pending && active(preferences(record.prefs))) {
      return { installation, raw, pending: false, prefs: preferences(await get(installation, auth, 'preferences')) };
    }
    return { installation, raw, pending: record.pending === true,
      prefs: record.pending === true ? defaults : preferences(record.prefs) };
  }
  // Older saves were not bound to a device or validated against the response.
  const legacy = installation && !record && await AsyncStorage.getItem(owner);
  const old = legacy ? preferences(JSON.parse(legacy)) : defaults;
  return { installation, raw, pending: old.activity || old.stories, prefs: defaults };
}

// Retry an interrupted logout with only the device proof. No user identifiers,
// tokens or preferences are needed to finish the deletion.
async function removeInstallation(id: string, auth?: Auth) {
  const key = 'alerts.v2.' + id;
  await AsyncStorage.setItem(key, JSON.stringify({ removing: true }));
  await SecureStore.deleteItemAsync(tokenKey(id));
  const proof = await SecureStore.getItemAsync(proofKey(id));
  if (!proof) {
    await AsyncStorage.removeItem(key);
    await AsyncStorage.removeItem(installationKey);
    return;
  }
  const bearer = await auth?.().catch(() => null);
  const result = await fetchWithTimeout(path('preferences'), {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'X-Installation-Key': proof ?? '',
      ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) },
    body: JSON.stringify({ installation: id }),
  });
  if (result.status !== 204) throw new Error('Removal not confirmed');
  await AsyncStorage.removeItem(key);
  await AsyncStorage.removeItem(installationKey);
  await SecureStore.deleteItemAsync(proofKey(id));
}

export async function disconnectAlerts(id: string, auth: Auth) {
  while (writing) await idle;
  const finish = beginWrite();
  try {
    const owner = ownerKey(id);
    const state = await readAlerts(owner);
    await AsyncStorage.removeItem(owner);
    if (state.installation && state.raw) await removeInstallation(state.installation, auth);
  } catch {
    Alert.alert('Could not stop alerts', 'Android may still show notifications. Turn them off in settings. We’ll retry when the app reopens.');
  } finally { finish(); }
}

async function reconcileInstallation(userId: string | undefined, auth: Auth, live: () => boolean,
  devicePushToken?: Notifications.DevicePushToken) {
  while (writing) await idle;
  if (!live()) return;
  const finish = beginWrite();
  let changed = false;
  try {
    const id = await AsyncStorage.getItem(installationKey);
    if (!id || !live()) return;
    const key = 'alerts.v2.' + id;
    const record = JSON.parse(await AsyncStorage.getItem(key) ?? 'null');
    if (!record || !live()) return;
    const revoked = !record.removing && userId && record.owner === ownerKey(userId)
      && !(await Notifications.getPermissionsAsync()).granted;
    if (record.removing || !userId || record.owner !== ownerKey(userId) || revoked) {
      if (!live()) return;
      changed = true;
      await removeInstallation(id, userId && record.owner === ownerKey(userId) ? auth : undefined);
      if (live() && revoked && (record.pending || active(record.prefs)))
        Alert.alert('Push alerts stopped', 'Android notifications are off. To restart, allow notifications in Settings and choose your alerts again.');
      return;
    }
    if (record.pending || !record.verified || !active(preferences(record.prefs))) return;
    if (await checkDelivery() !== 'available' || !live()) return;
    const token = await pushToken(devicePushToken);
    if (!live() || (token === await SecureStore.getItemAsync(tokenKey(id)) && record.prefs.timezone === timeZone())) return;
    const prefs = preferences(await get(id, auth, 'preferences'));
    const bearer = await auth();
    if (!active(prefs) || !bearer || !live()) return;
    const next = preferences({ ...prefs, timezone: timeZone() });
    const response = await register(id, bearer, token, next);
    if (response.status !== 200 || JSON.stringify(preferences(await response.json())) !== JSON.stringify(next)) {
      throw new Error('Unconfirmed rotation');
    }
    await SecureStore.setItemAsync(tokenKey(id), token);
    await AsyncStorage.setItem(key, JSON.stringify({ ...record, prefs: next }));
    changed = true;
  } catch {
    if (live()) Alert.alert('Could not sync alerts', 'Check Notifications to retry. Android settings control delivery on this device.');
  } finally {
    finish();
    if (changed) {
      refreshAlerts.forEach(fn => fn());
      refreshHistory.forEach(fn => fn());
    }
  }
}

export function AlertSettings(target: AlertTarget) {
  const { user, getAccessToken } = usePrivy();
  const storage = user ? ownerKey(user.id) : null;
  if (!target.close) return <AlertControl key={JSON.stringify([storage, target.slug])}
    {...target} storage={storage} getAccessToken={getAccessToken} />;
  return <View key={JSON.stringify([storage, target.slug])}>
    {storage ? <History owner={storage} auth={getAccessToken} close={target.close} /> : null}
    <Text accessibilityRole="header" style={styles.title}>Push preferences</Text>
    <AlertControl {...target} storage={storage} getAccessToken={getAccessToken} />
  </View>;
}

function AlertControl({ slug, name, storage, getAccessToken }: AlertTarget & {
  storage: string | null; getAccessToken: ReturnType<typeof usePrivy>['getAccessToken'];
}) {
  const [prefs, set] = useState(defaults);
  const [pending, setPending] = useState(false);
  const [activityEnabled, showActivity] = useState(false);
  const [delivery, setDelivery] = useState<Delivery>('checking');
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  const [blocked, setBlocked] = useState(false);
  const live = useRef(false);
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++revision.current;
    setDelivery('checking');
    set(defaults);
    setPending(false);
    setBlocked(false);
    warn('');
    try {
      const [state, saved] = await Promise.all([checkDelivery(enabled => {
        if (current === revision.current) showActivity(enabled);
      }), storage ? readAlerts(storage, getAccessToken) : null]);
      if (current !== revision.current) return;
      if (saved) {
        set(saved.prefs);
        setPending(saved.pending);
        if (state === 'available' && active(saved.prefs)) {
          const permission = await Notifications.getPermissionsAsync();
          if (current !== revision.current) return;
          setBlocked(!permission.granted);
        }
      }
      setDelivery(state);
    } catch {
      if (current !== revision.current) return;
      const saved = storage ? await readAlerts(storage).catch(() => null) : null;
      if (current !== revision.current) return;
      setPending(!!saved && (saved.pending || active(saved.prefs)));
      setDelivery('error');
    }
  }, [storage]);
  useEffect(() => {
    live.current = true;
    const resume = async () => {
      while (writing) await idle;
      if (live.current) void refresh();
    };
    refreshAlerts.add(refresh);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') resume(); });
    void refresh();
    return () => { revision.current++; live.current = false; refreshAlerts.delete(refresh); listener.remove(); };
  }, [refresh]);

  const selected = slug ? prefs.entities.includes(slug) : prefs.activity;
  async function save(stopAll = false, change?: AlertPreferences, enabling = !selected) {
    if (!storage || !live.current) return;
    if (writing) { warn('Another alert is being saved. Try again.'); return; }
    const finish = beginWrite();
    revision.current++;
    setBusy(true);
    warn('');
    let uncertain = false;
    try {
      const latest = await readAlerts(storage, stopAll ? undefined : getAccessToken);
      if (!live.current) return;
      if (!stopAll && (latest.pending !== pending || JSON.stringify(latest.prefs) !== JSON.stringify(prefs))) {
        await refresh();
        return;
      }
      const draft = stopAll ? defaults : change ?? togglePreference(latest.prefs, slug);
      const removing = !active(draft);
      const next = removing ? defaults : preferences({ ...draft, timezone: timeZone() });
      if (!removing) {
        const state = await checkDelivery();
        if (!live.current) return;
        setDelivery(state);
        if (state !== 'available') {
          warn(selected ? 'Could not turn off this alert. Try again.' : 'Alerts are unavailable right now.');
          return;
        }
      }
      const auth = await getAccessToken();
      if (!live.current) return;
      if (!auth) { warn('Sign in to manage alerts.'); return; }
      if (!removing) {
        const allowed = !enabling ? (await Notifications.getPermissionsAsync()).granted : await native.permission();
        if (!live.current) return;
        setBlocked(!allowed);
        if (!allowed) return;
      }
      const installation = latest.installation ?? randomUUID();
      if (!latest.installation) await AsyncStorage.setItem(installationKey, installation);
      if (!live.current) return;
      const token = removing ? null : await pushToken();
      if (!live.current) return;
      const key = 'alerts.v2.' + installation;
      await AsyncStorage.setItem(key, JSON.stringify({ owner: storage, pending: true }));
      uncertain = true;
      const restore = () => latest.raw ? AsyncStorage.setItem(key, latest.raw) : AsyncStorage.removeItem(key);
      if (!live.current) { await restore(); return; }
      const response = await register(installation, auth, token, next);
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500) {
          await restore();
          uncertain = false;
        }
        throw new Error('Unavailable');
      }
      if (removing ? response.status !== 204 :
        response.status !== 200 || JSON.stringify(preferences(await response.json())) !== JSON.stringify(next)) {
        throw new Error('Unconfirmed preferences');
      }
      if (token) await SecureStore.setItemAsync(tokenKey(installation), token);
      else await SecureStore.deleteItemAsync(tokenKey(installation));
      await AsyncStorage.setItem(key, JSON.stringify({ owner: storage, prefs: next, verified: true }));
      refreshHistory.forEach(fn => fn());
      uncertain = false;
      set(next);
      setPending(false);
      if (removing) setBlocked(false);
      else {
        const allowed = await Notifications.getPermissionsAsync().catch(() => null);
        if (allowed) setBlocked(!allowed.granted);
        else setDelivery('error');
      }
    } catch {
      if (uncertain) { set(defaults); setPending(true); }
      warn(Date.now() < retryAfter ? 'Could not save your alerts. Retry after 30 seconds.' : 'Could not save your alerts. Try again.');
    } finally {
      finish();
      setBusy(false);
      refreshAlerts.forEach(update => { if (update !== refresh) update(); });
    }
  }

  if (delivery === 'checking') return slug ? null : <Text style={styles.note}>Checking alerts…</Text>;
  if (delivery === 'off' && slug && !selected && !pending) return error ? <Text style={styles.note}>{error}</Text> : null;
  if (delivery === 'available' && !storage) return <Text style={styles.note}>Sign in to manage alerts.</Text>;

  const subject = slug ? (name ? `new ${name} updates` : 'updates to this story') : 'unusual market activity';
  const stopAll = pending || ((blocked || delivery !== 'available') && active(prefs));
  const label = stopAll ? 'Stop all Feed alerts on this device' : selected ? `Stop alerts for ${subject}` : `Notify me about ${subject}`;
  return <View>
    {delivery === 'off' ? <Text style={styles.note}>Alerts are unavailable right now.</Text> : null}
    {activityEnabled && delivery === 'available' && !slug && !pending && !blocked ? <Text style={styles.title}>Unusual market activity</Text> : null}
    {delivery === 'error' ? <View>
      <Text style={styles.note}>Could not check alerts.</Text>
      <Pressable disabled={busy} accessibilityRole="button" style={styles.control} onPress={() => void refresh()}>
        <Text style={styles.action}>Retry</Text>
      </Pressable>
    </View> : null}
    {blocked ? <Text style={styles.note}>Notifications are off in Android settings.</Text> : null}
    {pending ? <Text style={styles.note}>Could not confirm saved alerts on this device.</Text> : null}
    {stopAll || selected || (delivery === 'available' && (slug || activityEnabled)) ? <Pressable disabled={busy} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }} style={styles.control} onPress={() => {
        if (stopAll) void save(true);
        else if (selected) void save();
        else Alert.alert('Turn on alerts?', `MyBoon will send notifications to this device about ${subject}. You can turn them off here anytime.`, [
          { text: 'Cancel', style: 'cancel' }, { text: 'Turn on', onPress: () => void save() },
        ]);
      }}>
      <Text style={styles.action}>{label}</Text>
    </Pressable> : null}
    {busy ? <Text accessibilityLiveRegion="polite" style={styles.note}>Saving alerts…</Text> : null}
    {blocked ? <Action label="Open Android settings" press={() => void Linking.openSettings()} /> : null}
    {error ? <Text accessibilityLiveRegion="polite" style={styles.note}>{error}</Text> : null}
    {!slug && !stopAll && delivery === 'available' ? <Categories prefs={prefs} busy={busy}
      change={(next, subject) => {
        if (!subject) void save(false, next, false);
        else Alert.alert('Turn on alerts?', 'Receive notifications on this device about ' + subject + '. You can turn them off anytime.', [
          { text: 'Cancel', style: 'cancel' }, { text: 'Turn on', onPress: () => void save(false, next, true) },
        ]);
      }} /> : null}
    {!slug && active(prefs) && !stopAll ? <Action disabled={busy} label="Stop all Feed alerts on this device" press={() => void save(true)} /> : null}
  </View>;
}

function Action({ label, press, disabled = false }: { label: string; press: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
    disabled={disabled} onPress={press} style={styles.control}>
    <Text style={disabled ? styles.note : styles.action}>{label}</Text>
  </Pressable>;
}

function History({ owner, auth, close }: { owner: string; auth: Auth; close: () => void }) {
  const router = useRouter();
  const [items, set] = useState<NotificationHistoryItem[] | 'loading' | 'error'>('loading');
  const [expanded, expand] = useState(false);
  const revision = useRef(0);
  const load = useCallback(async () => {
    const current = ++revision.current;
    set('loading');
    try {
      const { installation, raw } = await readAlerts(owner);
      const record = raw ? JSON.parse(raw) : null;
      const result = installation && record?.owner === owner && record.verified && active(record.prefs)
        ? await get(installation, auth, 'history') : { items: [] };
      if (!Array.isArray(result.items) || !result.items.every((row: NotificationHistoryItem) =>
        typeof row.id === 'string' && typeof row.title === 'string' && typeof row.body === 'string' &&
        Number.isFinite(row.at) && row.data && typeof row.data === 'object')) throw new Error('Invalid history');
      if (current === revision.current) set(result.items);
    } catch { if (current === revision.current) set('error'); }
  }, [owner]);
  useEffect(() => {
    refreshHistory.add(load);
    void load();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => { revision.current++; refreshHistory.delete(load); listener.remove(); };
  }, [load]);
  return <View style={styles.group}>
    <Text accessibilityRole="header" style={styles.title}>Recent alerts</Text>
    {items === 'loading' ? <Text style={styles.note}>Loading alerts…</Text> :
      items === 'error' ? <Action label="Couldn’t load alerts · Retry" press={() => void load()} /> :
      !items.length ? <Text style={styles.note}>No recent alerts on this device.</Text> : <>
        {items.slice(0, expanded ? items.length : 3).map(item => <Pressable key={item.id} accessibilityRole="button"
          style={styles.item} onPress={() => { close(); router.push(alertRoute(item.data)); }}>
          <Text style={styles.note}>{new Date(item.at).toLocaleString()}</Text>
          <Text style={styles.body}>{item.title}</Text>
          <Text style={styles.note}>{item.body}</Text>
        </Pressable>)}
        {items.length > 3 ? <Action label={expanded ? 'Show fewer' : 'See all alerts'} press={() => expand(!expanded)} /> : null}
      </>}
  </View>;
}

function Categories({ prefs, busy, change }: {
  prefs: AlertPreferences; busy: boolean; change: (prefs: AlertPreferences, subject?: string) => void;
}) {
  const [asset, chooseAsset] = useState<PriceRule['asset']>('BTC');
  const [direction, chooseDirection] = useState<PriceRule['direction']>('above');
  const [amount, enter] = useState('');
  const submitted = useRef<string | null>(null);
  useEffect(() => {
    if (submitted.current && prefs.rules?.some(rule => rule.id === submitted.current)) {
      submitted.current = null;
      enter('');
    }
  }, [prefs.rules]);
  const rules = prefs.rules ?? [];
  const usd = Number(amount);
  const valid = /^\d+(?:\.\d+)?$/.test(amount) && usd > 0 && usd <= 1e12;
  const describe = (rule: PriceRule) => rule.asset + ' ' + rule.direction + ' $' + rule.usd;
  const replace = (old?: PriceRule) => {
    const next = { id: randomUUID(), asset: old?.asset ?? asset, direction: old?.direction ?? direction,
      usd: old?.usd ?? usd, armed: true };
    if (!old) submitted.current = next.id;
    change({ ...prefs, rules: [...rules.filter(r => r.id !== old?.id), next] }, describe(next));
  };
  return <View style={styles.group}>
    <Text style={styles.title}>Market Intelligence · Recommended</Text>
    <Text style={styles.note}>Get major news even when you don’t follow a story. Up to three news alerts a day, muted from 10 PM to 7 AM local time.</Text>
    <Action disabled={busy} label={(prefs.general ? 'Stop' : 'Turn on') + ' Market Intelligence'}
      press={() => change({ ...prefs, general: !prefs.general }, prefs.general ? undefined : 'major market news')} />
    <Text style={styles.title}>Story alerts</Text>
    <Text style={styles.note}>Open a story to turn on alerts for new updates.</Text>
    {prefs.entities.map(slug => <Action key={slug} disabled={busy} label={'Stop alerts for ' + slug}
      press={() => change(togglePreference(prefs, slug))} />)}
    <Text style={styles.title}>Market prices</Text>
    <Text style={styles.note}>Automatic alerts for BTC crossing $1,000 levels and SOL crossing $10 levels. Prices are sampled every minute.</Text>
    <Action disabled={busy} label={(prefs.prices ? 'Stop' : 'Turn on') + ' automatic BTC and SOL alerts'}
      press={() => change({ ...prefs, prices: !prefs.prices }, prefs.prices ? undefined : 'BTC and SOL price levels')} />
    <Text style={styles.title}>One-time price alerts</Text>
    <Text style={styles.note}>Each alert fires once on a crossing. You can rearm it afterward.</Text>
    {rules.map(rule => <View key={rule.id} style={styles.item}>
      <Text style={styles.body}>{describe(rule)} · {rule.armed ? 'Armed' : 'Triggered'}</Text>
      <View style={styles.row}>
        {!rule.armed ? <Action disabled={busy} label="Rearm" press={() => replace(rule)} /> : null}
        <Action disabled={busy} label="Remove" press={() => change({ ...prefs, rules: rules.filter(r => r.id !== rule.id) })} />
      </View>
    </View>)}
    {rules.length < 20 ? <>
      <View style={styles.row}>
        {(['BTC', 'SOL', 'above', 'below'] as const).map(option => {
          const selected = option === asset || option === direction;
          return <Pressable key={option} accessibilityRole="button" accessibilityState={{ selected }}
            style={[styles.choice, selected && styles.selected]} onPress={() =>
              option === 'BTC' || option === 'SOL' ? chooseAsset(option) : chooseDirection(option)}>
            <Text style={selected ? styles.action : styles.note}>{option}</Text>
          </Pressable>;
        })}
      </View>
      <TextInput style={[styles.body, styles.choice]} accessibilityLabel="Target price in USD" value={amount}
        placeholder="Target price in USD" placeholderTextColor={FEED_TOKENS.colors.textDim}
        onChangeText={enter} keyboardType="decimal-pad" />
      {amount && !valid ? <Text style={styles.note}>Enter a positive USD amount up to 1 trillion.</Text> : null}
      <Action disabled={busy || !valid} label="Add price alert" press={() => replace()} />
    </> : <Text style={styles.note}>Remove a price alert to add another.</Text>}
  </View>;
}

const styles = StyleSheet.create({
  title: { marginTop: 12, marginBottom: 4, fontSize: 16, color: FEED_TOKENS.colors.text, fontWeight: '700' },
  body: { fontSize: 15, color: FEED_TOKENS.colors.text, fontWeight: '500' },
  group: { gap: 4 },
  item: { gap: 4, paddingVertical: 10, borderBottomWidth: 1, borderColor: FEED_TOKENS.colors.border },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginVertical: 6 },
  choice: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', borderWidth: 1, borderRadius: 10, borderColor: FEED_TOKENS.colors.border },
  selected: { borderColor: FEED_TOKENS.colors.accent, backgroundColor: FEED_TOKENS.colors.lift },
  control: { minHeight: 44, justifyContent: 'center' },
  action: { fontSize: 14, color: FEED_TOKENS.colors.accent, fontWeight: '600' },
  note: { fontSize: 13, color: FEED_TOKENS.colors.textDim },
});
