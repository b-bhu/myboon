import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { WalletSecondarySheet } from '@/features/wallet/WalletSecondarySheet';
import { tokens } from '@/theme';
import { launchApp, type CatalogEntry } from '../apps-catalog';
import { usePhoenixShortcuts } from '../shortcuts/phoenix';
import { useMeteoraShortcuts } from '../shortcuts/meteora';
import { usePolymarketShortcuts } from '../shortcuts/polymarket';
import { useReference } from '../shortcuts/reference-cards';
import { PoolComparison } from '../shortcuts/PoolComparison';
import { byId, comparisonAvailable, comparePools, changePin, initial, launcherOrder, marketOrder, readPreferences, selection,
  type AppId, type Preferences } from '../shortcuts/preferences';
import type { ShortcutSection } from '../shortcuts/types';
import { LauncherMark } from './LauncherMark';

const c = tokens.colors;
const storage = 'apps.shortcuts.v1';
const actions: Record<AppId, string> = {
  phoenix: '24h change', meteora: 'All pools', polymarket: 'All markets', swap: 'Open swap',
  spot: 'Tokens', orca: 'Browse only', raydium: 'Browse only', kamino: 'Browse only',
};
const pressed = ({ pressed }: { pressed: boolean }) => pressed && styles.pressed;
type Props = {
  active: boolean;
  search: boolean;
  closeSearch: () => void;
  navigate: (route: CatalogEntry['route']) => void;
};

type FrameId = AppId | 'comparison';
type CardFrames = Partial<Record<FrameId, { y: number; height: number }>>;

function shownSections(prefs: Preferences) {
  return marketOrder.filter(id => prefs.pins[id] ? !!prefs.pins[id]?.length : ['phoenix','polymarket','swap'].includes(id));
}

function layoutKey(prefs: Preferences) {
  return JSON.stringify([prefs.list, comparePools(prefs), shownSections(prefs).map(id => [id, prefs.pins[id]?.length])]);
}

function useSectionRefresh(visible: boolean, retry: ShortcutSection['retry']) {
  const refresh = useRef(retry);
  useEffect(() => {
    refresh.current = retry;
  }, [retry]);
  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(() => refresh.current(), 90_000);
    return () => clearInterval(timer);
  }, [visible]);
}

export function AppsLanding({ active, search, closeSearch, navigate }: Props) {
  const [{ restored, frames, revision }, setLayout] = useState<{
    restored?: Preferences; frames: CardFrames; revision: number;
  }>({ frames: {}, revision: 0 });
  const prefs = restored ?? initial;
  const [viewport, setViewport] = useState({ y: 0, height: 0 });
  function setPrefs(next: Preferences) {
    setLayout(previous => layoutKey(previous.restored ?? initial) === layoutKey(next)
      ? { ...previous, restored: next }
      : { restored: next, frames: {}, revision: previous.revision + 1 });
  }
  const [edit, setEdit] = useState(false);
  const [query, setQuery] = useState('');
  const [failed, setFailed] = useState<AppId | null>(null);
  const [storageError, setStorageError] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const writes = useRef(Promise.resolve());
  const { width, fontScale } = useWindowDimensions();
  const columns = width < 350 || fontScale > 1.16 ? 3 : 4;
  const size = Math.min(76, Math.round((width - 20) / columns * 0.74));
  const [hasOpened, setHasOpened] = useState(active);
  useEffect(() => {
    if (active) setHasOpened(true);
    else setEdit(false);
  }, [active]);
  useEffect(() => {
    if (!hasOpened) return;
    let mounted = true;
    const sub = AppState.addEventListener('change', state => setForeground(state === 'active'));
    setForeground(AppState.currentState === 'active');
    AsyncStorage.getItem(storage).then(value => {
      if (mounted) setPrefs(readPreferences(value));
    }).catch(() => {
      if (mounted) { setPrefs(initial); setStorageError(true); }
    });
    return () => { mounted = false; sub.remove(); };
  }, [hasOpened]);

  function save(next: Preferences) {
    if (!restored) return;
    setPrefs(next);
    writes.current = writes.current.then(() => AsyncStorage.setItem(storage, JSON.stringify(next)))
      .then(() => setStorageError(false)).catch(() => setStorageError(true));
  }
  function close() { setQuery(''); closeSearch(); setEdit(false); }
  function open(id: AppId) {
    close();
    setFailed(launchApp(byId[id], navigate));
  }
  const enabled = active && foreground && !!restored && !search;
  const pins = prefs.pins;
  const shown = shownSections(prefs);
  const compare = comparePools(prefs);
  function measure(id: FrameId) {
    return ({ nativeEvent: { layout: { y, height } } }: LayoutChangeEvent) => {
      setLayout(previous => {
        if (previous.revision !== revision) return previous;
        const frame = previous.frames[id];
        if (frame?.y === y && frame.height === height) return previous;
        return { ...previous, frames: { ...previous.frames, [id]: { y, height } } };
      });
    };
  }
  function visibleCard(id: FrameId) {
    const frame = frames[id];
    return enabled && !edit && (id === 'comparison' ? compare : shown.includes(id)) && viewport.height > 0 && !!frame && frame.height > 0
      && frame.y < viewport.y + viewport.height && frame.y + frame.height > viewport.y;
  }
  const editing = enabled && edit;
  const showPhoenix = visibleCard('phoenix');
  const comparing = visibleCard('comparison');
  const showMeteora = comparing || visibleCard('meteora');
  const sections: Record<AppId, ShortcutSection> = {
    phoenix: usePhoenixShortcuts(showPhoenix, showPhoenix),
    meteora: useMeteoraShortcuts(showMeteora || editing, pins.meteora?.map(item => item.id), visibleCard('meteora'),
      visibleCard('meteora') || editing),
    polymarket: usePolymarketShortcuts(visibleCard('polymarket') || editing, pins.polymarket?.map(item => item.id)),
    swap: useReference('swap', visibleCard('swap'), () => open('swap')),
    spot: useReference('spot', visibleCard('spot'), () => open('spot')),
    orca: useReference('orca', comparing || visibleCard('orca'), () => open('orca')),
    raydium: useReference('raydium', comparing || visibleCard('raydium'), () => open('raydium')),
    kamino: useReference('kamino', visibleCard('kamino'), () => open('kamino')),
  };
  // Polymarket and Swap manage their own expiry.
  useSectionRefresh(showPhoenix, sections.phoenix.retry);
  useSectionRefresh(showMeteora, sections.meteora.retry);

  if (!hasOpened && !active) return null;
  const filtered = launcherOrder.filter(id => {
    const app = byId[id];
    return [app.name, app.purpose, app.task].join(' ').toLowerCase().includes(query.trim().toLowerCase());
  });
  function appRow(id: AppId) {
    const app = byId[id];
    return <Pressable key={id} accessibilityRole="button" onPress={() => open(id)}
      style={state => [styles.entry, pressed(state)]}>
      <LauncherMark id={id} size={38} />
      <View style={styles.grow}><Text style={styles.name}>{app.name}</Text><Text style={styles.dim}>{app.purpose}</Text></View>
      <MaterialIcons name="chevron-right" color={c.textDim} size={20} />
    </Pressable>;
  }
  return <>
    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}
      scrollEventThrottle={16}
      onLayout={({ nativeEvent: { layout: { height } } }) => {
        setViewport(previous => previous.height === height ? previous : { ...previous, height });
      }}
      onScroll={({ nativeEvent: { contentOffset, layoutMeasurement } }) => {
        const y = contentOffset.y;
        const height = layoutMeasurement.height;
        setViewport(previous => previous.y === y && previous.height === height ? previous : { y, height });
      }}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>Apps</Text>
        <View style={styles.toggle}>
          {[false, true].map(list => <Pressable key={String(list)} accessibilityRole="button"
            accessibilityLabel={list ? 'List view' : 'Grid view'} accessibilityState={{ selected: prefs.list === list }}
            onPress={() => save({ ...prefs, list })} style={state => [styles.control, pressed(state)]}>
            <MaterialIcons name={list ? 'format-list-bulleted' : 'grid-view'} size={22} color={list === prefs.list ? c.accent : c.textDim} />
          </Pressable>)}
        </View>
      </View>
      {prefs.list ? launcherOrder.map(appRow) : <View style={styles.grid}>
        {launcherOrder.map(id => <Pressable key={id} accessibilityRole="button" accessibilityLabel={byId[id].name}
          accessibilityHint={byId[id].purpose} onPress={() => open(id)}
          style={state => [styles.tile, { width: columns === 4 ? '25%' : '33.33%' }, pressed(state)]}>
          <LauncherMark id={id} size={size} />
          <Text style={[styles.label, { fontSize: width < 390 ? 12 : 14 }]}>{byId[id].name}</Text>
        </Pressable>)}
      </View>}
      {failed && <Text accessibilityRole="alert" style={styles.dim}>Could not open {byId[failed].name}. Tap it to retry.</Text>}
      <View style={[styles.heading, styles.section]}>
        <Text accessibilityRole="header" style={styles.subtitle}>Market shortcuts</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Edit shortcuts" disabled={!restored}
          accessibilityState={{ disabled: !restored }} onPress={() => setEdit(true)}
          style={state => [styles.edit, pressed(state)]}>
          <MaterialIcons name="edit" color={c.accent} size={16} /><Text style={styles.action}>Edit</Text>
        </Pressable>
      </View>
      {storageError && <Pressable accessibilityRole="button" style={styles.edit} onPress={() => save(prefs)}>
        <Text style={styles.action}>Couldn’t save shortcuts. Tap to retry.</Text>
      </Pressable>}
      {compare && <View key={`comparison:${revision}`} testID="shortcut-comparison" onLayout={measure('comparison')}>
        <PoolComparison sections={sections} open={open} />
      </View>}
      {!compare && !shown.length && <Pressable accessibilityRole="button" style={styles.entry} onPress={() => setEdit(true)}>
        <Text style={styles.action}>Choose your first market</Text>
      </Pressable>}
      {shown.map(id => {
        const section = sections[id];
        const { ids, visible, unavailable } = selection(prefs, id, section);
        const live = visibleCard(id);
        // Replacing a scrolled-away compact row with a taller placeholder would
        // put the card back into view and trigger another read at the same offset.
        const height = frames[id]?.height;
        const reserve = !live && height ? { height, overflow: 'hidden' as const } : undefined;
        return <View key={`${revision}:${id}`} style={[styles.card, id === 'phoenix' && styles.perps, reserve]}
          testID={'shortcut-' + id} onLayout={measure(id)}>
          {(id === 'phoenix' || id === 'meteora' || id === 'polymarket' || (live && (!visible.length || !!section.error))) &&
          <Pressable accessibilityRole="button" onPress={() => open(id)} style={state => [styles.head, pressed(state)]}>
            <LauncherMark id={id} size={22} />
            <Text style={[styles.name, styles.grow]}>{byId[id].name}{id === 'phoenix' ? ' perps' : ''}</Text>
            <Text style={styles.link}>{actions[id]}</Text><MaterialIcons name="chevron-right" size={16} color={c.accent} />
          </Pressable>}
          {live && visible.length > 0 && section.render(visible)}
          {!live || section.loading ? <MarketPlaceholder id={id} count={Math.max(1, ids.length)} />
            : (section.error || unavailable > 0 || !visible.length) && <Retry section={section} />}
        </View>;
      })}
    </ScrollView>
    <WalletSecondarySheet visible={active && (search || edit)} title={search ? 'Search apps' : 'Edit shortcuts'} onClose={close}>
      {search ? <>
        <TextInput style={styles.input} value={query} onChangeText={setQuery} autoFocus autoCorrect={false}
          accessibilityLabel="App or activity" placeholder="App or activity" placeholderTextColor={c.textDim} />
        {filtered.length ? filtered.map(appRow) : <Text style={styles.dim}>No matching apps</Text>}
      </> : edit ? <>
        {comparisonAvailable && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: compare }}
          onPress={() => save({ ...prefs, comparePools: !compare })} style={state => [styles.entry, pressed(state)]}>
          <MaterialIcons name="bar-chart" size={24} color={c.viridian} />
          <View style={styles.grow}><Text style={styles.option}>Compare SOL / USDC</Text>
            <Text style={styles.dim}>Liquidity and volume across three apps</Text></View>
          <MaterialIcons name={compare ? 'check' : 'add'} color={compare ? c.accent : c.textDim} size={20} />
        </Pressable>}
        {marketOrder.map(id => {
          const section = sections[id];
          const source = id === 'meteora' ? { ...section, defaults: [] } : section;
          const { options, ids } = selection(prefs, id, source);
          return <View key={id}>
            {options.map(option => {
              const selected = ids.includes(option.id);
              const missing = !section.options.some(item => item.id === option.id);
              return <Pressable key={option.id} accessibilityRole="checkbox" accessibilityState={{ checked: selected }}
                onPress={() => save(changePin(prefs, id, source, option.id))} style={state => [styles.entry, pressed(state)]}>
                <LauncherMark id={id} size={24} />
                <View style={styles.grow}><Text style={styles.option}>{option.label}</Text>
                  <Text style={styles.dim}>{byId[id].name}{missing && !section.loading ? ' unavailable' : ''}</Text></View>
                <MaterialIcons name={selected ? 'check' : 'add'} color={selected ? c.accent : c.textDim} size={20} />
              </Pressable>;
            })}
            {section.loading && !options.length ? <Text style={styles.placeholder}>Fetching {byId[id].name}…</Text>
              : !!section.error && <Retry section={section} />}
          </View>;
        })}
        {(marketOrder.some(id => prefs.pins[id]) || (comparisonAvailable && !compare)) && <Pressable accessibilityRole="button" style={styles.edit}
          onPress={() => save({
            list: prefs.list,
            pins: Object.fromEntries(Object.entries(prefs.pins).filter(([id]) => !marketOrder.includes(id as AppId))),
            comparePools: comparisonAvailable ? undefined : prefs.comparePools,
          })}><Text style={styles.action}>Restore default shortcuts</Text></Pressable>}
        <Pressable style={styles.done} accessibilityRole="button" onPress={close}><Text style={styles.action}>Done</Text></Pressable>
      </> : null}
    </WalletSecondarySheet>
  </>;
}

// Reserve the final row heights on the first visit so late data does not move tap targets.
function MarketPlaceholder({ id, count }: { id: AppId; count: number }) {
  const height = id === 'phoenix' ? 112 : id === 'meteora' ? 108 : id === 'polymarket' ? 146 : 58;
  return <View accessible accessibilityLabel={'Loading ' + byId[id].name} accessibilityState={{ busy: true }}>
    {Array.from({ length: id === 'phoenix' ? 1 : count }, (_, index) => (
      <View key={index} style={[styles.skeleton, { height }]}>
        <View style={styles.block} /><View style={[styles.block, styles.short]} />
      </View>
    ))}
  </View>;
}

function Retry({ section }: { section: ShortcutSection }) {
  return <Pressable accessibilityRole="button" style={styles.retry} onPress={section.retry}>
    <Text style={[styles.dim, styles.grow]}>{section.error || 'Market unavailable'}</Text><Text style={styles.action}>Retry</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  title: { fontWeight: '700', fontSize: 28, letterSpacing: -0.8, color: c.bone },
  subtitle: { fontWeight: '700', flexShrink: 1, fontSize: 20, letterSpacing: -0.45, color: c.bone },
  control: { height: 44, width: 42, alignItems: 'center', justifyContent: 'center' },
  toggle: { flexDirection: 'row', marginRight: -8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 17, marginHorizontal: -6, marginTop: 12 },
  tile: { alignItems: 'center', gap: 6 },
  label: { color: c.bone, fontWeight: '500', textAlign: 'center', letterSpacing: -0.25 },
  pressed: { opacity: 0.7 },
  section: { marginTop: 16, marginBottom: 6 },
  edit: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 6 },
  action: { color: c.accent, fontSize: 14, fontWeight: '600' },
  link: { color: c.accent, fontSize: 12, fontWeight: '600', marginRight: -6 },
  card: { marginTop: 8, marginBottom: 12 },
  perps: { paddingBottom: 4 },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 46, gap: 8 },
  name: { fontSize: 18, fontWeight: '600', color: c.bone, letterSpacing: -0.35 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9,
    minHeight: 52, borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.borderMuted },
  option: { color: c.bone, fontSize: 15, fontWeight: '500' },
  grow: { flex: 1 },
  dim: { color: c.textDim, fontSize: 12, lineHeight: 17 },
  retry: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 10 },
  skeleton: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    borderTopWidth: 1, borderColor: c.borderMuted },
  block: { height: 13, width: '38%', borderRadius: 5, backgroundColor: c.lift },
  short: { width: '21%' },
  placeholder: { color: c.textDim, fontSize: 13, paddingVertical: 14 },
  input: { color: c.bone, fontSize: 16, backgroundColor: c.walletCore, borderRadius: 8, paddingHorizontal: 12, minHeight: 48 },
  done: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderColor: c.accent, borderWidth: 1, borderRadius: 8 },
});
