import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import { defaults, finderOptions, validDates, type FilterKey, type Finder } from './catalog/marketFinder';
import { cleanCriteria, criteriaKey, loadSearches, persistSearches, uniqueSearches,
  type FinderCriteria, type SavedSearch } from './catalog/savedSearches';
import { searchScopes } from './catalog/universalSearch';

const fields = {
  status: 'Status', format: 'Market type', window: 'Period', probability: 'Probability',
  volume: 'Volume', depth: 'Ask depth', spread: 'Bid–ask spread',
} as const;
const keys = Object.keys(fields) as (keyof typeof fields)[];
const label = (finder: Finder, key: FilterKey) =>
  (finderOptions[key] as Record<string, string>)[finder[key]];

export type Panel = 'Filter markets' | 'Sort markets' | 'Save this search' | 'Saved searches' | 'Remove saved search?';
type Props = {
  panel: Panel | null; show: (value: Panel | null) => void;
  criteria: FinderCriteria; apply: (value: FinderCriteria) => void;
  walletKey: string | null; guest: SavedSearch[]; setGuest: (items: SavedSearch[]) => void;
  allMarkets: boolean;
};

function Action({ title, press, active, disabled, spoken }: {
  title: string; press: () => void; active?: boolean; disabled?: boolean; spoken?: string;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={spoken ?? title} disabled={disabled}
      accessibilityState={{ selected: active, disabled }} onPress={press}
      style={[s.action, active && s.selected]}>
      <Text style={disabled || active === false ? s.secondary : s.link}>{title}</Text>
    </Pressable>
  );
}

export function FinderControls({ criteria, apply, walletKey, guest, setGuest, panel, show, allMarkets }: Props) {
  const baseline = defaults(allMarkets);
  const { finder, scope, text } = criteria;
  const [draft, setDraft] = useState(criteria);
  const [advanced, setAdvanced] = useState(false);
  const [name, setName] = useState('');
  const [remove, setRemove] = useState<SavedSearch>();
  const [saved, setSaved] = useState<SavedSearch[]>(walletKey ? [] : guest);
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'writing' | 'writeFailed'>(walletKey ? 'loading' : 'ready');
  const [attempt, retry] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    let current = true;
    if (walletKey) {
      setState('loading');
      void loadSearches(AsyncStorage, walletKey).then(items => {
        if (current) { setSaved(items); setState('ready'); }
      }, () => { if (current) setState('failed'); });
    }
    return () => { current = false; alive.current = false; };
  }, [walletKey, attempt]);

  const signature = criteriaKey(criteria);
  const match = saved.find(item => criteriaKey(item.criteria) === signature);
  const applied = keys.filter(k => finder[k] !== baseline[k]);
  const summary = [text, scope === 'Everywhere' ? '' : scope, ...applied.map(k => label(finder, k))]
    .filter(Boolean).join(', ') || (allMarkets ? 'All open markets' : 'All markets');
  const busy = state === 'writing' || state === 'loading';
  const close = () => show(null);
  const open = (next: Panel) => { Keyboard.dismiss(); show(next); };
  function edit(value: FinderCriteria) {
    apply(cleanCriteria(value));
    close();
  }
  async function write(items: SavedSearch[]) {
    if (busy || state === 'failed') return;
    setState('writing');
    try {
      if (walletKey) await persistSearches(AsyncStorage, walletKey, items);
      else setGuest(items);
      if (!alive.current) return;
      setSaved(items);
      setState('ready');
      close();
    } catch {
      if (alive.current) setState('writeFailed');
    }
  }
  if (!panel) return (
    <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} style={s.rail}>
      <Action title="Filters" press={() => {
        setDraft(criteria);
        setAdvanced(finder.depth !== 'all' || finder.spread !== 'all');
        open('Filter markets');
      }} />
      <Action title={label(finder, 'sort')} spoken="Sort markets" press={() => open('Sort markets')} />
      {state === 'failed'
        ? <Action title="Saved searches unavailable. Retry" press={() => retry(n => n + 1)} />
        : <>
          <Action title={match ? 'Saved' : 'Save search'} disabled={busy} press={() => {
            setName(summary.slice(0, 80));
            setRemove(match);
            open(match ? 'Remove saved search?' : 'Save this search');
          }} />
          {!!saved.length && <Action title="Saved searches" disabled={busy} press={() => open('Saved searches')} />}
        </>}
      {applied.map(k => {
        const title = k === 'window' && finder.window === 'dates' ? finder.from + ' to ' + finder.to : label(finder, k);
        return <Action key={k} title={title + ' ×'} spoken={'Remove ' + title}
          press={() => edit({ ...criteria, finder: { ...finder, [k]: baseline[k] } })} />;
      })}
      {(!!applied.length || scope !== 'Everywhere' || finder.sort !== baseline.sort) &&
        <Action title="Clear filters" press={() => edit({ text, scope: 'Everywhere', finder: baseline })} />}
    </ScrollView>
  );

  const field = (key: keyof typeof fields) => (
    <View key={key}>
      <Text style={s.header}>{fields[key]}</Text>
      <View style={s.row}>{Object.entries(finderOptions[key]).map(([value, title]) => (
        <Action key={value} title={title} active={draft.finder[key] === value}
          press={() => setDraft({ ...draft, finder: { ...draft.finder, [key]: value } })} />
      ))}</View>
      {key === 'window' && draft.finder.window === 'dates' && (['from', 'to'] as const).map(k =>
        <View key={k}>
          <Text style={s.secondary}>{k === 'from' ? 'From' : 'Through'}</Text>
          <TextInput accessibilityLabel={k === 'from' ? 'From' : 'Through'} placeholder="YYYY-MM-DD" maxLength={10}
            placeholderTextColor={semantic.text.dim} value={draft.finder[k]} style={s.input}
            onChangeText={value => setDraft({ ...draft, finder: { ...draft.finder, [k]: value } })} />
        </View>)}
    </View>
  );
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
      {panel === 'Filter markets' && <>
        <Text style={s.secondary}>Dates use event time when available, then trading deadlines. All times in UTC.</Text>
        <Text style={s.header}>Category</Text>
        <View style={s.row}>{searchScopes.map(scope =>
          <Action key={scope} title={scope} active={draft.scope === scope} press={() => setDraft({ ...draft, scope })} />)}</View>
        {keys.slice(0, -2).map(field)}
        <Action title="Advanced" active={advanced} press={() => setAdvanced(!advanced)} />
        {advanced && <>
          {field('depth')}{field('spread')}
          <Text style={s.secondary}>Depth is shares at the best ask for the side shown.</Text>
        </>}
        <View style={s.row}>
          <Action title={validDates(draft.finder) ? 'Show markets' : 'Choose a valid date range'}
            disabled={!validDates(draft.finder)} active press={() => edit(draft)} />
          <Action title="Reset" press={() => {
            setDraft({ text, scope: 'Everywhere', finder: { ...baseline, sort: finder.sort } });
            setAdvanced(false);
          }} />
        </View>
      </>}
      {panel === 'Sort markets' && (Object.keys(finderOptions.sort) as Finder['sort'][]).map(sort =>
        <Action key={sort} title={finderOptions.sort[sort]} active={finder.sort === sort}
          press={() => edit({ ...criteria, finder: { ...finder, sort } })} />)}
      {panel === 'Saved searches' && saved.map(item =>
        <View key={criteriaKey(item.criteria)} style={s.row}>
          <Action title={item.name} spoken={'Open saved search ' + item.name} press={() => edit(item.criteria)} />
          <Action title="Remove" spoken={'Remove saved search ' + item.name}
            press={() => { setRemove(item); open('Remove saved search?'); }} />
        </View>)}
      {panel === 'Save this search' && <>
        <Text style={s.secondary}>{summary}</Text>
        <TextInput accessibilityLabel="Search name" value={name} onChangeText={setName} maxLength={80} style={s.input} />
        <Text style={s.secondary}>{walletKey ? 'Saved for this wallet on this device.' : 'Guest searches last for this session.'}
          {' '}Relative dates update when reopened.</Text>
        <Action title="Save search" disabled={busy} press={() => {
          void write(uniqueSearches([{ name: name.trim() || summary, criteria }, ...saved]));
        }} />
      </>}
      {panel === 'Remove saved search?' && remove && <>
        <Text style={s.header}>{remove.name}</Text>
        <Action title="Remove search" disabled={busy} press={() => { void write(saved.filter(item => item !== remove)); }} />
      </>}
      {state === 'writing' && <ActivityIndicator color={tokens.colors.accent} />}
      {state === 'writeFailed' && <Text accessibilityLiveRegion="polite" style={s.secondary}>
        Couldn’t update saved searches. Try again.
      </Text>}
      <Action title="Cancel" press={close} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  content: { gap: tokens.spacing.sm, paddingBottom: tokens.spacing.lg },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  rail: { flexShrink: 0, flexGrow: 0 },
  action: { minHeight: 44, paddingHorizontal: 10, justifyContent: 'center', borderRadius: tokens.radius.md, maxWidth: '100%' },
  selected: { backgroundColor: tokens.colors.surface },
  input: { minHeight: 46, paddingHorizontal: 12, backgroundColor: semantic.background.lift, color: semantic.text.primary },
  link: { color: semantic.text.accentDim, fontWeight: '600' },
  secondary: { color: semantic.text.dim },
  header: { color: semantic.text.primary, fontWeight: '700', fontSize: tokens.fontSize.md },
});
