import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { formatUsdCompact } from '@/lib/format';
import { tokens } from '@/theme';
import { Choice, Control, Rail, s, useCivicFeed, type FeedProps } from './CivicFeed';
import { BrowseRows, type BrowseRow } from './PolymarketBrowseShell';
import { civicEvents, countryByCode, type CivicEvent } from './catalog/civic';
import {
  electionChildren, electionDirectory, electionRace, electionSorts, electionStatus, readElection, type ElectionRace,
} from './catalog/electionDirectory';
import { politicsAgenda, topics, type Topic } from './catalog/politicsHub';

type Session = FeedProps['session'];
const top = { scrollY: 0, anchorId: null, anchorOffset: 0, anchorIndex: 0 };

function openRace({ state, update }: Session, id: string) {
  const { anchorId, anchorIndex, anchorOffset, scrollY } = state;
  update({ electionRace: { id, origin: { anchorId, anchorIndex, anchorOffset, scrollY } }, ...top });
}

function Heading({ race }: { race: ElectionRace }) {
  const [broken, setBroken] = useState(false);
  const { group, countries } = race.row;
  const type = race.row.event.display.electionType?.trim();
  const location = [...countries.map(c => c.name), race.office, type && type.toLowerCase() !== race.office?.toLowerCase() ? type : null]
    .filter(Boolean).join('   ');
  return <>
    {!!location && <Text style={s.meta}>{location}</Text>}
    <View style={s.row}>
      {!broken && !!group.image && <Image source={group.image} style={s.image} onError={() => setBroken(true)} />}
      <Text accessibilityRole="header" style={[s.title, s.flex]}>{group.title}</Text>
    </View>
    <Text style={s.meta}>{race.date != null ? 'Election date   ' + new Date(race.date).toISOString().slice(0, 10)
      : race.scheduled != null ? 'Event start   ' + new Date(race.scheduled).toUTCString() : 'Election date unavailable'}</Text>
    {race.volume != null && <Text style={s.meta}>Volume   {formatUsdCompact(race.volume)}</Text>}
  </>;
}

type RowProps = Pick<FeedProps, 'remember'> & { stale: boolean };
function Question({ item, candidate, remember, stale }: RowProps & {
  item: ElectionRace['lines'][number]; candidate: boolean;
}) {
  const { line, yes, name } = item;
  const status = electionStatus(line);
  const closed = status === 'Resolution confirmed' || status === 'Closed, awaiting resolution';
  const choices = candidate && yes ? [yes] : line.choices;
  return <View style={s.gap}>
    <Text style={s.label}>{candidate ? name : line.label}</Text>
    <Text style={s.meta}>{stale ? 'Last available details' : status}</Text>
    <Text style={s.meta}>{Number.isFinite(line.closeTime) ?
      'Trading cutoff   ' + new Date(line.closeTime).toUTCString() : 'Trading cutoff unavailable'}</Text>
    <View style={s.row}>{choices.map((choice, i) => <Choice key={choice.target?.assetId ?? i}
      remember={remember} stale={stale || closed} line={line} choice={choice} />)}</View>
  </View>;
}

export function ElectionCard({ race, session, remember, stale }: RowProps & {
  race: ElectionRace; session: Session;
}) {
  const { row, slate, lines } = race;
  return <View style={s.block}>
    <Pressable accessibilityRole="button" accessibilityLabel={'Open election ' + row.group.title}
      style={s.gap} onPress={() => openRace(session, row.event.id)}>
      <Heading race={race} />
      <Text style={s.action}>{slate ? 'All candidates' : 'View election questions'}</Text>
    </Pressable>
    {lines.length > 1 && !slate && <Text style={s.meta}>Each question settles separately.</Text>}
    {lines.slice(0, slate ? 3 : 2).map(item => <Question key={item.line.id}
      {...{ item, remember, stale }} candidate={slate} />)}
  </View>;
}

function RelatedQuestions({ parent, remember, now, stale }: RowProps & { parent: CivicEvent; now: number }) {
  const [attempt, retry] = useState(0);
  const [read, setRead] = useState<{ items: CivicEvent[]; loading: boolean; failed?: boolean; at?: number }>({
    items: [], loading: true,
  });
  useFocusEffect(useCallback(() => {
    void attempt;
    const request = new AbortController();
    setRead(old => ({ ...old, loading: true, failed: false }));
    void electionChildren(parent, request.signal).then(items => {
      if (!request.signal.aborted) setRead({ items, at: Date.now(), loading: false });
    }).catch(() => {
      if (!request.signal.aborted) setRead(old => ({ ...old, loading: false, failed: true }));
    });
    return () => request.abort();
  }, [parent, attempt]));
  const previous = stale || read.loading || !!read.failed || now - (read.at ?? 0) > 90_000;
  return <>
    {read.loading && <ActivityIndicator accessibilityLabel="Checking related questions" color={tokens.colors.accent} />}
    {read.failed && <Control label="Retry related questions" press={() => retry(n => n + 1)} />}
    {civicEvents(read.items.map(item => item.event), now).map(item => <View key={item.event.id} style={s.block}>
      <Text accessibilityRole="header" style={s.title}>{item.group.title}</Text>
      {electionRace(item).lines.map(entry => <Question key={entry.line.id} item={entry} remember={remember}
        candidate={false} stale={previous} />)}
    </View>)}
  </>;
}

type RaceProps = Pick<FeedProps, 'session' | 'remember' | 'bottom'> & { id: string; now: number; seed?: CivicEvent };
export function ElectionContest({ id, now, seed, session, bottom, remember }: RaceProps) {
  const [attempt, retry] = useState(0);
  const [read, setRead] = useState<{ item?: CivicEvent | null; at?: number; loading: boolean; failed?: boolean }>({ loading: true });
  const refresh = () => retry(n => n + 1);
  useFocusEffect(useCallback(() => {
    void attempt;
    const request = new AbortController();
    setRead(old => ({ ...old, loading: true, failed: false }));
    void readElection(id, request.signal).then(item => {
      if (!request.signal.aborted) setRead({ item, at: Date.now(), loading: false });
    }).catch(() => {
      if (!request.signal.aborted) setRead(old => ({ ...old, failed: true, loading: false }));
    });
    return () => request.abort();
  }, [id, attempt]));
  const current = read.item === undefined ? seed : read.item;
  const row = current && civicEvents([current.event], Math.max(now, read.at ?? 0))[0];
  const race = row && electionRace(row);
  const stale = read.loading || !!read.failed || now - (read.at ?? 0) > 90_000;
  const rows: BrowseRow[] = [{ id: 'race', content: <View style={s.block}>
    <Control label={session.state.politicsCalendar ? 'Back to calendar' : 'Back to list'} press={session.back} />
    {race && <Heading race={race} />}
    {read.loading ? <ActivityIndicator accessibilityLabel="Loading election" color={tokens.colors.accent} />
      : read.failed ? <Control label="Couldn’t load election. Retry" press={refresh} />
        : !race ? <Text style={s.meta}>Election unavailable.</Text> : null}
    {race && stale && <Text style={s.meta} accessibilityLiveRegion="polite">Election data may be stale.</Text>}
    {!read.loading && !read.failed && (stale || !race) && <Control label="Refresh election" press={refresh} />}
    {!!race && <Text style={s.meta}>{race.slate ? 'One outcome can win.' : 'Each question settles separately.'}
      {' '}Only confirmed resolution determines a payout.</Text>}
  </View> }];
  for (const item of race?.lines ?? []) {
    rows.push({ id: item.line.id, content: <View style={s.block}>
      <Question {...{ item, remember, stale }} candidate={false} />
    </View> });
  }
  if (read.item && !read.item.event.parentEventId) rows.push({ id: 'related',
    content: <RelatedQuestions parent={read.item} {...{ remember, now, stale }} /> });
  return <BrowseRows rows={rows} session={session} bottom={bottom} onRefresh={refresh} refreshing={read.loading && !!race} />;
}

export function ElectionDirectory({ session, bottom, remember, calendarRef, choose, following }: Omit<FeedProps, 'calendar'> & {
  choose: (segment: Topic, country?: string) => void;
}) {
  const { state, update } = session;
  const midterms = state.filters[1] === 'midterms';
  const feed = useCivicFeed(midterms ? 'midterms' : 'elections');
  const { electionOffice: office, electionSort: sort = 'By date', politicsCalendar: schedule } = state;
  const code = state.filters[0];
  const country = code && countryByCode(code);
  const countries = new Map(feed.events.flatMap(row => row.countries).map(c => [c.name, c.code]));
  if (country) countries.set(country.name, country.code);
  const id = state.electionRace?.id;
  if (id) return <ElectionContest key={id} {...{ session, bottom, remember, id }} now={feed.now}
    seed={feed.events.find(item => item.event.id === id)} />;
  const events = midterms ? feed.events.filter(row => row.tags.has('midterms')) : feed.events;
  const { races, offices, spotlight } = electionDirectory(events, code, office, sort);
  const visible = schedule ? politicsAgenda(races.map(r => r.row), feed.now).map(electionRace) : races;
  const rows: BrowseRow[] = [{ id: 'topics', content: <>
    <Rail items={topics} selected="Elections" label="Political topics" choose={name => choose(name as Topic, code)} />
    {following}
    <Rail label="Countries" items={['All countries', ...[...countries.keys()].sort()]}
      selected={country ? country.name : 'All countries'} choose={name => update({
        ...top, electionOffice: undefined, filters: countries.has(name) ? [countries.get(name)!] : [],
      })} />
    {!!offices.length && <Rail label="Offices and chambers" items={['All races', ...offices]}
      selected={office ?? 'All races'} choose={name => update({ ...top, electionOffice: offices.find(o => o === name) })} />}
    <View style={s.block}>
      <View style={s.row}>
        <Text accessibilityRole="header" style={[s.title, s.flex]}>
          {schedule ? 'Trading closes in UTC' : midterms ? 'US midterms' : 'Elections'}
        </Text>
        <Control label={schedule ? 'Markets' : 'Calendar'} trigger={calendarRef}
          press={() => update({ ...top, politicsCalendar: !schedule })} />
      </View>
      <Text style={s.meta}>Market probabilities are not official vote counts.</Text>
      {feed.stale && !!feed.page && <Text style={s.meta} accessibilityLiveRegion="polite">Election data is stale.</Text>}
    </View>
    {!schedule && <Rail label="Sort loaded races" items={electionSorts} selected={sort}
      choose={name => update({ ...top, electionSort: electionSorts.find(option => name === option) })} />}
  </> }];
  if (spotlight && !schedule && !feed.stale) rows.push({ id: 'featured', content: <View style={s.block}>
    <Text style={s.action}>Election spotlight</Text>
    <Control label={spotlight.row.group.title} press={() => openRace(session, spotlight.row.event.id)} />
    {spotlight.lines.slice(0, 2).map(item => item.yes?.probability != null && electionStatus(item.line) === 'Trading' &&
      <Text key={item.line.id} style={s.label}>{item.name}   {Number((item.yes.probability * 100).toFixed(2))}%</Text>)}
  </View> });
  for (const race of visible) rows.push({ id: race.row.group.id, content: <ElectionCard
    {...{ race, session, remember }} stale={feed.stale} /> });
  rows.push({ id: 'more', content: <View style={s.block}>
    {feed.loading ? <ActivityIndicator accessibilityLabel="Loading elections" color={tokens.colors.accent} />
      : feed.failure ? <Control label="Couldn’t load elections. Retry" press={feed.retry} /> : <>
        {!visible.length && <>
          <Text style={s.meta}>No matching races in the loaded events.</Text>
          <Control label="Browse all elections" press={() => update({
            ...top, filters: [], electionOffice: undefined, politicsCalendar: false,
          })} />
        </>}
        {feed.page?.cursor && <Control label="More races" press={feed.more} />}
        {feed.page?.limited && <Text style={s.meta}>Source limit reached.</Text>}
        {(feed.stale || !visible.length) && <Control label="Refresh elections" press={feed.refresh} />}
      </>}
  </View> });
  return <BrowseRows key={JSON.stringify([code, office, sort, schedule])} rows={rows} session={session}
    bottom={bottom} onRefresh={feed.refresh} refreshing={feed.loading && !!feed.page} />;
}
