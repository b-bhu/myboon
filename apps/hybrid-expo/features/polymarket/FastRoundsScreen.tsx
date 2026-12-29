import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppTopBar, AppTopBarTitle } from '@/components/AppTopBar';
import { ActionTray } from '@/components/ui/ActionTray';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { semantic, tokens } from '@/theme';
import { fastAssets } from './catalog/config';
import { fetchFastSeries, fetchRoundPage, type RoundPage } from './catalog/crypto';
import {
  fastPairs, roundClock, roundState, type FastAsset, type FastInterval, type FastSeries, type RoundWindow,
} from './catalog/rounds';
import { useDetailBack } from './useDetailBack';

function Action({ label, press, selected }: { label: string; press: () => void; selected?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }}
      style={[styles.control, selected && styles.selected]} onPress={press}>
      <Text style={selected === false ? styles.muted : styles.link}>{label}</Text>
    </Pressable>
  );
}

export function FastRoundsScreen({ params }: { params: Record<string, unknown> }) {
  const initial = fastPairs.find(pair => pair.slug === params.seriesSlug);
  const [asset, setAsset] = useState(initial?.asset ?? fastPairs.find(pair => pair.asset === params.fastAsset)?.asset);
  const [interval, setInterval] = useState<FastInterval | undefined>(initial?.interval);
  const [directory, setDirectory] = useState<FastSeries[]>();
  const [directoryRead, setDirectoryRead] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [switching, setSwitching] = useState(false);
  const invoker = useRef<View>(null);
  const insets = useSafeAreaInsets();
  const back = useDetailBack(() => setSwitching(false));

  useFocusEffect(useCallback(() => {
    void attempt; // A retry rechecks the same directory without changing the chosen pair.
    const controller = new AbortController();
    setDirectoryRead('loading');
    void fetchFastSeries(controller.signal).then(rows => {
      if (controller.signal.aborted) return;
      setDirectoryRead('ready');
      setDirectory(previous => previous?.length === rows.length &&
        previous.every((row, i) => row.id === rows[i].id && row.slug === rows[i].slug) ? previous : rows);
    }).catch(() => {
      if (!controller.signal.aborted) setDirectoryRead('failed');
    });
    return () => controller.abort();
  }, [attempt]));

  const choices = directory?.filter(row => row.asset === asset) ?? [];
  const current = choices.find(row => row.interval === interval);
  const available = [...new Set(directory?.map(row => row.asset))];
  const switchTo = (next: FastAsset) => {
    if (!directory?.some(row => row.asset === next && row.interval === interval)) setInterval(undefined);
    setAsset(next);
    setSwitching(false);
  };
  const assets = available.map(symbol =>
    <Action key={symbol} label={fastAssets[symbol] + '  ' + symbol} selected={symbol === asset} press={() => switchTo(symbol)} />);
  const header = (
    <>
      {directoryRead === 'loading' && <ActivityIndicator accessibilityLabel="Loading assets" color={tokens.colors.accent} />}
      {directoryRead === 'failed' && <Action label="Couldn’t check available series. Retry" press={() => setAttempt(n => n + 1)} />}
      {directoryRead === 'ready' && !available.length &&
        <Action label="No series available. Refresh" press={() => setAttempt(n => n + 1)} />}
      {!!available.length && (!asset ? <>
        {params.fastAsset !== 'All' && <Text style={styles.muted}>That series is unavailable.</Text>}
        <Text accessibilityRole="header" style={styles.heading}>Choose an asset</Text>
        {assets}
      </> : <>
        <Pressable ref={invoker} accessibilityRole="button" accessibilityLabel="Switch asset"
          accessibilityValue={{ text: fastAssets[asset] }} style={styles.row} onPress={() => setSwitching(true)}>
          <Text style={styles.heading}>{fastAssets[asset]} Up or Down</Text>
          <MaterialIcons name="expand-more" color={tokens.colors.accent} size={24} />
        </Pressable>
        <View style={styles.row}>
          {choices.map(pair => <Action key={pair.slug} label={pair.interval}
            selected={pair.interval === interval} press={() => setInterval(pair.interval)} />)}
        </View>
        {!current && <Text style={styles.muted}>{!choices.length ? 'No intervals available. Switch asset.'
            : interval ? 'This interval is unavailable. Choose another interval.' : 'Choose an interval.'}</Text>}
      </>)}
    </>
  );
  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <AppTopBar
        left={<Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.control} onPress={back}>
          <MaterialIcons name="arrow-back" size={22} color={semantic.text.primary} />
        </Pressable>}
        center={<AppTopBarTitle>Fast markets</AppTopBarTitle>}
      />
      {current ? <Schedule key={current.slug + current.id} series={current} unverified={directoryRead !== 'ready'} header={header} />
        : <ScrollView contentContainerStyle={styles.content}>{header}</ScrollView>}
      <ActionTray visible={switching} onDismiss={() => setSwitching(false)} title="Switch asset" restoreFocusRef={invoker}>
        {assets}
      </ActionTray>
    </View>
  );
}

// Each direction owns a cursor and a retry. Switching the pair unmounts both,
// so a late SDK read cannot relabel a BTC window with the new asset.
function useRounds(series: FastSeries, past: boolean, enabled: boolean) {
  const [page, setPage] = useState<RoundPage>();
  const [status, setStatus] = useState<'pending' | 'ready' | 'failed' | 'moreFailed'>('pending');
  const request = useRef<AbortController | null>(null);
  const depth = useRef(1);
  const load = useCallback(async (previous?: RoundPage) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setStatus('pending');
    try {
      let result = await fetchRoundPage(series, past, controller.signal, previous);
      // Re-read the pages already expanded using the new first page's
      // cursor and anchor. Publish the entire refresh together.
      let count = previous ? depth.current + 1 : 1;
      while (!controller.signal.aborted && result.cursor && count < depth.current) {
        result = await fetchRoundPage(series, past, controller.signal, result);
        count++;
      }
      if (controller.signal.aborted) return;
      depth.current = count;
      setPage(result);
      setStatus('ready');
    } catch {
      if (!controller.signal.aborted) setStatus(previous ? 'moreFailed' : 'failed');
    }
  }, [series, past]);

  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    void load();
    return () => request.current?.abort();
  }, [enabled, load]));
  const failed = status === 'failed' || status === 'moreFailed';
  return { page, status, failed, load };
}

function Schedule({ series, unverified, header }: {
  series: FastSeries; unverified: boolean; header: React.ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [past, setPast] = useState(false);
  const invoker = useRef<View>(null);
  const [now, setNow] = useState(Date.now);
  const upcoming = useRounds(series, false, true);
  const history = useRounds(series, true, open && past);
  const listing = past ? history : upcoming;
  const pending = upcoming.status === 'pending';
  const outdated = (page?: RoundPage, at = now) => !!page && at - page.anchor >= 60_000;
  useFocusedAppStateInterval(() => {
    const at = Date.now();
    setNow(at);
    const page = upcoming.page;
    const opened = page?.rows.some(row => row.scheduled && page.anchor < row.start && row.start <= at);
    if (upcoming.status === 'ready' && (opened || outdated(page, at))) void upcoming.load();
  }, 1000, { runImmediately: true });
  useFocusEffect(useCallback(() => () => setOpen(false), []));
  const stale = unverified || upcoming.failed || (pending && !!upcoming.page) || outdated(upcoming.page);
  const windows = (upcoming.page?.rows ?? []).filter(row => row.end > now);
  const live = windows.filter(row => roundState(row, now) === 'Live');
  const next = windows.find(row => roundState(row, now) === 'Upcoming');

  function rowView(row: RoundWindow) {
    const start = new Date(row.start).toISOString();
    const end = new Date(row.end).toISOString();
    const times = start.slice(0, 10) + '  ' + start.slice(11, 16) + ' – ' +
      (start.slice(0, 10) === end.slice(0, 10) ? '' : end.slice(0, 10) + '  ') + end.slice(11, 16) + ' UTC';
    const state = roundState(row, now);
    const clock = stale && row.end > now ? 'Status unavailable' :
      (state === 'Live' ? 'Live   ' : '') + roundClock(row, now);
    return (
      <Pressable key={row.id} accessibilityRole="button" accessibilityLabel={times + '  ' + clock}
        style={styles.window} onPress={() => {
          setOpen(false);
          router.push({ pathname: '/markets/polymarket/updown', params: row.link });
        }}>
        <Text style={styles.label}>{times}</Text>
        <Text style={styles.link}>{clock}</Text>
      </Pressable>
    );
  }
  const retry = (read: typeof listing) => (
    <Action label={read.status === 'moreFailed' ? 'Couldn’t load more. Retry' : 'Couldn’t load rounds. Retry'}
      press={() => void read.load(read.status === 'moreFailed' ? read.page : undefined)} />
  );
  return (
    <>
      <ScrollView contentContainerStyle={styles.content}>
        {header}
        {stale && upcoming.page && <Text style={styles.muted}>Schedule may be out of date.</Text>}
        {pending && <ActivityIndicator accessibilityLabel="Loading rounds" color={tokens.colors.accent} />}
        {upcoming.failed && retry(upcoming)}
        {live.length === 1 ? rowView(live[0]) : !pending && !stale &&
          <Text style={styles.muted}>{live.length ? 'Current round unclear.' : 'No live round right now.'}</Text>}
        {next && rowView(next)}
        <Pressable ref={invoker} accessibilityRole="button" accessibilityLabel="Rounds" style={styles.row}
          onPress={() => setOpen(true)}>
          <Text style={styles.link}>Rounds</Text>
          <MaterialIcons name="expand-more" color={tokens.colors.accent} size={22} />
        </Pressable>
      </ScrollView>
      <ActionTray visible={open} onDismiss={() => setOpen(false)} restoreFocusRef={invoker}
        title={series.asset + ' ' + series.interval + ' rounds (UTC)'}>
        <View style={styles.row}>
          <Action label="Current and upcoming" selected={!past} press={() => setPast(false)} />
          <Action label="Past" selected={past} press={() => setPast(true)} />
        </View>
        {(listing.failed || (!past && stale) || outdated(listing.page)) && listing.page &&
          <Text style={styles.muted}>Schedule may be out of date.</Text>}
        {(past ? listing.page?.rows ?? [] : windows).map(rowView)}
        {listing.status === 'pending' ? <ActivityIndicator accessibilityLabel="Loading schedule" color={tokens.colors.accent} />
          : listing.failed ? retry(listing) : <>
            {!(past ? listing.page?.rows.length : windows.length) &&
              <Text style={styles.muted}>{past ? 'No past rounds here.' : 'No scheduled rounds here.'}</Text>}
            {listing.page?.cursor && <Action label={past ? 'Show earlier rounds' : 'Show later rounds'}
              press={() => void listing.load(listing.page)} />}
            <Action label="Refresh schedule" press={() => void listing.load()} />
          </>}
      </ActionTray>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: semantic.background.screen, flex: 1 },
  content: { padding: tokens.spacing.lg, gap: tokens.spacing.md },
  row: { minHeight: 48, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: tokens.spacing.sm },
  heading: { fontSize: 19, color: semantic.text.primary, fontWeight: '700', flexShrink: 1 },
  label: { fontSize: tokens.fontSize.md, color: semantic.text.primary },
  window: { paddingVertical: tokens.spacing.md, gap: tokens.spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth, borderColor: semantic.border.muted },
  control: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  selected: { backgroundColor: semantic.background.surfaceRaised, borderRadius: tokens.radius.md },
  link: { color: semantic.text.accentDim, fontWeight: '600', fontSize: tokens.fontSize.md },
  muted: { color: semantic.text.dim, fontSize: tokens.fontSize.md },
});
