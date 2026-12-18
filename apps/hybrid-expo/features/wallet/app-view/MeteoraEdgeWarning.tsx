import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused } from '@react-navigation/native';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { meteoraPositionSync } from '@/features/meteora/meteora.position-sync';
import { semantic, tokens } from '@/theme';
import { edgeAnnouncements, edgePreferences, edgeText, positionEdge } from './meteora-edge-warning';

const preferences = edgePreferences(AsyncStorage);
// Keep cleanup independent of the detail component. The route may dismiss
// before a submitted close confirms or before an in-flight preference saves.
meteoraPositionSync.subscribe(change => {
  void preferences.confirmed(change).catch(() => console.warn('Could not clear closed position warning'));
});

const label = 'Warn me while viewing this position';

export function MeteoraEdgeWarning({ storageKey, position, stale, simulation, covered, refresh }: {
  storageKey: string;
  position: WalletMeteoraPosition;
  stale: boolean;
  simulation: boolean;
  covered: boolean;
  refresh: () => void;
}) {
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [pausedSnapshot, setPausedSnapshot] = useState<WalletMeteoraPosition>();
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<'loading' | 'ready' | 'saving' | 'loadFailed' | 'saveFailed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const announce = useRef(edgeAnnouncements());
  const visible = focused && foreground && !covered;
  const edge = positionEdge(position, stale || !visible || pausedSnapshot === position, simulation);

  // Returning to the app must not announce a snapshot from behind another
  // route or from the background. The existing refresh supplies a new read.
  useEffect(() => {
    if (!foreground || !focused) setPausedSnapshot(position);
  }, [foreground, focused, position]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => setForeground(next === 'active'));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let active = true;
    setState('loading');
    void preferences.load(storageKey).then(value => {
      if (active) { setEnabled(value); setState('ready'); }
    }, () => { if (active) setState('loadFailed'); });
    return () => { active = false; };
  }, [storageKey, attempt]);

  async function toggle(next: boolean) {
    setState('saving');
    const result = await preferences.save(storageKey, next);
    setEnabled(result.enabled);
    setState(result.failed ? 'saveFailed' : 'ready');
  }

  useEffect(() => {
    if (!visible || state === 'saving' || state === 'loading') return;
    const message = announce.current(edge, enabled);
    if (message) AccessibilityInfo.announceForAccessibility(message);
  }, [visible, edge, enabled, state]);

  const failed = state === 'loadFailed' || state === 'saveFailed';
  const unavailable = edge === 'unavailable';
  return <View style={styles.wrap}>
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Switch accessibilityLabel={label} value={enabled} onValueChange={toggle}
        disabled={state === 'loading' || state === 'saving' || state === 'loadFailed'} />
    </View>
    <Text style={styles.note}>Checks the outer 10% at each edge on fresh reads while this screen is open. No background alerts.</Text>
    {failed && <View style={styles.row}>
      <Text style={styles.note}>{state === 'loadFailed' ? 'Could not read this setting.' : 'Could not save this setting.'}</Text>
      <Pressable accessibilityRole="button" hitSlop={8}
        onPress={() => state === 'loadFailed' ? setAttempt(n => n + 1) : void toggle(!enabled)}>
        <Text style={styles.accent}>Retry</Text>
      </Pressable>
    </View>}
    {enabled && <View style={styles.row}>
      <Text style={[styles.note, !unavailable && edge !== 'inside' && styles.accent]}>
        {simulation ? 'Warnings paused during the price scenario.' : edgeText[edge]}
      </Text>
      {unavailable && !simulation && <Pressable accessibilityRole="button" hitSlop={8} onPress={refresh}>
        <Text style={styles.accent}>Refresh</Text>
      </Pressable>}
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  label: { flex: 1, color: semantic.text.primary, fontSize: 14, fontWeight: '600' },
  note: { flexShrink: 1, color: semantic.text.dim, fontSize: 13, lineHeight: 18 },
  accent: { color: tokens.colors.accent, fontSize: 14, fontWeight: '600' },
});
