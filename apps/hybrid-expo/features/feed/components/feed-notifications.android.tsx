import { useEffect, useState } from 'react';
import { Alert, AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import { usePrivy } from '@privy-io/expo';
import type { AlertPreferences } from '@myboon/shared/notifications';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import type { CalendarEvent, CalendarResult } from '../calendar.types';
import { reminderFor, reminderQueue, type Reminder, type Scheduler } from '../event-reminders';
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
    if (!settings.granted) throw new Error('Notifications are disabled.');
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
export function reconcileReminders(month: CalendarResult) {
  void reminders.sync(month).catch(() => {
    Alert.alert('Calendar', 'A reminder could not be updated. Open the event to check its schedule.');
  });
}

export function ReminderButton({ event }: { event: CalendarEvent }) {
  const [scheduled, show] = useState(false);
  const [message, warn] = useState('');
  const [busy, setBusy] = useState(false);
  const entry = reminderFor(event);
  useEffect(() => {
    let mounted = true;
    const check = async () => {
      const [list, permissions] = await Promise.all([native.list(), Notifications.getPermissionsAsync()]);
      if (!mounted) return;
      const saved = list.some(item => item.eventId === event.id);
      show(saved);
      warn(saved && !permissions.granted ? 'Notifications are disabled in Android settings.' : '');
    };
    const refresh = () => void check().catch(() => { if (mounted) warn('Cannot check reminders. Try again.'); });
    refresh();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { mounted = false; listener.remove(); };
  }, [event.id]);
  if (!entry) return null;
  async function change() {
    if (!entry) return;
    setBusy(true);
    try {
      if (scheduled) await reminders.remove(entry);
      else await reminders.add(event);
      show(!scheduled);
      warn('');
    } catch (cause) {
      warn(cause instanceof Error ? cause.message : 'Could not change reminder. Try again.');
    } finally { setBusy(false); }
  }
  return <View>
    <Pressable accessibilityRole="button" style={styles.control} disabled={busy} onPress={() => {
      if (scheduled) void change();
      else Alert.alert('Set a reminder?', event.title + ' · ' + new Date(entry.at).toLocaleString() +
        '\nAllow notifications to receive a local reminder on this device.', [
        { text: 'Cancel', style: 'cancel' }, { text: 'Set reminder', onPress: () => void change() },
      ]);
    }}><Text style={styles.action}>{scheduled ? 'Remove reminder' : 'Remind me'}</Text></Pressable>
    {message ? <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()}>
      <Text style={styles.note}>{message} Open settings</Text>
    </Pressable> : null}
  </View>;
}

export function NotificationListener() {
  const router = useRouter();
  useEffect(() => {
    let last: string | null = null;
    function open(response: Notifications.NotificationResponse | null) {
      if (!response || last === response.notification.request.identifier) return;
      last = response.notification.request.identifier;
      router.push(alertRoute(response.notification.request.content.data));
      Notifications.clearLastNotificationResponse();
    }
    Notifications.setNotificationHandler({ handleNotification: async () => ({
      shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false,
    }) });
    const listener = Notifications.addNotificationResponseReceivedListener(open);
    open(Notifications.getLastNotificationResponse());
    return () => listener.remove();
  }, [router]);
  return null;
}

export function AlertSettings({ slug }: { slug?: string }) {
  const { user, getAccessToken } = usePrivy();
  const [prefs, set] = useState(defaults);
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  // Store only non-secret preferences and a random installation identifier.
  // Tokens stay in memory. The backend verifies ownership independently.
  const storage = 'alerts.v1.' + encodeURIComponent(user?.id ?? '');
  useEffect(() => {
    let live = true;
    set(defaults);
    warn('');
    if (user) void AsyncStorage.getItem(storage).then(async raw => {
      if (!raw) return;
      const granted = (await Notifications.getPermissionsAsync()).granted;
      if (live) {
        const saved = JSON.parse(raw);
        if (typeof saved?.activity !== 'boolean' || typeof saved?.stories !== 'boolean' ||
          !Array.isArray(saved.entities) || !saved.entities.every((v: unknown) => typeof v === 'string')) return;
        set({activity:saved.activity,stories:saved.stories,entities:saved.entities});
        if (!granted) warn('Notifications are disabled. Check Android settings.');
      }
    }).catch(() => { if (live) warn('Cannot read preferences. Retry.'); });
    return () => { live = false; };
  }, [storage]);
  const selected = slug ? prefs.entities.includes(slug) : prefs.activity;
  async function save() {
    setBusy(true);
    try {
      const next = togglePreference(prefs, slug);
      const removing = !next.activity && !next.stories;
      const auth = await getAccessToken();
      if (!auth) { warn('Sign in to manage alerts.'); return; }
      if (!removing) {
        const capability = await fetchWithTimeout(resolveApiBaseUrl() + '/notifications/capabilities');
        if (!capability.ok || (await capability.json()).delivery !== true) {
          warn('Push delivery is unavailable. Calendar reminders still work on this device.');
          return;
        }
      }
      if (!removing && !await native.permission()) { warn('Allow notifications in Android settings.'); return; }
      const existing = await AsyncStorage.getItem('feed.installation');
      const installation = existing ?? randomUUID();
      const token = removing ? null : (await Notifications.getExpoPushTokenAsync()).data;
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
      warn('');
    } catch { warn('Alert delivery unavailable. Try again.'); }
    finally { setBusy(false); }
  }
  const label = slug ? 'Story follow-ups' : 'Unusual activity';
  return <View>
    <Pressable disabled={busy} accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: selected }}
      style={styles.control} onPress={() => {
        if (selected) void save();
        else Alert.alert(label, 'Allow public updates on this device. MyBoon will register this installation for notifications.', [
          { text: 'Cancel', style: 'cancel' }, { text: 'Enable', onPress: () => void save() },
        ]);
      }}>
      <Text style={styles.action}>{label} · {selected ? 'On' : 'Off'}</Text>
    </Pressable>
    {error ? <Text style={styles.note}>{error}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  control: { minHeight: 44, justifyContent: 'center' },
  action: { fontSize: 14, color: FEED_TOKENS.colors.accent, fontWeight: '600' },
  note: { fontSize: 13, color: FEED_TOKENS.colors.textDim },
});
