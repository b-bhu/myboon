import { useRouter } from 'expo-router';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import { BrowseRows, type BrowseRow } from './PolymarketBrowseShell';
import { DiscoverCard } from './DiscoverCards';
import { useOddsFormat } from '@/hooks/useOddsFormat';
import { formatPreviewOdds } from './previewOdds';
import { CompetitionScreen } from './CompetitionScreen';
import { confirmedFinish, fixtureStart } from './catalog/discoverHome';
import { previewFor } from './catalog/feed';
import type { Match } from './catalog/model';
import { directorySports, eventSport, sectionEvents, sections, tournamentTarget } from './catalog/sportsDirectory';
import type { useNavigationSession } from './navigationSession';
import { getPolymarketInspectionHref, getPolymarketMarketHref, sportForMarketSlug } from './polymarket.navigation';
import { useSportsDirectory } from './useSportsDirectory';

type Remember = (ref: RefObject<View | null>) => void;

function Action({ text, onPress, active }: { text: string; onPress: () => void; active?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={text} onPress={onPress}
      accessibilityState={active === undefined ? undefined : { selected: active }}
      style={[s.action, active && s.selected]}>
      <Text style={active === false ? s.body : s.link}>{text}</Text>
    </Pressable>
  );
}

function EventRow({ event, now, observed, remember, fresh }: {
  event: Match; now: number; observed: number; remember: Remember; fresh: boolean;
}) {
  const router = useRouter();
  const trigger = useRef<View>(null);
  const [expanded, setExpanded] = useState(false);
  const links = useRef(new Map<string, View>());
  const { format } = useOddsFormat();
  const item = previewFor(event, observed);
  const name = event.sports.sport?.name || eventSport(event);
  const match = event.markets.some(m => m.sports.sportsMarketType === 'moneyline');
  const open = (source: RefObject<View | null>) => {
    if (!event.slug) return;
    remember(source);
    router.push(item?.type === 'match' && !item.inspectFixture && sportForMarketSlug(event.slug)
      ? getPolymarketMarketHref(event.slug)
      : { pathname: '/markets/polymarket/inspect', params: { previewEventId: event.id, fixtureSlug: event.slug } });
  };
  const finished = confirmedFinish(event, now);
  if (!finished && item?.type === 'match' && item.status !== 'n/a') return (
    <DiscoverCard item={item} prices={{}} now={now} connected={fresh} league={name} onOpen={open} />
  );
  const start = fixtureStart(event);
  const time = Number.isFinite(start) ? new Date(start).toLocaleString() : 'Time unavailable';
  const result = finished ? ['Finished', event.sports.score].filter(Boolean).join('  ') : 'Status unavailable';
  if (match) return (
    <Pressable ref={trigger} accessibilityRole="button" disabled={!event.slug} onPress={() => open(trigger)} style={s.row}>
      <Text style={s.muted}>{name}   {time}</Text>
      <Text style={s.title}>{event.title}</Text>
      <Text style={s.body}>{result}</Text>
    </Pressable>
  );
  const lines = event.markets.filter(m => !m.state.archived);
  return (
    <View style={s.row}>
      <Text accessibilityRole="header" style={s.title}>{event.title}</Text>
      {lines.length === 0 ? <Text style={s.muted}>Markets unavailable</Text> : null}
      {(expanded ? lines : lines.slice(0, 3)).map(line => {
        const target = tournamentTarget(event, line);
        const side = target && line.outcomes[target.side];
        const price = fresh && side?.price != null && String(side.price).trim() ? Number(side.price) : null;
        const value = formatPreviewOdds(price, format, 0, 'Price unavailable');
        const text = (line.question || line.groupItemTitle || event.title) + '   '
          + (side ? side.label + ' ' + value : 'Unavailable');
        return (
          <Pressable key={line.id} ref={node => { if (node) links.current.set(line.id, node); else links.current.delete(line.id); }} accessibilityRole="button"
            disabled={!target} accessibilityState={{ disabled: !target }} accessibilityLabel={text} style={s.action}
            onPress={() => {
              if (!target) return;
              remember({ current: links.current.get(line.id) ?? null });
              router.push(getPolymarketInspectionHref(target));
            }}>
            <Text style={s.body}>{text}</Text>
          </Pressable>
        );
      })}
      {lines.length > 3 ? <Action text={expanded ? 'Show less' : 'View all ' + lines.length} onPress={() => setExpanded(!expanded)} /> : null}
    </View>
  );
}

export function SportsHub({ session, bottom, remember, fallback, follow }: {
  follow?: (league: NonNullable<ReturnType<typeof useSportsDirectory>['competition']>) => ReactNode;
  session: ReturnType<typeof useNavigationSession>; bottom: number; remember: Remember; fallback: ReactNode;
}) {
  const { state, enterLeague, update } = session;
  const { league, segment } = state;
  const sport = league ? undefined : state.filters[0];
  const query = state.sportsQuery ?? '';
  const shown = state.leagueCount ?? 24;
  const hub = useSportsDirectory(league, sport);
  const { events, pages, directory, competition, failed, retryDirectory, refresh, load, now } = hub;
  if (competition) return (
    <CompetitionScreen key={competition.key} competition={competition} hub={hub} session={session}
      follow={follow?.(competition)}
      bottom={bottom} remember={remember}
      card={(event, observed, fresh) => <EventRow {...{ event, now, observed, remember, fresh }} />} />
  );
  const sports = directorySports(directory ?? [], events);
  const rows: BrowseRow[] = [];
  const row = (id: string, content: ReactNode) => rows.push({ id, content });
  const reset = { scrollY: 0, anchorId: null, anchorIndex: 0, anchorOffset: 0 };
  const view = (next: string | null) => {
    update({ segment: next, sportsQuery: '', leagueCount: 24, ...reset });
  };
  const choose = (next?: string) => update({ filters: next ? [next] : [], segment: null, ...reset });
  const more = segment === 'More sports';
  const browse = segment === 'Browse leagues';
  const filtered = (directory ?? []).filter(c => (!sport || sport === c.sport)
    && [c.sport, c.name, ...c.aliases].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const loading = sections.some(name => pages[name]?.pending);
  const wide = !sport && !league;

  if (league && !competition && !directory && failed) return (
    <View style={s.fill}>
      <Action text="League directory unavailable. Retry" onPress={retryDirectory} />
      {fallback}
    </View>
  );
  row('title', (
    <View style={s.heading}>
      <Text style={s.headingText} accessibilityRole="header">
        {segment || (league ? 'Competition' : sport || 'All sports')}
      </Text>
      {!league ? <Action text={segment || sport ? 'All sports' : 'Browse leagues'}
        onPress={() => segment || sport ? choose() : view('Browse leagues')} />
        : segment ? <Action text="Overview" onPress={() => view(null)} /> : null}
    </View>
  ));
  if (failed) row('directory-failed', <Action text="Directory unavailable. Retry" onPress={retryDirectory} />);
  if (!directory && !failed) row('loading-directory', <ActivityIndicator color={tokens.colors.accent} />);
  if (directory && league && !competition) row('missing', <Text style={s.body}>This competition is unavailable.</Text>);

  if (!league && !segment) row('shortcuts', (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.rail}>
      {sports.slice(0, 7).map(name => <Action key={name} text={name} active={name === sport} onPress={() => choose(name)} />)}
      <Action text="More sports" onPress={() => view('More sports')} />
    </ScrollView>
  ));
  if (more) {
    for (const name of sports) row('sport-' + name, <Action text={name} onPress={() => choose(name)} />);
    row('browse', <Action text="Browse leagues" onPress={() => view('Browse leagues')} />);
  }
  if (browse || (sport && !segment)) {
    if (browse) row('lookup', (
      <TextInput value={query} onChangeText={value => update({ sportsQuery: value, leagueCount: 24 })}
        autoCorrect={false} accessibilityLabel="Find a league" placeholder="Find a league or tournament"
        placeholderTextColor={semantic.text.dim} style={s.input} />
    ));
    else row('leagues', <Action text="Browse leagues" onPress={() => view('Browse leagues')} />);
    const count = browse ? shown : 4;
    let group = '';
    const grouped = wide && browse
      ? [...filtered].sort((a, b) => sports.indexOf(a.sport) - sports.indexOf(b.sport)) : filtered;
    for (const entry of grouped.slice(0, count)) {
      if (wide && group !== entry.sport) {
        group = entry.sport;
        row('group-' + group, <Text accessibilityRole="header" style={s.title}>{group}</Text>);
      }
      const label = entry.name + '   ' + entry.sport + '   ' + entry.code.toUpperCase();
      row(entry.key, <Action text={label} onPress={() => enterLeague(entry.key)} />);
    }
    if (directory && !filtered.length) row('empty-leagues', <Text style={s.muted}>No matching competitions</Text>);
    if (browse && filtered.length > shown) row('reveal', <Action text="More leagues" onPress={() => update({ leagueCount: shown + 24 })} />);
  }

  if (!more && !browse && !league) {
    for (const name of [...sections, 'Schedule'] as const) {
      const source = name === 'Schedule' ? 'Starting soon' : name;
      if (segment && segment !== name) continue;
      const page = pages[source];
      const all = sectionEvents(events, name, now, wide && !segment);
      if (name === 'Schedule' && !all.length) continue;
      const stale = !!page?.failure || now - (page?.observed ?? 0) >= 60_000;
      const label = name === 'Live now' ? 'All live events' : name === 'Starting soon' ? 'Schedule' : 'View all';
      const overflow = all.length > 3 || page?.cursor;
      if (!segment) row('heading-' + name, (
        <View style={s.heading}>
          <Text accessibilityRole="header" style={s.headingText}>{name}</Text>
          {overflow ? <Action text={label} onPress={() => view(name)} /> : null}
        </View>
      ));
      if (stale && all.length) row('stale-' + name, <Text style={s.muted}>Last update may be out of date</Text>);
      for (const event of segment ? all : all.slice(0, 3)) {
        row(event.id, <EventRow event={event} now={now} observed={page?.observed ?? now} fresh={!stale} remember={remember} />);
      }
      if (page?.pending) row('pending-' + name, <ActivityIndicator color={tokens.colors.accent} />);
      else if (page?.failure) row('error-' + name, (
        <Action text={'Retry ' + name.toLowerCase()} onPress={() => void load(source, page.failure === 'page' ? page : undefined)} />
      ));
      else {
        if (!all.length) row('empty-' + name, <Text style={s.muted}>No matches on this page</Text>);
        if (segment && page?.cursor) row('more-' + name, <Action text="Load more" onPress={() => void load(source, page)} />);
        if (page?.limited) row('limited-' + name, <Text style={s.muted}>Showing available results</Text>);
      }
    }
  }
  return <BrowseRows key={[league, sport, segment].join('/')} rows={rows.map(item => ({
    ...item, content: <View style={s.gutter}>{item.content}</View>,
  }))} session={session} bottom={bottom} refreshing={loading && events.length > 0} onRefresh={refresh} />;
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  gutter: { marginHorizontal: 16, paddingVertical: 4 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, minHeight: 48 },
  headingText: { flex: 1, fontSize: 18, color: semantic.text.primary, fontWeight: '700' },
  link: { color: tokens.colors.accent, fontSize: 14, fontWeight: '600' },
  body: { color: semantic.text.primary, fontSize: 15 },
  muted: { color: semantic.text.dim, fontSize: 13 },
  rail: { gap: 6 },
  action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
  selected: { backgroundColor: tokens.colors.surface, borderRadius: 10 },
  row: { gap: 6, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: tokens.colors.borderMuted },
  title: { color: semantic.text.primary, fontWeight: '700', fontSize: 16 },
  input: { minHeight: 48, paddingHorizontal: 12, borderRadius: 10, backgroundColor: tokens.colors.surface, color: semantic.text.primary },
});
