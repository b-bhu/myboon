import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigationContainerRef, useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import { usePrivy } from '@privy-io/expo';
import type { AlertPreferences } from '@myboon/shared/notifications';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import type { CalendarEvent, CalendarResult } from '../calendar.types';
import { NotificationsDisabled, reminderFor, reminderQueue, type Reminder, type Scheduler } from '../event-reminders';
import { alertRoute, defaults, togglePreference } from '../alerts';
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
  const last = useRef<string | null>(null);
  useEffect(() => {
    // On a cold start the native response can precede the root Stack.
    // Retain it until navigation is ready, including taps during startup.
    let pending: Notifications.NotificationResponse | null = null;
    function open(response: Notifications.NotificationResponse | null) {
      if (!response) return;
      const { request, date } = response.notification;
      const key = JSON.stringify([request.identifier, date]);
      if (last.current === key) return;
      if (!navigation.isReady()) {
        pending = response;
        return;
      }
      router.push(alertRoute(request.content.data ?? {}));
      last.current = key;
      pending = null;
      Notifications.clearLastNotificationResponse();
    }
    Notifications.setNotificationHandler({ handleNotification: async () => ({
      shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false,
    }) });
    const unsubscribe = navigation.addListener('ready', () => open(pending));
    const listener = Notifications.addNotificationResponseReceivedListener(open);
    open(Notifications.getLastNotificationResponse());
    return () => { listener.remove(); unsubscribe(); };
  }, [navigation, router]);
  return null;
}

type AlertTarget = { slug?: string; name?: string };
type Delivery = 'checking' | 'available' | 'off' | 'error';

async function checkDelivery(): Promise<Delivery> {
  try {
    const response = await fetchWithTimeout(resolveApiBaseUrl() + '/notifications/capabilities');
    if (!response.ok) return 'error';
    const { delivery } = await response.json();
    return delivery === true ? 'available' : delivery === false ? 'off' : 'error';
  } catch { return 'error'; }
}

const installationKey = 'feed.installation';
const refreshAlerts = new Set<() => void>();
let writing = false;

function preferences(value: unknown): AlertPreferences {
  const saved = value as AlertPreferences;
  if (typeof saved?.activity !== 'boolean' || typeof saved.stories !== 'boolean' ||
      !Array.isArray(saved.entities) || saved.entities.length > 100 ||
      !saved.entities.every(v => typeof v === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/.test(v)) ||
      new Set(saved.entities).size !== saved.entities.length ||
      saved.stories !== (saved.entities.length > 0)) throw new Error('Invalid preferences');
  return { activity: saved.activity, stories: saved.stories, entities: saved.entities };
}

// Only one account can own this installation. A pending write survives a crash,
// ambiguous response or failed local commit and can always be cleared by DELETE.
async function readAlerts(owner: string) {
  const installation = await AsyncStorage.getItem(installationKey);
  if (installation != null && !/^[a-zA-Z0-9_-]{16,128}$/.test(installation)) throw new Error('Invalid installation');
  const key = 'alerts.v2.' + installation;
  const raw = installation ? await AsyncStorage.getItem(key) : null;
  const record = raw ? JSON.parse(raw) : null;
  if (record?.owner === owner) {
    return { installation, raw, pending: record.pending === true,
      prefs: record.pending === true ? defaults : preferences(record.prefs) };
  }
  // Older saves were not bound to a device or validated against the response.
  const legacy = installation && !record && await AsyncStorage.getItem(owner);
  const old = legacy ? preferences(JSON.parse(legacy)) : defaults;
  return { installation, raw, pending: old.activity || old.stories, prefs: defaults };
}

export function AlertSettings(target: AlertTarget) {
  const { user, getAccessToken } = usePrivy();
  const storage = user ? 'alerts.v1.' + encodeURIComponent(user.id) : null;
  return <AlertControl key={JSON.stringify([storage, target.slug])} {...target} storage={storage} getAccessToken={getAccessToken} />;
}

function AlertControl({ slug, name, storage, getAccessToken }: AlertTarget & {
  storage: string | null; getAccessToken: ReturnType<typeof usePrivy>['getAccessToken'];
}) {
  const [prefs, set] = useState(defaults);
  const [pending, setPending] = useState(false);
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
      const [state, saved] = await Promise.all([checkDelivery(), storage ? readAlerts(storage) : null]);
      if (current !== revision.current) return;
      if (saved) {
        set(saved.prefs);
        setPending(saved.pending);
        if (state === 'available' && (saved.prefs.activity || saved.prefs.stories)) {
          const permission = await Notifications.getPermissionsAsync();
          if (current !== revision.current) return;
          setBlocked(!permission.granted);
        }
      }
      setDelivery(state);
    } catch {
      if (current === revision.current) setDelivery('error');
    }
  }, [storage]);
  useEffect(() => {
    live.current = true;
    const resume = () => { if (!writing) void refresh(); };
    refreshAlerts.add(refresh);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') resume(); });
    void refresh();
    return () => { revision.current++; live.current = false; refreshAlerts.delete(refresh); listener.remove(); };
  }, [refresh]);

  const selected = slug ? prefs.entities.includes(slug) : prefs.activity;
  async function save(stopAll = false) {
    if (!storage || !live.current) return;
    if (writing) { warn('Another alert is being saved. Try again.'); return; }
    writing = true;
    revision.current++;
    setBusy(true);
    warn('');
    let uncertain = false;
    try {
      const latest = await readAlerts(storage);
      if (!live.current) return;
      if (latest.pending !== pending || JSON.stringify(latest.prefs) !== JSON.stringify(prefs)) {
        await refresh();
        return;
      }
      const next = stopAll ? defaults : togglePreference(latest.prefs, slug);
      const removing = !next.activity && !next.stories;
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
        const allowed = selected ? (await Notifications.getPermissionsAsync()).granted : await native.permission();
        if (!live.current) return;
        setBlocked(!allowed);
        if (!allowed) return;
      }
      const installation = latest.installation ?? randomUUID();
      if (!latest.installation) await AsyncStorage.setItem(installationKey, installation);
      if (!live.current) return;
      const token = removing ? null : (await Notifications.getExpoPushTokenAsync()).data;
      if (!live.current) return;
      const key = 'alerts.v2.' + installation;
      await AsyncStorage.setItem(key, JSON.stringify({ owner: storage, pending: true }));
      uncertain = true;
      const restore = () => latest.raw ? AsyncStorage.setItem(key, latest.raw) : AsyncStorage.removeItem(key);
      if (!live.current) { await restore(); return; }
      const response = await fetchWithTimeout(resolveApiBaseUrl() + '/notifications/preferences', {
        method: removing ? 'DELETE' : 'PUT',
        headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(removing ? { installation } : { ...next, installation, token }),
      });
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
      await AsyncStorage.setItem(key, JSON.stringify({ owner: storage, prefs: next }));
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
      warn('Could not save your alerts. Try again.');
    } finally {
      writing = false;
      setBusy(false);
      refreshAlerts.forEach(update => { if (update !== refresh) update(); });
    }
  }

  if (delivery === 'checking') return slug ? null : <Text style={styles.note}>Checking alerts…</Text>;
  if (delivery === 'off' && slug && !selected && !pending) return error ? <Text style={styles.note}>{error}</Text> : null;
  if (delivery === 'available' && !storage) return <Text style={styles.note}>Sign in to manage alerts.</Text>;

  const subject = slug ? (name ? `new ${name} updates` : 'updates to this story') : 'unusual market activity';
  const stopAll = pending || ((blocked || delivery !== 'available') && (prefs.activity || prefs.stories));
  const label = stopAll ? 'Stop all Feed alerts on this device' : selected ? `Stop alerts for ${subject}` : `Notify me about ${subject}`;
  return <View>
    {delivery === 'off' ? <Text style={styles.note}>Alerts are unavailable right now.</Text> : null}
    {delivery === 'available' && !slug && !pending && !blocked ? <Text style={styles.note}>Open a story to turn on alerts for new updates.</Text> : null}
    {delivery === 'error' ? <View>
      <Text style={styles.note}>Could not check alerts.</Text>
      <Pressable disabled={busy} accessibilityRole="button" style={styles.control} onPress={() => void refresh()}>
        <Text style={styles.action}>Retry</Text>
      </Pressable>
    </View> : null}
    {blocked ? <Text style={styles.note}>Notifications are off in Android settings.</Text> : null}
    {pending ? <Text style={styles.note}>Could not confirm saved alerts on this device.</Text> : null}
    {stopAll || selected || delivery === 'available' ? <Pressable disabled={busy} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }} style={styles.control} onPress={() => {
        if (stopAll) void save(true);
        else if (selected) void save();
        else Alert.alert('Turn on alerts?', `MyBoon will send notifications to this device about ${subject}. You can turn them off here anytime.`, [
          { text: 'Cancel', style: 'cancel' }, { text: 'Turn on', onPress: () => void save() },
        ]);
      }}>
      <Text style={styles.action}>{label}</Text>
    </Pressable> : null}
    {error ? <Text style={styles.note}>{error}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  control: { minHeight: 44, justifyContent: 'center' },
  action: { fontSize: 14, color: FEED_TOKENS.colors.accent, fontWeight: '600' },
  note: { fontSize: 13, color: FEED_TOKENS.colors.textDim },
});
