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

async function readPreferences(storage: string): Promise<AlertPreferences> {
  const raw = await AsyncStorage.getItem(storage);
  if (!raw) return defaults;
  const saved = JSON.parse(raw);
  if (typeof saved?.activity !== 'boolean' || typeof saved?.stories !== 'boolean' ||
      !Array.isArray(saved.entities) || !saved.entities.every((v: unknown) => typeof v === 'string') ||
      saved.stories !== (saved.entities.length > 0)) throw new Error('Invalid preferences');
  return { activity: saved.activity, stories: saved.stories, entities: saved.entities };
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
  const [delivery, setDelivery] = useState<Delivery>('checking');
  const [attempt, retry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    let cancelled = false;
    setDelivery('checking');
    warn('');
    void Promise.all([checkDelivery(), storage ? readPreferences(storage) : defaults]).then(async ([state, saved]) => {
      if (cancelled) return;
      set(saved);
      // An existing subscription can outlive the device permission. Inspect it without prompting.
      if (state === 'available' && (slug ? saved.entities.includes(slug) : saved.activity || saved.stories)) {
        const permission = await Notifications.getPermissionsAsync();
        if (cancelled) return;
        if (!permission.granted) warn('Notifications are off in Android settings.');
      }
      setDelivery(state);
    }).catch(() => {
      if (!cancelled) setDelivery('error');
    });
    return () => { cancelled = true; live.current = false; };
  }, [storage, slug, attempt]);

  const selected = slug ? prefs.entities.includes(slug) : prefs.activity;
  async function save() {
    if (!storage || !live.current) return;
    setBusy(true);
    warn('');
    try {
      // Other screens can change this account's preferences while this one is open.
      const latest = await readPreferences(storage);
      if ((slug ? latest.entities.includes(slug) : latest.activity) !== selected) {
        set(latest);
        return;
      }
      const next = togglePreference(latest, slug);
      const removing = !next.activity && !next.stories;
      if (!removing) {
        const state = await checkDelivery();
        setDelivery(state);
        if (state !== 'available') {
          if (selected) warn('Could not turn off this alert. Try again.');
          else if (slug && state === 'off') warn('Alerts are unavailable right now.');
          return;
        }
      }
      if (!live.current) return;
      const auth = await getAccessToken();
      if (!auth) { warn('Sign in to manage alerts.'); return; }
      if (!live.current) return;
      if (!removing) {
        // Removing one of several alerts still requires a PUT, but must never prompt.
        const allowed = selected ? (await Notifications.getPermissionsAsync()).granted : await native.permission();
        if (!allowed) { warn('Notifications are off in Android settings. Your alerts have not changed.'); return; }
      }
      const existing = await AsyncStorage.getItem('feed.installation');
      if (!live.current) return;
      const installation = existing ?? randomUUID();
      const token = removing ? null : (await Notifications.getExpoPushTokenAsync()).data;
      if (!live.current) return;
      const response = await fetchWithTimeout(resolveApiBaseUrl() + '/notifications/preferences', {
        method: removing ? 'DELETE' : 'PUT',
        headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(removing ? { installation } : { ...next, installation, token }),
      });
      if (!response.ok) throw new Error('Unavailable');
      const accepted = removing ? defaults : next;
      if (!existing) await AsyncStorage.setItem('feed.installation', installation);
      await AsyncStorage.setItem(storage, JSON.stringify(accepted));
      set(accepted);
    } catch { warn('Could not save your alerts. Try again.'); }
    finally { setBusy(false); }
  }

  if (delivery === 'checking') return slug ? null : <Text style={styles.note}>Checking alerts…</Text>;
  if (delivery === 'off' && slug && !selected) return error ? <Text style={styles.note}>{error}</Text> : null;
  if (delivery === 'available' && !storage) return <Text style={styles.note}>Sign in to manage alerts.</Text>;

  const subject = slug ? (name ? `new ${name} updates` : 'updates to this story') : 'unusual market activity';
  const label = selected ? `Stop alerts for ${subject}` : `Notify me about ${subject}`;
  return <View>
    {delivery === 'off' ? <Text style={styles.note}>Alerts are unavailable right now.</Text> : null}
    {delivery === 'available' && !slug ? <Text style={styles.note}>Open a story to turn on alerts for new updates.</Text> : null}
    {delivery === 'error' ? <View>
      <Text style={styles.note}>Could not check alerts.</Text>
      <Pressable disabled={busy} accessibilityRole="button" style={styles.control} onPress={() => retry(value => value + 1)}>
        <Text style={styles.action}>Retry</Text>
      </Pressable>
    </View> : null}
    {selected || delivery === 'available' ? <Pressable disabled={busy} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }} style={styles.control} onPress={() => {
        if (selected) void save();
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
