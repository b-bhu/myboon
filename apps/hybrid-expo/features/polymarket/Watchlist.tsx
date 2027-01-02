import AsyncStorage from '@react-native-async-storage/async-storage';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, findNodeHandle, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppTopBar, AppTopBarIconButton, AppTopBarTitle } from '@/components/AppTopBar';
import { ActionTray } from '@/components/ui/ActionTray';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { useOddsFormat } from '@/hooks/useOddsFormat';
import { formatPreviewOdds } from './previewOdds';
import { semantic, tokens } from '@/theme';
import { fetchRoundPage } from './catalog/crypto';
import { readResolution } from './catalog/marketRules';
import { matchDetails } from './catalog/family';
import { roundState } from './catalog/rounds';
import { criteriaKey, loadSearches, type FinderCriteria, type SavedSearch } from './catalog/savedSearches';
import { getPolymarketInspectionHref } from './polymarket.navigation';
import { UniversalSearch } from './UniversalSearch';
import { AlertDirectory, AlertEditor, useAlertList } from './WatchAlertPanel';
import type { AlertSubject } from './watchAlerts';
import { StorageStatus, useWatchlist, WatchAction, WatchSignIn } from './WatchSave';
import { pendingRow, sorts, watchGroups, watchKey, watchRows,
  type Sort, type WatchReads, type WatchRow, type WatchSave } from './watchlistState';

export const reads: WatchReads = {
  resolution: readResolution,
  family: (id, signal) => matchDetails({ id }, undefined, signal),
  windows: async (series, signal, now) => (await fetchRoundPage(series, false, signal, undefined, now)).rows,
};
const tabs = ['Active', 'Resolved', 'Searches'] as const;
const labelOf = (save: WatchSave) => save.kind === 'rolling' ? 'Current round' : save.label;

function useWatchRows(items: WatchSave[] | undefined) {
  const [rows, setRows] = useState<WatchRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const request = useRef<AbortController | null>(null);
  const retry = useCallback(() => setRevision(n => n + 1), []);
  const resetKey = JSON.stringify([revision, items]);
  useFocusEffect(useCallback(() => () => { request.current?.abort(); }, []));
  useFocusedAppStateInterval(async current => {
    request.current?.abort();
    if (!items?.length) { setLoading(false); setRows([]); return; }
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    const result = await watchRows(items, reads, controller.signal, Date.now(), rows);
    if (controller.signal.aborted || !current()) return;
    setRows(result);
    setLoading(false);
  }, 30_000, { resetKey, runImmediately: true });
  // Prevent an old asset from being opened if the window ends between polls.
  const boundary = Math.min(...rows.flatMap(row => row.round ? [row.round.end] : []));
  useEffect(() => {
    if (!Number.isFinite(boundary)) return;
    const timer = setTimeout(retry, Math.max(0, boundary - Date.now()));
    return () => clearTimeout(timer);
  }, [boundary, retry]);
  const visible = (items ?? []).map(item => {
    const row = rows.find(r => watchKey(r.save) === watchKey(item) && r.save.at === item.at);
    return !row || (row.round && roundState(row.round, Date.now()) !== 'Live') ? pendingRow(item)
      : loading ? { ...row, stale: true } : row;
  });
  return { rows: visible, loading, retry };
}

function SavedQueries({ wallet, show, active }: {
  wallet: string; show: (criteria: FinderCriteria, node: View | null) => void; active: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const [entries, setEntries] = useState<SavedSearch[]>();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(true);
  const nodes = useRef(new Map<string, View>());
  useFocusEffect(useCallback(() => {
    if (!active) return;
    void attempt;
    let current = true;
    setPending(true);
    void loadSearches(AsyncStorage, wallet).then(next => {
      if (current) { setEntries(next); setFailed(false); }
    }).catch(() => { if (current) setFailed(true); })
      .finally(() => { if (current) setPending(false); });
    return () => { current = false; };
  }, [wallet, attempt, active]));
  return <>
    {pending && <ActivityIndicator accessibilityLabel="Loading searches" color={tokens.colors.accent} />}
    {failed && !pending && <WatchAction label="Couldn’t read saved searches. Retry" press={() => setAttempt(n => n + 1)} />}
    {!pending && !failed && !entries?.length && <Text style={s.meta}>Save a search or calendar view to find it here.</Text>}
    {entries?.map(entry => {
      const key = criteriaKey(entry.criteria);
      return <Pressable key={key} accessibilityLabel={'Open saved search ' + entry.name} accessibilityRole="button"
        ref={node => { if (node) nodes.current.set(key, node); else nodes.current.delete(key); }}
        style={s.group} onPress={() => show(entry.criteria, nodes.current.get(key) ?? null)}>
        <Text style={s.title}>{entry.name}</Text>
        <Text style={s.meta}>{entry.criteria.scope}{entry.criteria.milestone ? '   Calendar in UTC' : ''}</Text>
      </Pressable>;
    })}
  </>;
}

function Row({ row, manage, retry, remember }: {
  row: WatchRow; manage: (save: WatchSave, node: View | null) => void; retry: () => void;
  remember: (node: View | null) => void;
}) {
  const { save, chance, delta, round, stale } = row;
  const { format } = useOddsFormat();
  const odds = formatPreviewOdds(stale ? null : chance, format, 2, '');
  const value = odds ? odds + (format === 'probability' ? ' chance' : '') : 'Chance unavailable';
  const status = stale && row.status === 'Live' ? 'Checking current round' : row.status;
  const router = useRouter();
  const trigger = useRef<View>(null);
  const openRef = useRef<View>(null);
  function open() {
    if (save.kind === 'rolling') {
      if (!round || stale || roundState(round, Date.now()) !== 'Live') { retry(); return; }
      remember(openRef.current);
      router.push({ pathname: '/markets/polymarket/updown', params: round.link });
    } else {
      remember(openRef.current);
      router.push(getPolymarketInspectionHref(save.target));
    }
  }
  const name = labelOf(save);
  return <View style={s.line}>
    <Pressable ref={openRef} accessibilityRole="button" style={s.details} onPress={open}
      accessibilityLabel={'Open ' + name + ' for ' + save.title}
      accessibilityValue={{ text: [stale && 'Stale', status, save.kind === 'outcome' && !row.final && value,
        delta != null && delta + ' percentage points since saving'].filter(Boolean).join(', ') }}>
      {save.kind === 'outcome' && save.question !== save.title && <Text style={s.meta}>{save.question}</Text>}
      <Text style={s.title}>{name}</Text>
      <Text style={s.meta}>{stale ? 'Stale   ' : ''}{status}</Text>
      {round && !stale && <Text style={s.meta}>Ends {new Date(round.end).toUTCString()}</Text>}
      {save.kind === 'outcome' && !row.final && <>
        <Text style={s.value}>{value}</Text>
        <Text style={[s.meta, delta != null && !stale && delta !== 0 &&
          { color: delta > 0 ? semantic.sentiment.positive : semantic.sentiment.negative }]}>
          {delta == null ? 'Change unavailable' : (delta > 0 ? '+' : '') + delta + ' pp since saving'}
        </Text>
      </>}
    </Pressable>
    <Pressable ref={trigger} accessibilityRole="button" accessibilityLabel={'Manage ' + name + ' for ' + save.title}
      style={s.icon} onPress={() => manage(save, trigger.current)}>
      <MaterialIcons name="more-horiz" size={24} color={tokens.colors.accent} />
    </Pressable>
  </View>;
}

type Props = {
  walletKey: string | null; onBack: () => void; onDiscover: () => void;
  initialAlerts?: boolean;
  dismissPanel: RefObject<(() => boolean) | null>;
};

export function Watchlist(props: Props) {
  return <WatchBody key={props.walletKey ?? 'guest'} {...props} />;
}

function WatchBody({ walletKey, onBack, onDiscover, dismissPanel, initialAlerts }: Props) {
  const insets = useSafeAreaInsets();
  const { format } = useOddsFormat();
  const [tab, setTab] = useState<typeof tabs[number]>('Active');
  const [category, setCategory] = useState('All');
  const [sort, setSort] = useState<Sort>('Recently saved');
  const [panel, show] = useState<WatchSave | 'sort' | 'category' | 'alerts' | undefined>(initialAlerts && walletKey ? 'alerts' : undefined);
  const [editing, edit] = useState<AlertSubject>();
  const alertBack = useRef<(() => boolean) | null>(null);
  const alerts = useAlertList(walletKey);
  const alertRef = useRef<View>(null);
  const [criteria, setCriteria] = useState<FinderCriteria>();
  const panelBack = useRef<(() => boolean) | null>(null);
  const trigger = useRef<View | null>(null);
  const inspected = useRef<View | null>(null);
  const title = useRef<View>(null);
  const sortRef = useRef<View>(null);
  const categoryRef = useRef<View>(null);
  const list = useWatchlist(walletKey);
  const feed = useWatchRows(list.items);
  const groups = watchGroups(feed.rows, tab === 'Resolved', category, sort);
  const categories = [...new Set(['All', category, ...feed.rows.map(row => row.save.category)])];
  const chosen = typeof panel === 'object' ? panel : null;
  const existing = chosen?.kind === 'outcome' ? alerts.data?.alerts.find(a => a.target.marketId === chosen.target.marketId) : null;
  const dismiss = useCallback(() => {
    if (list.saving || alerts.busy || alertBack.current?.()) return;
    if (editing) edit(undefined);
    else show(undefined);
  }, [list.saving, alerts.busy, editing]);
  const blocked = !!(panel || criteria);
  const obscured = useRef(false);
  useLayoutEffect(() => { obscured.current = blocked; }, [blocked]);
  useFocusEffect(useCallback(() => {
    if (obscured.current) return;
    const node = inspected.current ?? title.current;
    inspected.current = null;
    requestAnimationFrame(() => {
      const tag = findNodeHandle(node);
      if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
    });
  }, []));
  useLayoutEffect(() => {
    dismissPanel.current = () => {
      if (criteria) {
        if (!panelBack.current?.()) setCriteria(undefined);
      } else if (panel) {
        dismiss();
      } else return false;
      return true;
    };
    return () => { dismissPanel.current = null; };
  }, [dismissPanel, criteria, panel, dismiss]);

  return <View style={[s.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
    <View style={s.flex} accessibilityElementsHidden={blocked}
      importantForAccessibility={blocked ? 'no-hide-descendants' : 'auto'}>
      <AppTopBar left={<AppTopBarIconButton icon="arrow-back" accessibilityLabel="Back from Watchlist" onPress={onBack} />}
        right={walletKey && <Pressable ref={alertRef} accessibilityRole="button" accessibilityLabel="Watchlist alerts"
          style={s.icon} onPress={() => { trigger.current = alertRef.current; show('alerts'); }}>
          <MaterialIcons name="notifications-none" size={24} color={tokens.colors.accent} />
        </Pressable>}
        center={<View ref={title} accessible accessibilityRole="header" accessibilityLabel="Watchlist">
          <AppTopBarTitle>Watchlist</AppTopBarTitle></View>} />
      {!walletKey ? <View style={s.body}><WatchSignIn /></View> : <>
        <View style={s.rail} accessibilityRole="tablist">
          {tabs.map(name => <Pressable key={name} accessibilityRole="tab" accessibilityLabel={name}
            accessibilityState={{ selected: name === tab }} onPress={() => setTab(name)}
            style={[s.button, tab === name && s.selected]}><Text style={s.title}>{name}</Text></Pressable>)}
        </View>
        {tab !== 'Searches' && <View style={s.rail}>
          <Pressable ref={categoryRef} accessibilityRole="button" accessibilityLabel={'Filter category ' + category}
            style={s.button} onPress={() => { trigger.current = categoryRef.current; show('category'); }}>
            <Text style={s.action}>{category === 'All' ? 'All categories' : category}</Text>
          </Pressable>
          <Pressable ref={sortRef} accessibilityRole="button" accessibilityLabel={'Sort by ' + sort}
            style={s.button} onPress={() => { trigger.current = sortRef.current; show('sort'); }}>
            <Text style={s.action}>{sort}</Text>
          </Pressable>
        </View>}
        <ScrollView key={tab} contentContainerStyle={s.body}>
          {tab === 'Searches' ?
            <SavedQueries wallet={walletKey} active={!criteria} show={(value, node) => {
              trigger.current = node; setCriteria(value);
            }} /> : <>
            <StorageStatus list={list} />
            {feed.loading && <ActivityIndicator accessibilityLabel="Refreshing saved markets" color={tokens.colors.accent} />}
            {!feed.loading && feed.rows.some(row => row.stale) &&
              <WatchAction label="Some markets are stale or unavailable. Retry" press={feed.retry} />}
            {!list.loading && !list.failed && !feed.loading && list.items && !groups.length &&
              <Text style={s.meta}>{!list.items.length ? 'Save an event or outcome from a market to track it here.'
                : 'No ' + tab.toLowerCase() + ' saves in this category.'}</Text>}
            {groups.map(group => <View key={group.id} style={s.group}>
              <Text style={s.title} accessibilityRole="header">{group.title}</Text>
              {group.lines.map(row => <Row key={watchKey(row.save)} row={row} retry={feed.retry}
                remember={node => { inspected.current = node; }}
                manage={(item, node) => { trigger.current = node; show(item); }} />)}
            </View>)}
          </>}
          <WatchAction label="Discover markets" press={onDiscover} />
        </ScrollView>
      </>}
    </View>
    <ActionTray visible={!!panel} title={editing ? 'Market alert' : panel === 'alerts' ? 'Watchlist alerts'
      : panel === 'category' ? 'Category' : panel === 'sort' ? 'Sort by' : 'Manage save'}
      restoreFocusRef={trigger} onDismiss={dismiss} backHandledByParent locked={list.saving || alerts.busy}>
      <View style={s.body}>
        {editing && walletKey && <AlertEditor initial={editing} wallet={walletKey} list={alerts}
          dismiss={() => edit(undefined)} reviewBack={alertBack} />}
        {!editing && panel === 'alerts' && <AlertDirectory list={alerts} items={list.items} edit={edit} />}
        {panel === 'category' && categories.map(name => <WatchAction key={name} label={name}
          press={() => { setCategory(name); show(undefined); }} />)}
        {panel === 'sort' && sorts.map(name => <WatchAction key={name} label={name}
          press={() => { setSort(name); show(undefined); }} />)}
        {!editing && chosen && <>
          <Text style={s.title}>{chosen.title}</Text>
          <Text style={s.meta}>Saved {new Date(chosen.at).toUTCString()}</Text>
          {chosen.kind === 'outcome' && <Text style={s.meta}>{chosen.baseline == null ? 'No starting chance available'
            : 'Saved at ' + formatPreviewOdds(chosen.baseline, format, 2)}</Text>}
          {chosen.kind === 'outcome' && <>
            <WatchAction label={existing ? 'Edit alert' : 'Set alert'} disabled={list.saving} press={() => edit(chosen)} />
            {existing && <Text style={s.meta}>Removing this save keeps its alert.</Text>}
          </>}
          {list.error && <Text style={s.meta}>Couldn’t remove this save. Try again.</Text>}
          <WatchAction label={'Remove ' + labelOf(chosen)} disabled={list.loading || list.failed || list.saving}
            press={async () => { if (await list.change(chosen, 'remove')) {
              trigger.current = title.current; show(undefined);
            } }} />
        </>}
      </View>
    </ActionTray>
    <UniversalSearch walletKey={walletKey} visible={!!criteria} initialCriteria={criteria}
      destination="Discover" restoreFocusRef={trigger} dismissPanel={panelBack}
      onClose={() => setCriteria(undefined)} onInspect={() => {}} />
  </View>;
}

const s = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFillObject, backgroundColor: semantic.background.screen },
  flex: { flex: 1 },
  rail: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: tokens.spacing.md, gap: tokens.spacing.sm },
  button: { minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: tokens.spacing.sm,
    borderRadius: tokens.radius.md },
  selected: { backgroundColor: tokens.colors.primary },
  body: { padding: tokens.spacing.lg, gap: tokens.spacing.sm },
  group: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: semantic.background.lift,
    paddingVertical: tokens.spacing.md, gap: tokens.spacing.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: tokens.spacing.md },
  details: { flex: 1, minHeight: 44, gap: tokens.spacing.xs, paddingVertical: tokens.spacing.sm },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { color: semantic.text.primary, fontSize: tokens.fontSize.md, fontWeight: '700' },
  action: { color: tokens.colors.accent, fontSize: tokens.fontSize.md, fontWeight: '700' },
  meta: { color: semantic.text.dim, fontSize: tokens.fontSize.sm },
  value: { color: semantic.text.primary, fontSize: tokens.fontSize.md },
});
