import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, findNodeHandle, FlatList, Keyboard, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { ActionTray } from '@/components/ui/ActionTray';
import { semantic, tokens } from '@/theme';
import {
  mergeSearchGroups, searchFamily, searchPage, searchScopes,
  type SearchCriteria, type SearchCursor, type SearchGroup, type SearchScope,
} from './catalog/search';
import { getPolymarketInspectionHref, type PolymarketInspectionTarget } from './polymarket.navigation';
import type { Destination } from './navigationSession';
import { FinderControls, type Panel } from './FinderControls';
import { defaults, needsBooks, orderGroups, type Milestone } from './catalog/marketFinder';
import type { FinderCriteria, SavedSearch } from './catalog/savedSearches';
import { CalendarResults, shortcuts } from './CalendarResults';
import { useOddsFormat } from '@/hooks/useOddsFormat';
import { formatPreviewOdds } from './previewOdds';

type Props = {
  visible: boolean;
  onClose: () => void;
  onInspect: () => void;
  destination: Destination;
  walletKey: string | null;
  restoreFocusRef: RefObject<View | null>;
  allMarkets?: boolean;
  calendar?: boolean;
  initialCriteria?: FinderCriteria;
  dismissPanel?: RefObject<(() => boolean) | null>;
};

// Never put search text or an address into the URL or analytics. A guest's
// list lasts only for that opening of the public browsing session.
const walletRecents = new Map<string, string[]>();

export function UniversalSearch({ visible, onClose, restoreFocusRef, dismissPanel, ...props }: Props) {
  const [guest, setGuest] = useState<string[]>([]);
  const [guestSaved, setGuestSaved] = useState<SavedSearch[]>([]);
  const [panel, show] = useState<Panel | null>(null);
  const [mode, setMode] = useState<boolean>();
  useLayoutEffect(() => {
    if (!visible) { show(null); setMode(undefined); }
    if (!dismissPanel) return;
    dismissPanel.current = () => {
      if (!visible || !panel) return false;
      show(null);
      return true;
    };
    return () => { dismissPanel.current = null; };
  }, [dismissPanel, visible, panel]);
  useLayoutEffect(() => { show(null); setMode(undefined); }, [props.walletKey]);
  return (
    <ActionTray visible={visible} title={panel ?? ((mode ?? (props.initialCriteria?.milestone !== undefined || props.calendar)) ? 'Calendar in UTC'
      : props.allMarkets ? 'All markets' : 'Search Polymarket')}
      onDismiss={() => panel ? show(null) : onClose()}
      restoreFocusRef={restoreFocusRef} scrollable={false} backHandledByParent>
      {visible && <SearchBody key={props.walletKey ?? 'guest'} {...props} guest={guest} setGuest={setGuest}
        panel={panel} show={show} guestSaved={guestSaved} setGuestSaved={setGuestSaved} setMode={setMode} />}
    </ActionTray>
  );
}

function Chip({ label, selected, press }: { label: string; selected: boolean; press: () => void }) {
  return (
    <Pressable accessibilityLabel={label} accessibilityRole="button" onPress={press}
      accessibilityState={{ selected }} style={[styles.chip, selected && styles.selected]}>
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

function SearchBody({ initialCriteria, walletKey, destination, onInspect, guest, setGuest, allMarkets = false, calendar, setMode,
  panel, show, guestSaved, setGuestSaved }: Pick<Props, 'initialCriteria' | 'walletKey' | 'destination' | 'onInspect' | 'allMarkets' | 'calendar'> & {
    setMode: (calendar: boolean) => void;
    guest: string[]; setGuest: (list: string[]) => void; guestSaved: SavedSearch[]; setGuestSaved: (list: SavedSearch[]) => void;
    panel: Panel | null; show: (panel: Panel | null) => void;
  }) {
  const router = useRouter();
  const key = walletKey?.toLowerCase();
  const [recent, setRecent] = useState(() => key ? walletRecents.get(key) ?? [] : guest);
  const [text, setText] = useState(initialCriteria?.text ?? '');
  const [topic, setTopic] = useState(initialCriteria?.topic);
  const [scope, setScope] = useState<SearchScope>(initialCriteria?.scope ?? (allMarkets || destination === 'Discover' ||
    (calendar && destination === 'More') ? 'Everywhere' : destination));
  const [milestone, setMilestone] = useState<Milestone | undefined>(initialCriteria?.milestone ?? (calendar ? 'all' : undefined));
  const [finder, setFinder] = useState(() => initialCriteria?.finder ?? (calendar ? { ...defaults(), sort: 'soon' as const } : defaults(allMarkets)));
  const [categories, setCategories] = useState(false);
  const query = text.trim().replace(/\s+/g, ' ');
  const criteria = { text: query, scope, ...(topic ? { topic } : {}), shortcut: null, finder, milestone };
  const quick = { Live: finder.status === 'live', Today: finder.window === 'today', Settled: finder.status === 'resolved' };
  const custom = JSON.stringify(finder) !== JSON.stringify(defaults(allMarkets));
  function apply(next: FinderCriteria) {
    setMode(!!next.milestone);
    setMilestone(next.milestone);
    setText(next.text);
    choose(next.scope);
    setTopic(next.topic);
    setFinder(next.finder);
  }

  function remember(list: string[]) {
    if (key) walletRecents.set(key, list);
    else setGuest(list);
    setRecent(list);
  }
  function commit() {
    if (query.length < 2) return;
    remember([query, ...recent.filter(q => q.toLowerCase() !== query.toLowerCase())].slice(0, 8));
  }
  function choose(next: SearchScope) {
    setScope(next);
    setTopic(undefined);
    setCategories(false);
  }
  function open(target: PolymarketInspectionTarget) {
    commit();
    Keyboard.dismiss();
    onInspect();
    router.push(getPolymarketInspectionHref(target));
  }
  return (
    <View style={styles.body}>
      <View style={panel ? styles.hidden : styles.inputRow}>
        <MaterialIcons name="search" size={21} color={semantic.text.dim} />
        <TextInput autoFocus={!allMarkets && !calendar && !initialCriteria?.text} autoCorrect={false} autoCapitalize="none" returnKeyType="search"
          placeholder="Team, coin, person, or question" placeholderTextColor={semantic.text.dim}
          accessibilityLabel="Search Polymarket" value={text} style={styles.input}
          onChangeText={value => { setText(value); setCategories(false); }} onSubmitEditing={commit} />
        {!!text && <Pressable accessibilityRole="button" accessibilityLabel="Clear search"
          onPress={() => setText('')} style={styles.icon}>
          <MaterialIcons name="cancel" color={semantic.text.dim} size={21} />
        </Pressable>}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={panel ? styles.hidden : styles.rail}
        keyboardShouldPersistTaps="handled" contentContainerStyle={styles.row}>
        <Pressable accessibilityRole="button" accessibilityLabel={scope === 'Everywhere' ? 'All categories' : scope}
          accessibilityState={{ expanded: categories }} style={[styles.chip, styles.row]}
          onPress={() => { Keyboard.dismiss(); setCategories(!categories); }}>
          <Text style={styles.accent}>{scope === 'Everywhere' ? 'All categories' : scope}</Text>
          <MaterialIcons name={categories ? 'expand-less' : 'expand-more'} size={18} color={tokens.colors.accent} />
        </Pressable>
        {topic && <Chip label={'Remove ' + topic} selected press={() => setTopic(undefined)} />}
        {scope !== 'Everywhere' && <Chip label="Everywhere" selected={false} press={() => choose('Everywhere')} />}
        {milestone ? (Object.keys(shortcuts) as (keyof typeof shortcuts)[]).map(window =>
          <Chip key={window} label={shortcuts[window]} selected={finder.window === window}
            press={() => apply({ ...criteria, milestone: 'all', finder: { ...finder, window, from: '', to: '' } })} />)
          : (['Live', 'Today', 'Settled'] as const).map(value =>
          <Chip key={value} label={value} selected={quick[value]} press={() => {
            setCategories(false);
            setFinder(value === 'Today' ? { ...finder, window: quick.Today ? 'all' : 'today', from: '', to: '' }
              : { ...finder, status: quick[value] ? defaults(allMarkets).status : value === 'Live' ? 'live' : 'resolved' });
          }} />)}
      </ScrollView>
      <FinderControls panel={panel} show={show} criteria={criteria} apply={apply} walletKey={walletKey}
        guest={guestSaved} setGuest={setGuestSaved} allMarkets={allMarkets} />
      {categories && !panel && <ScrollView keyboardShouldPersistTaps="handled">
        {searchScopes.map(name => <Chip key={name} label={name} selected={scope === name} press={() => choose(name)} />)}
      </ScrollView>}
      <View style={categories || panel ? styles.hidden : styles.results}>
        {query.length === 1 ? <Text style={styles.meta}>Enter at least two characters.</Text>
        : milestone ? <CalendarResults key={JSON.stringify(criteria)} criteria={{ ...criteria, milestone }} onInspect={open}
            clear={() => apply({ text: '', scope: 'Everywhere', milestone: 'all', finder: { ...defaults(), sort: 'soon' } })} />
        : <SearchResults key={JSON.stringify(criteria)} criteria={criteria} onInspect={open} broad={scope === 'Everywhere' && !custom}
            broaden={() => {
              if (scope === 'Everywhere' && !custom) setText('');
              choose('Everywhere');
              setFinder(defaults(allMarkets));
            }}
            landing={!query && !allMarkets && !custom && !initialCriteria?.text ? <>
              {!!recent.length && <>
                <View style={styles.row}>
                  <Text style={[styles.heading, styles.flex]}>Recent searches</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel="Clear recent searches" style={styles.control}
                    onPress={() => remember([])}><Text style={styles.accent}>Clear all</Text></Pressable>
                </View>
                {recent.map(item => <View style={styles.row} key={item}>
                  <Pressable accessibilityLabel={'Search again for ' + item} accessibilityRole="button"
                    style={[styles.control, styles.flex]} onPress={() => setText(item)}><Text style={styles.label}>{item}</Text></Pressable>
                  <Pressable accessibilityLabel={'Remove ' + item} accessibilityRole="button" style={styles.icon}
                    onPress={() => remember(recent.filter(q => q !== item))}>
                    <MaterialIcons name="close" color={semantic.text.dim} size={18} />
                  </Pressable>
                </View>)}
              </>}
              {scope === 'Everywhere' && <>
                <Text style={styles.heading}>Browse categories</Text>
                <View style={styles.wrap}>
                  {(['Sports', 'Crypto', 'Politics', 'World'] as const).map(name =>
                    <Chip key={name} label={name} selected={false} press={() => choose(name)} />)}
                </View>
              </>}
              <Text style={styles.heading}>{scope === 'Everywhere' ? 'Popular markets' : 'Popular in ' + scope}</Text>
            </> : null}
          />}
      </View>
    </View>
  );
}

type Page = {
  groups: SearchGroup[];
  cursor?: SearchCursor;
  pending: boolean;
  failed: boolean;
  limited?: boolean;
  received?: number;
};

export function SearchResults({ criteria, onInspect, broaden, broad, landing, position }: {
  position?: { scrollY: number; pages: number; remember: (scrollY: number, pages: number) => void };
  criteria: SearchCriteria;
  onInspect: (target: PolymarketInspectionTarget) => void;
  broaden: () => void;
  broad: boolean;
  landing: React.ReactNode;
}) {
  const { format } = useOddsFormat();
  const [page, setPage] = useState<Page>({ groups: [], pending: true, failed: false });
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const pending = useRef<AbortController | null>(null);
  const family = useRef<AbortController | null>(null);
  const refreshed = useRef(new Set<string>());
  const cursors = useRef(new Set<string>());
  const invoker = useRef<View | null>(null);
  const list = useRef<FlatList<SearchGroup>>(null);
  const offset = useRef(position?.scrollY ?? 0);
  const resume = useRef(position && position.scrollY > 0 ? position : undefined);
  const rememberPosition = useRef(position?.remember);
  rememberPosition.current = position?.remember;
  const { text, scope, shortcut, finder, topic } = criteria;

  // The criteria key remounts this reader on edits. Older promises may
  // finish after cancellation, including after a scope switch or sign-out.
  const load = useCallback(async (cursor?: SearchCursor) => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    if (!cursor) {
      family.current?.abort();
      family.current = null;
      setBusy(null);
      cursors.current.clear();
      refreshed.current.clear();
    }
    setPage(prev => ({ ...prev, pending: true }));
    try {
      const result = await searchPage({ text, scope, shortcut, finder, ...(topic ? { topic } : {}) }, cursor, controller.signal);
      if (controller.signal.aborted) return;
      if (cursor) cursors.current.add(cursor);
      const next = result.cursor;
      const incoming = result.groups.filter(g => !refreshed.current.has(g.id));
      if (!resume.current) rememberPosition.current?.(offset.current, cursors.current.size + 1);
      setPage(prev => ({
        received: cursor ? prev.received : Date.now(), pending: false, failed: false,
        groups: cursor ? orderGroups(mergeSearchGroups(prev.groups, incoming), finder?.sort ?? 'rank') : result.groups,
        cursor: next && !cursors.current.has(next) ? next : undefined,
        limited: result.limited || !!(next && cursors.current.has(next)),
      }));
    } catch {
      if (!controller.signal.aborted) setPage(prev => ({ ...prev, pending: false, failed: true }));
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, [text, scope, shortcut, finder, topic]);

  useEffect(() => {
    const timer = setTimeout(() => { void load(); }, text ? 250 : 0);
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
      pending.current = null;
      family.current?.abort();
    };
  }, [load, text]);

  useEffect(() => {
    const saved = resume.current;
    if (!saved || page.pending || page.failed) return;
    if (page.cursor && cursors.current.size + 1 < saved.pages) {
      void load(page.cursor);
      return;
    }
    resume.current = undefined;
    requestAnimationFrame(() => list.current?.scrollToOffset({ offset: saved.scrollY, animated: false }));
  }, [load, page]);

  useFocusEffect(useCallback(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    if (invoker.current) requestAnimationFrame(() => {
      list.current?.scrollToOffset({ offset: offset.current, animated: false });
      const node = findNodeHandle(invoker.current);
      if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
      invoker.current = null;
    });
    return () => clearInterval(timer);
  }, []));

  async function reveal(group: SearchGroup) {
    const collapse = expanded === group.id && !group.failed;
    setExpanded(collapse ? null : group.id);
    family.current?.abort();
    setBusy(null);
    if (collapse || !group.fixture || (group.expandedSource && !group.failed)) return;
    const controller = new AbortController();
    family.current = controller;
    setBusy(group.id);
    try {
      const details = await searchFamily(group.id, criteria, controller.signal);
      if (controller.signal.aborted) return;
      refreshed.current.add(group.id);
      setPage(prev => ({
        ...prev, groups: orderGroups(mergeSearchGroups(prev.groups, [details]), finder?.sort ?? 'rank'),
      }));
    } catch {
      if (!controller.signal.aborted) setPage(prev => ({
        ...prev, groups: prev.groups.map(g => g.id === group.id ? { ...g, failed: true } : g),
      }));
    } finally {
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  const stale = page.failed || (page.received !== undefined && now - page.received >= 60_000);
  const empty = !page.groups.length && !page.failed && !page.pending;
  return (
    <FlatList ref={list} data={page.groups} style={styles.results}
      onScrollBeginDrag={() => { resume.current = undefined; }}
      onScroll={event => {
        if (resume.current) return;
        offset.current = Math.max(0, event.nativeEvent.contentOffset.y);
        rememberPosition.current?.(offset.current, cursors.current.size + 1);
      }} scrollEventThrottle={100}
      keyboardShouldPersistTaps="handled" keyExtractor={group => group.id}
      ListHeaderComponent={<>
        {landing}
        {(page.cursor || page.limited) && <Text style={styles.meta}>{page.limited
          ? 'Catalog limit reached. Narrow your search.' : 'Showing matches from loaded pages. More markets available.'}</Text>}
        {stale && !!page.groups.length && <Text accessibilityLiveRegion="polite" style={styles.meta}>
          Results may be out of date.
        </Text>}
      </>}
      renderItem={({ item }) => {
        const show = expanded === item.id;
        const compact = item.lines.length === 1 && (!item.fixture || item.expandedSource);
        return (
          <View key={item.id} style={styles.group}>
            <View style={styles.row}>
              {item.image ? <Image source={{ uri: item.image }} style={styles.image} /> : null}
              <Text style={[styles.flex, styles.label]}>{item.title}</Text>
              {!compact && <Pressable accessibilityRole="button" accessibilityLabel={'View markets for ' + item.title}
                accessibilityState={{ expanded: show }} onPress={() => { void reveal(item); }} style={styles.control}>
                <Text style={styles.accent}>{show ? 'Show less' : 'View markets'}</Text>
              </Pressable>}
            </View>
            {busy === item.id && <ActivityIndicator accessibilityLabel="Loading markets" color={tokens.colors.accent} />}
            {item.failed && <Pressable accessibilityRole="button" accessibilityLabel={'Retry markets for ' + item.title}
              onPress={() => { void reveal(item); }} style={styles.control}>
              <Text style={styles.accent}>Some markets couldn’t load. Retry</Text>
            </Pressable>}
            {(show || compact ? item.lines : item.lines.slice(0, 1)).map(line => (
              <View key={line.id} style={styles.line}>
                {line.label !== item.title && <Text style={styles.meta}>{line.label}</Text>}
                <Text style={styles.meta}>{(stale || item.failed) && line.status === 'Live' ? 'Status unavailable' : line.status}</Text>
                {finder && (line.volume !== null || Number.isFinite(line.closeTime)) && <Text style={styles.meta}>
                  {[line.volume != null ? '$' + line.volume.toLocaleString(undefined, { maximumFractionDigits: 0 }) + ' volume' : '',
                    Number.isFinite(line.closeTime) ? new Date(line.closeTime).toUTCString() : ''].filter(Boolean).join('   ')}
                </Text>}
                <View style={styles.wrap}>
                  {line.choices.map(({ target, label, probability, quote }, i) => {
                    const price = stale || item.failed || busy === item.id ? null : probability;
                    const odds = !target ? 'Unavailable' : formatPreviewOdds(price, format, 2, '');
                    const value = format === 'probability' && target && odds && price != null
                      ? price.toLocaleString(undefined, { style: 'percent', maximumFractionDigits: 2 }) : odds;
                    return (
                    <Pressable key={target?.assetId ?? i} disabled={!target} accessibilityState={{ disabled: !target }}
                      accessibilityRole="button" accessibilityLabel={'Inspect ' + line.label + ', ' + label}
                      accessibilityValue={{ text: value || 'Unavailable' }}
                      onPress={event => {
                        if (!target) return;
                        invoker.current = event.currentTarget as View;
                        onInspect(target);
                      }} style={styles.chip}>
                      <Text style={target ? styles.label : styles.meta}>{label} {value}</Text>
                      {finder && needsBooks(finder) && !stale && !item.failed && <Text style={styles.meta}>{quote
                        ? quote.depth + ' shares at ' + Number((quote.ask * 100).toFixed(6)) + '¢' +
                          (quote.spread == null ? '   No spread' : '   ' + quote.spread + '¢ spread')
                        : 'Book unavailable'}</Text>}
                    </Pressable>
                    );
                  })}
                </View>
              </View>
            ))}
          </View>
        );
      }}
      ListFooterComponent={<>
        {page.pending ? <ActivityIndicator accessibilityLabel="Searching markets" color={tokens.colors.accent} />
        : page.failed ? <Pressable accessibilityRole="button" accessibilityLabel="Retry search"
            onPress={() => { void load(page.cursor); }} style={styles.control}>
            <Text style={styles.accent}>{page.groups.length ? 'More results couldn’t load. Retry' : 'Search unavailable. Retry'}</Text>
          </Pressable> : <>
            {empty && <Text style={styles.meta}>{page.cursor ? 'No matches on this page.' : 'No matching markets.'}</Text>}
            {empty && <Pressable accessibilityRole="button" accessibilityLabel={broad && !text ? 'Refresh results' : 'Broaden search'}
              onPress={broad && !text ? () => { void load(); } : broaden} style={styles.control}>
              <Text style={styles.accent}>{!broad ? 'Search everywhere' : text ? 'Clear search' : 'Refresh results'}</Text>
            </Pressable>}
            {stale && <Chip label="Refresh results" selected={false} press={() => { void load(); }} />}
            {page.cursor && <Chip label="Show more events" selected={false} press={() => { void load(page.cursor); }} />}
          </>}
      </>}
    />
  );
}

const styles = StyleSheet.create({
  body: { flexShrink: 1, paddingHorizontal: tokens.spacing.lg, gap: tokens.spacing.sm },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: tokens.spacing.sm, borderRadius: tokens.radius.md,
    backgroundColor: semantic.background.lift, paddingLeft: tokens.spacing.md },
  input: { flex: 1, minHeight: 46, color: semantic.text.primary, fontSize: tokens.fontSize.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: tokens.spacing.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: tokens.spacing.sm },
  rail: { flexGrow: 0, flexShrink: 0 },
  chip: { minHeight: 44, paddingHorizontal: tokens.spacing.md, borderRadius: tokens.radius.md,
    backgroundColor: semantic.background.surfaceRaised, justifyContent: 'center', maxWidth: '100%' },
  selected: { backgroundColor: semantic.text.accent },
  icon: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  control: { minHeight: 44, justifyContent: 'center' },
  results: { flexShrink: 1 },
  hidden: { display: 'none' },
  flex: { flex: 1, minWidth: 0 },
  label: { color: semantic.text.primary, fontSize: tokens.fontSize.md, fontWeight: '600' },
  accent: { color: semantic.text.accentDim, fontSize: tokens.fontSize.md, fontWeight: '600' },
  heading: { color: semantic.text.dim, fontSize: tokens.fontSize.md, fontWeight: '700', marginVertical: tokens.spacing.md },
  meta: { color: semantic.text.dim, fontSize: tokens.fontSize.md },
  group: { paddingVertical: tokens.spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: semantic.border.muted },
  line: { marginTop: tokens.spacing.sm, gap: tokens.spacing.xs },
  image: { width: 34, height: 34, borderRadius: tokens.radius.md },
});
