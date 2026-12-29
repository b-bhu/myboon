import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { ActionTray } from '@/components/ui/ActionTray';
import { semantic, tokens } from '@/theme';
import { BrowseRows, type BrowseRow } from './PolymarketBrowseShell';
import {
  competitionRows, competitionSelection, dateLabel, fixture, localDay, midnight,
  readMatchday, shiftDay, type CompetitionTab, type Fixture,
} from './catalog/competition';
import type { Match } from './catalog/model';
import { sections, type Competition } from './catalog/sportsDirectory';
import type { useNavigationSession } from './navigationSession';
import type { useSportsDirectory } from './useSportsDirectory';

type Props = {
  follow?: ReactNode;
  competition: Competition;
  session: ReturnType<typeof useNavigationSession>;
  hub: ReturnType<typeof useSportsDirectory>;
  bottom: number;
  remember: (target: RefObject<View | null>) => void;
  card: (event: Match, observed: number, fresh: boolean) => ReactNode;
};

function Control({ text, press, selected }: { text: string; press: () => void; selected?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={text} onPress={press}
    accessibilityState={{ selected }} style={[s.control, selected && s.selected]}>
    <Text style={selected === false ? s.secondary : s.link}>{text}</Text>
  </Pressable>;
}

function Calendar({ day, choose, dismiss, trigger, title }: {
  day: string; choose: (day: string) => void; dismiss: () => void; trigger: RefObject<View | null>; title: string;
}) {
  const [month, setMonth] = useState(() => midnight(day)!);
  const move = (delta: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1));
  const monthTitle = month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  return (
    <ActionTray visible title={title} onDismiss={dismiss} restoreFocusRef={trigger}>
      <View style={s.row}>
        <Control text="Previous month" press={() => move(-1)} />
        <Text accessibilityLiveRegion="polite" style={s.title}>{monthTitle}</Text>
        <Control text="Next month" press={() => move(1)} />
      </View>
      <View style={s.row}>
        {Array.from({ length: count }, (_, i) => {
          const value = new Date(month.getFullYear(), month.getMonth(), i + 1);
          const key = localDay(value.getTime());
          return (
            <Pressable key={key} accessibilityRole="button" accessibilityLabel={key} onPress={() => choose(key)}
              accessibilityState={{ selected: key === day }} style={[s.control, key === day && s.selected]}>
              <Text style={s.secondary}>{value.toLocaleDateString(undefined, { weekday: 'short' })}</Text>
              <Text style={key === day ? s.link : s.body}>{i + 1}</Text>
            </Pressable>
          );
        })}
      </View>
    </ActionTray>
  );
}

function MatchRow({ game, card, remember, observed, fresh }: Pick<Props, 'card' | 'remember'> & {
  game: Fixture; observed: number; fresh: boolean;
}) {
  const router = useRouter();
  const trigger = useRef<View>(null);
  const { event, status, start } = game;
  const moneyline = event.markets.some(line => line.sports.sportsMarketType === 'moneyline');
  const playing = status === 'Scheduled' || status === 'Live';
  if (playing && moneyline) return <>{card(event, observed, fresh)}</>;
  const settled = event.markets.every(m => m.resolution.resolutionStatus === 'resolved'
    || ['resolved', 'settled'].includes(m.resolution.umaResolutionStatus ?? ''));
  const phase = status === 'Finished' && !settled ? 'Finished   Awaiting settlement'
    : status === 'Live' && !fresh ? 'Status unavailable' : status;
  const score = (status === 'Finished' || (status === 'Live' && fresh)) && event.sports.score;
  const context = <>
    <Text style={s.secondary}>{Number.isFinite(start) ? new Date(start).toLocaleString() : 'Time unavailable'}</Text>
    <Text style={s.body}>{phase}{score ? '   ' + score : ''}</Text>
  </>;
  if (!moneyline) {
    // Keep the actual questions and outcome IDs available for a fixture
    // without a match-result contract. Never replace it with a moneyline.
    return <View style={s.section}>{context}{card(event, observed, fresh)}</View>;
  }
  return (
    <Pressable ref={trigger} accessibilityRole="button" style={s.section} disabled={!event.slug} onPress={() => {
      if (!event.slug) return;
      remember(trigger);
      router.push({ pathname: '/markets/polymarket/inspect', params: { previewEventId: event.id, fixtureSlug: event.slug } });
    }}>
      <Text style={s.title}>{event.title}</Text>
      {context}
    </Pressable>
  );
}

type DayRead = { day: string; items: Match[]; status: 'loading' | 'failed' | 'ready'; observed: number };
const reset = { scrollY: 0, anchorId: null, anchorIndex: 0, anchorOffset: 0 };

export function CompetitionScreen({ competition, session, hub, bottom, remember, card, follow }: Props) {
  const { state, update } = session;
  const { events, now, pages, load, refresh } = hub;
  const [calendar, setCalendar] = useState(false);
  const [brokenImage, setBrokenImage] = useState(false);
  const calendarButton = useRef<View>(null);
  const [attempt, retry] = useState(0);
  const [read, setRead] = useState<DayRead>();
  const [next, setNext] = useState<'loading' | 'empty' | 'failed'>();
  const lookup = useRef<AbortController | null>(null);
  const requested = state.competitionKickoff == null ? state.localDate : localDay(state.competitionKickoff);
  // Retain the newest observation for each fixture. A date read can finish
  // before a live poll, and either can be the first to report a result.
  const observedAt = new Map<Match, number>();
  for (const name of sections) {
    const page = pages[name];
    for (const event of page?.events ?? []) observedAt.set(event, page?.observed ?? 0);
  }
  const selected = new Map(events.map(event => [event.id, event]));
  if (read && (!midnight(requested) || read.day === requested)) for (const event of read.items) {
    const other = selected.get(event.id);
    if (other && (observedAt.get(other) ?? 0) > read.observed) continue;
    selected.set(event.id, event);
    observedAt.set(event, read.observed);
  }
  const inventory = competitionRows([...selected.values()], now);
  const { date, tab, supported } = competitionSelection(inventory, now, requested, state.segment);
  const pending = sections.some(name => !pages[name] || pages[name]?.pending);
  const failed = sections.some(name => pages[name]?.failure);
  const ready = !pending || !!state.segment;
  const matches = ready && tab === 'Matches' && (supported.includes('Matches') || !!midnight(requested));
  const timestamp = midnight(date)!.getTime();
  const day = read?.day === date ? read : undefined;
  const dated = inventory.games.filter(game => localDay(game.start) === date);
  const firstStart = dated.find(game => game.status === 'Live')?.start ?? dated[0]?.start;
  const choose = (value: string, start?: number) => {
    setCalendar(false);
    const kickoff = start ?? inventory.games.find(item => localDay(item.start) === value)?.start;
    update({ localDate: value, competitionKickoff: kickoff, segment: 'Matches', ...reset });
  };

  useEffect(() => {
    // Once chosen, keep the day stable across reordering, including an empty
    // matchday. A selected fixture follows local midnight after a zone change.
    if (pending || failed || !supported.length) return;
    update({ segment: tab, localDate: date, competitionKickoff: state.competitionKickoff ?? firstStart });
  }, [date, tab, pending, failed, firstStart, state.competitionKickoff, supported.length, update]);

  useEffect(() => {
    setNext(undefined);
    if (!matches) return;
    const controller = new AbortController();
    setRead(last => last?.day === date ? { ...last, status: 'loading' }
      : { day: date, items: [], status: 'loading', observed: 0 });
    void readMatchday(competition, date, false, controller.signal).then(items => {
      if (!controller.signal.aborted) setRead({ day: date, items, status: 'ready', observed: Date.now() });
    }).catch(() => {
      if (!controller.signal.aborted) setRead(last => last && { ...last, status: 'failed' });
    });
    return () => {
      controller.abort();
      lookup.current?.abort();
    };
  }, [matches, competition, date, timestamp, attempt]);

  async function nextMatchday() {
    lookup.current?.abort();
    const controller = new AbortController();
    lookup.current = controller;
    setNext('loading');
    try {
      const rows = await readMatchday(competition, date, true, controller.signal);
      if (controller.signal.aborted) return;
      const hit = rows.length && fixture(rows[0], now);
      if (hit) choose(localDay(hit.start), hit.start);
      else setNext('empty');
    } catch {
      if (!controller.signal.aborted) setNext('failed');
    }
  }

  const rows: BrowseRow[] = [];
  const row = (id: string, content: ReactNode) => rows.push({ id, content: <View style={s.gutter}>{content}</View> });
  row('competition', <View style={s.row}>
    {competition.image && !brokenImage
      ? <Image source={competition.image} style={s.icon} contentFit="contain" onError={() => setBrokenImage(true)} />
      : <Text style={s.secondary}>{competition.code.toUpperCase()}</Text>}
    <View style={s.flex}>
      <Text accessibilityRole="header" style={s.heading}>{competition.name}</Text>
      <Text style={s.secondary}>{competition.sport}</Text>
    </View>
    {follow}
  </View>);
  if (supported.length) row('tabs', <View style={s.row}>
    {supported.map(name => <Control key={name} text={name} selected={tab === name}
      press={() => update({ segment: name, ...reset })} />)}
  </View>);

  const source = (name: CompetitionTab) => name === 'Season markets' ? 'Tournaments' : name === 'Results' ? 'Results' : 'Starting soon';
  const page = pages[source(tab)];
  const observed = page?.observed ?? 0;
  const stale = !!page?.failure || now - observed > 60_000 ||
    (matches && (day?.status === 'failed' || !!pages['Live now']?.failure));
  if (stale && (events.length || day?.items.length)) row('stale', <Text style={s.secondary}>Last update may be out of date.</Text>);
  const gameRow = (game: Fixture) => {
    const live = game.status === 'Live';
    const seen = observedAt.get(game.event) ?? observed;
    const fresh = live ? !pages['Live now']?.failure && day?.status !== 'failed' && now - seen < 60_000 : !stale;
    row('game-' + game.event.id, <MatchRow {...{ card, remember, game, observed: seen, fresh }} />);
  };
  if (matches) {
    row('dates', <>
      <View style={s.row}>
        <Text style={s.title}>{midnight(date)!.toLocaleDateString(undefined, { dateStyle: 'long' })}</Text>
        <Pressable ref={calendarButton} accessibilityRole="button" style={s.control}
          accessibilityLabel="Calendar" onPress={() => setCalendar(true)}><Text style={s.link}>Calendar</Text></Pressable>
      </View>
      <View style={s.row}>
        {[-1, 0, 1].map(offset => {
          const key = shiftDay(date, offset);
          return <Control key={key} text={dateLabel(key, now)} selected={!offset} press={() => choose(key)} />;
        })}
      </View>
    </>);
    dated.forEach(gameRow);
    if (day?.status === 'failed') row('retry-day', <Control text="Retry matchday" press={() => retry(n => n + 1)} />);
    else if (!day || day.status === 'loading') row('day-loading', <ActivityIndicator accessibilityLabel="Loading matchday" color={tokens.colors.accent} />);
    else if (!dated.length) row('empty-day', <>
      <Text style={s.secondary}>No matches on this day.</Text>
      {next === 'loading' ? <ActivityIndicator accessibilityLabel="Finding next matchday" color={tokens.colors.accent} />
        : next === 'empty' ? <Text style={s.secondary}>No later matchday listed.</Text>
        : <Control text={next === 'failed' ? 'Retry next matchday' : 'View next matchday'} press={() => void nextMatchday()} />}
    </>);
    if (inventory.unconfirmed.length) {
      row('unconfirmed', <Text accessibilityRole="header" style={s.title}>Time or status unconfirmed</Text>);
      inventory.unconfirmed.forEach(gameRow);
    }
  } else if (tab === 'Season markets') {
    for (const event of inventory.titles) row('season-' + event.id, card(event, observed, !stale));
  } else if (tab === 'Results') inventory.results.forEach(gameRow);
  if (pending) row('loading', <ActivityIndicator accessibilityLabel="Loading competition" color={tokens.colors.accent} />);
  for (const name of sections) {
    const current = pages[name];
    if (!current || current.pending) continue;
    if (current.failure) row('retry-' + name, <Control text={'Retry ' + name.toLowerCase()}
      press={() => void load(name, current.failure === 'page' ? current : undefined)} />);
    else {
      // A first page of props may have no root rows. Its continuation
      // must stay reachable even before we can show that section's tab.
      const section: CompetitionTab = name === 'Tournaments' ? 'Season markets' : name === 'Results' ? 'Results' : 'Matches';
      if (section !== tab && supported.includes(section)) continue;
      if (current.cursor) row('more-' + name,
        <Control text={'Load more ' + name.toLowerCase()} press={() => void load(name, current)} />);
      if (current.limited) row('limit-' + name, <Text style={s.secondary}>Showing available {name.toLowerCase()} only.</Text>);
    }
  }
  if (!pending && !failed && !supported.length && !matches) {
    row('empty', <Text style={s.secondary}>Nothing listed for this competition.</Text>);
  }
  return (
    <View style={s.screen}>
      <BrowseRows key={tab + date} rows={rows} session={session} bottom={bottom}
        refreshing={pending && events.length > 0} onRefresh={() => { refresh(); retry(n => n + 1); }} />
      {calendar && <Calendar title={competition.name} day={date} choose={choose} trigger={calendarButton}
        dismiss={() => setCalendar(false)} />}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  gutter: { marginHorizontal: 16, paddingVertical: 5, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  flex: { flex: 1 },
  icon: { width: 44, height: 44 },
  heading: { color: semantic.text.primary, fontSize: 19, fontWeight: '700' },
  title: { color: semantic.text.primary, fontSize: 16, fontWeight: '600' },
  body: { color: semantic.text.primary, fontSize: 14 },
  secondary: { color: semantic.text.dim, fontSize: 14 },
  control: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 7 },
  selected: { backgroundColor: semantic.background.surfaceRaised, borderRadius: tokens.radius.md },
  link: { color: semantic.text.accentDim, fontWeight: '600', fontSize: 14 },
  section: { gap: 5, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: semantic.border.muted },
});
