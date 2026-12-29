import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { tokens } from '@/theme';
import { countryByCode, type CivicEvent } from './catalog/civic';
import { candidates, movesFor, politicsAgenda, politicalScope, topics, type Move, type Topic } from './catalog/politicsHub';
import { Control, Questions, Rail, s, useCivicFeed, type FeedProps } from './CivicFeed';
import { BrowseRows, type BrowseRow } from './PolymarketBrowseShell';
import { getPolymarketInspectionHref } from './polymarket.navigation';
import { ElectionCard, ElectionContest, ElectionDirectory } from './ElectionDirectory';
import { electionRace } from './catalog/electionDirectory';

function Change({ move, remember }: { move: Move; remember: FeedProps['remember'] }) {
  const router = useRouter();
  const ref = useRef<View>(null);
  const { line, choice, delta } = move;
  const signed = (delta > 0 ? '+' : '') + delta + ' pp';
  return <Pressable ref={ref} style={s.control} accessibilityRole="button"
    accessibilityLabel={'Inspect ' + line.label + ' ' + choice.label + ' ' + delta + ' percentage points'}
    onPress={() => { remember(ref); router.push(getPolymarketInspectionHref(choice.target!)); }}>
    <Text style={s.label}>{line.label}</Text>
    <Text style={s.action}>{choice.label}   {Number((choice.probability! * 100).toFixed(2))}%   {signed}</Text>
  </Pressable>;
}

function Movers({ items, remember, observed }: { items: CivicEvent[]; remember: FeedProps['remember']; observed: number }) {
  const input = useMemo(() => candidates(items), [items]);
  const key = JSON.stringify(input.map(m => [m.choice.target, m.choice.probability]));
  const retry = useRef<() => void>(() => {});
  const [result, setResult] = useState<Awaited<ReturnType<typeof movesFor>>>();
  const current = useRef(input);
  useEffect(() => { current.current = input; }, [input]);
  useEffect(() => {
    setResult(undefined);
    const ctrl = new AbortController();
    const read = async (batch: typeof input, prior: Move[]) => {
      const next = await movesFor(batch, observed, ctrl.signal);
      if (ctrl.signal.aborted) return;
      const moves = [...prior, ...next.moves].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
      setResult({ ...next, moves });
      retry.current = () => {
        setResult({ ...next, moves, failed: false });
        void read(next.missing, moves);
      };
    };
    void read(current.current, []);
    return () => ctrl.abort();
  }, [key, observed]);
  if (!input.length || (result && !result.moves.length && !result.failed)) return null;
  return <View style={s.block}>
    <Text style={s.title} accessibilityRole="header">24-hour movers</Text>
    <Text style={s.meta}>Percentage points across {input.length} active questions</Text>
    {!result && <ActivityIndicator accessibilityLabel="Checking changes" color={tokens.colors.accent} />}
    {result?.moves.slice(0, 3).map(move => <Change key={move.line.id} {...{ move, remember }} />)}
    {result?.failed && <Control label="Retry missing history" press={() => retry.current()} />}
  </View>;
}

export function PoliticsHub({ session, calendarRef, bottom, remember, following }: FeedProps) {
  const feed = useCivicFeed('politics');
  const { state, update } = session;
  const topic = topics.find(t => t === state.segment) ?? 'Overview';
  const schedule = !!state.politicsCalendar;
  const code = state.filters[0];
  const country = code && countryByCode(code);
  const countries = new Map(feed.events.flatMap(row => row.countries).map(c => [c.name, c.code]));
  if (country) countries.set(country.name, country.code);
  const choose = (segment: Topic, filter?: string) => update({
    segment, filters: filter ? [filter] : [], electionOffice: undefined,
    anchorId: null, anchorIndex: 0, anchorOffset: 0, scrollY: 0,
  });
  if (topic === 'Elections') return <ElectionDirectory key={state.filters[1] ?? 'elections'}
    {...{ session, calendarRef, bottom, remember, choose, following }} />;
  const raceId = state.electionRace?.id;
  if (raceId) return <ElectionContest key={raceId} id={raceId} now={feed.now} {...{ session, bottom, remember }}
    seed={feed.events.find(item => item.event.id === raceId)} />;
  const scoped = feed.events.filter(row => politicalScope(row, topic, code));
  const rows: BrowseRow[] = [{ id: 'topics', content: <>
    <Rail items={topics} selected={topic} label="Political topics" choose={t => choose(t as Topic, code)} />
    {!!countries.size && <Rail label="Countries" items={['All countries', ...[...countries.keys()].sort()]}
      selected={country ? country.name : 'All countries'} choose={name => choose(topic, countries.get(name))} />}
    <View style={s.block}>
      <View style={s.row}>
        <Text accessibilityRole="header" style={[s.title, s.flex]}>{country ? country.name : topic}</Text>
        <Control label={schedule ? 'Markets' : 'Calendar'} trigger={calendarRef} press={() => update({
          politicsCalendar: !schedule, scrollY: 0, anchorId: null, anchorIndex: 0, anchorOffset: 0,
        })} />
      </View>
      <Text style={s.meta}>Market probabilities, independent of polls and official results.</Text>
      {following}
      {feed.stale && !!feed.page && <Text accessibilityLiveRegion="polite" style={s.meta}>Market data is stale. Refresh to see current chances.</Text>}
    </View>
  </> }];
  if (!schedule && !feed.stale && scoped.length) rows.push({ id: 'movers', content: <Movers key={topic + code}
    items={scoped} remember={remember} observed={feed.observed} /> });
  const used = new Set<string>();
  function section(title: string, items: CivicEvent[]) {
    const fresh = items.filter(item => !used.has(item.group.id));
    if (!fresh.length) return;
    rows.push({ id: 'heading-' + title, content: <View style={s.block}><Text style={s.title} accessibilityRole="header">{title}</Text></View> });
    for (const item of fresh) {
      used.add(item.group.id);
      rows.push({ id: item.group.id, content: politicalScope(item, 'Elections')
        ? <ElectionCard race={electionRace(item)} session={session} stale={feed.stale} remember={remember} />
        : <Questions item={item} stale={feed.stale} remember={remember} /> });
    }
  }
  const visible = schedule ? politicsAgenda(scoped, feed.now) : scoped;
  if (!schedule && topic === 'Overview') {
    rows.push({ id: 'election-directory', content: <View style={s.block}>
      <Control label="Browse elections" press={() => choose('Elections', code)} />
      {scoped.some(item => item.tags.has('midterms') && politicalScope(item, 'Elections', 'US')) &&
        <Control label="US midterms   All races" press={() => update({
          segment: 'Elections', filters: ['US', 'midterms'], electionOffice: undefined,
          anchorId: null, anchorIndex: 0, anchorOffset: 0, scrollY: 0,
        })} />}
    </View> });
    section('Elections', scoped.filter(item => politicalScope(item, 'Elections')).slice(0, 2));
    section('Policy decisions', scoped.filter(item => politicalScope(item, 'Government')).slice(0, 2));
    section('Around the world', scoped.filter(item => politicalScope(item, 'Global politics')).slice(0, 3));
  }
  section(schedule ? 'Trading closes in UTC' : topic === 'Overview' ? 'All political markets' : topic, visible);
  rows.push({ id: 'more', content: <View style={s.block}>
    {feed.loading ? <ActivityIndicator accessibilityLabel="Loading politics" color={tokens.colors.accent} />
      : feed.failure ? <Control label="Couldn’t load markets. Retry" press={feed.retry} />
      : <>
        {!visible.length && <>
          <Text style={s.meta}>No matches in the loaded events.</Text>
          <Control label="Browse all politics" press={() => choose('Overview')} />
        </>}
        {feed.page?.cursor && <Control label="More political markets" press={feed.more} />}
        {feed.page?.limited && <Text style={s.meta}>Source limit reached.</Text>}
        {(feed.stale || !visible.length) && <Control label="Refresh politics" press={feed.refresh} />}
      </>}
  </View> });
  return <BrowseRows key={topic + code + schedule} rows={rows} session={session} bottom={bottom}
    onRefresh={feed.refresh} refreshing={feed.loading && !!feed.page} />;
}
