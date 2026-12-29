import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { semantic, tokens } from '@/theme';
import { assetsOf, combinePages, cryptoGroups, cryptoLine, cryptoPage, formats, type CryptoPage } from './catalog/cryptoHub';
import type { Market, Match } from './catalog/model';
import type { useNavigationSession } from './navigationSession';
import { BrowseRows, type BrowseRow } from './PolymarketBrowseShell';
import { getPolymarketInspectionHref } from './polymarket.navigation';

type Remember = (trigger: RefObject<View | null>) => void;

function Rail({ choices, current, choose, label }: {
  choices: readonly string[]; current: string; choose: (value: string) => void; label: string;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel={label} contentContainerStyle={styles.rail}>
      {choices.map(value => (
        <Pressable key={value} accessibilityRole="button" accessibilityLabel={value} accessibilityState={{ selected: current === value }}
          onPress={() => choose(value)} style={[styles.choice, current === value && styles.selected]}>
          <Text style={current === value ? styles.activeLabel : styles.secondary}>{value}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function Icon({ uri, symbol }: { uri?: string | null; symbol: string }) {
  const [failed, setFailed] = useState<string>();
  return uri && uri !== failed
    ? <Image source={uri} contentFit="contain" style={styles.icon} onError={() => setFailed(uri)} />
    : <Text style={styles.symbol}>{symbol}</Text>;
}

function Line({ event, market, now, stale, remember }: {
  event: Match; market: Market; now: number; stale: boolean; remember: Remember;
}) {
  const router = useRouter();
  const ref = useRef<View>(null);
  const { label, target, end, status, probability } = cryptoLine(event, market, now);
  const deadline = end === null ? '' : new Date(end).toLocaleString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
  const price = probability === null ? 'No price' : probability.toLocaleString(undefined, {
    style: 'percent', maximumFractionDigits: 2,
  });
  const title = market.question || market.groupItemTitle || event.title;
  const summary = [!target ? 'Unavailable' : stale ? 'Last update' : status, deadline].filter(Boolean).join('   ');
  return (
    <Pressable ref={ref} accessibilityRole="button" disabled={!target}
      accessibilityLabel={[title, summary, label, price].filter(Boolean).join(', ')}
      accessibilityState={{ disabled: !target }} style={styles.line}
      onPress={() => {
        if (!target) return;
        remember(ref);
        router.push(getPolymarketInspectionHref(target));
      }}>
      <View style={styles.copy}>
        {title !== event.title ? <Text style={styles.primary}>{title}</Text> : null}
        <Text style={styles.secondary}>{summary}</Text>
      </View>
      <View style={styles.quote}>
        <Text style={styles.secondary}>{label || 'Outcome unavailable'}</Text>
        <Text style={styles.figure}>{price}</Text>
      </View>
    </Pressable>
  );
}

function Group({ group, now, stale, remember }: {
  group: ReturnType<typeof cryptoGroups>[number]; now: number; stale: boolean; remember: Remember;
}) {
  const [expanded, setExpanded] = useState(false);
  const { event, assets } = group;
  // Keep open contracts ahead of resolved siblings without changing SDK IDs.
  const markets = useMemo(() => {
    const open: Market[] = [];
    const other: Market[] = [];
    for (const market of group.markets) {
      (cryptoLine(event, market, now).status === 'Open' ? open : other).push(market);
    }
    return [...open, ...other];
  }, [event, group.markets, now]);
  return (
    <View style={styles.group}>
      <View style={styles.heading}>
        <Icon uri={event.image ?? event.icon} symbol={assets[0] ?? event.title?.slice(0, 2) ?? '?'} />
        <Text accessibilityRole="header" style={styles.title}>{event.title || event.slug}</Text>
      </View>
      {markets.length === 0 ? <Text style={styles.secondary}>No markets available</Text> : null}
      {(expanded ? markets : markets.slice(0, 3)).map(market => (
        <Line key={market.id} {...{ event, market, now, stale, remember }} />
      ))}
      {markets.length > 3 ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={styles.action}
          onPress={() => setExpanded(!expanded)}>
          <Text style={styles.link}>{expanded ? 'Show less' : 'All ' + markets.length + ' markets'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function CryptoHub({ session, bottom, remember }: {
  session: ReturnType<typeof useNavigationSession>; bottom: number; remember: Remember;
}) {
  const router = useRouter();
  const rounds = useRef<View>(null);
  const { state, update } = session;
  const format = formats.find(f => f === state.segment) ?? formats[0];
  const asset = format === 'Pre-market' ? undefined : state.filters[0];
  const [page, setPage] = useState<CryptoPage>({ items: [] });
  const [pending, setPending] = useState<'refresh' | 'more' | null>('refresh');
  const [error, setError] = useState<'refresh' | 'more' | null>(null);
  const [observed, setObserved] = useState(0);
  const [now, setNow] = useState(Date.now);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (cursor?: CryptoPage['cursor']) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(cursor ? 'more' : 'refresh');
    setError(null);
    try {
      const next = await cryptoPage(cursor, controller.signal);
      if (controller.signal.aborted) return;
      setPage(old => ({ ...next, items: combinePages(cursor ? old.items : [], next.items) }));
      if (!cursor) setObserved(Date.now());
      setNow(Date.now());
    } catch {
      if (!controller.signal.aborted) setError(cursor ? 'more' : 'refresh');
    } finally {
      if (!controller.signal.aborted) setPending(null);
    }
  }, []);
  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);
  useFocusedAppStateInterval(() => setNow(Date.now()), 5000, { runImmediately: true });
  const stale = !!error || now - observed > 60_000;
  const groups = useMemo(() => cryptoGroups(page.items, format, asset), [page.items, format, asset]);
  const choices = useMemo(() => {
    const seen = new Set(page.items.flatMap(assetsOf));
    if (asset) seen.add(asset);
    const preferred = ['BTC', 'ETH', 'SOL', 'XRP'];
    return ['All', ...preferred.filter(s => seen.has(s)), ...[...seen].filter(s => !preferred.includes(s)).sort()];
  }, [page.items, asset]);

  const reset = { scrollY: 0, anchorId: null, anchorIndex: 0, anchorOffset: 0 };
  const rows: BrowseRow[] = [{ id: 'filters', content: (
    <View style={styles.filters}>
      <Rail choices={formats} current={format} label="Market type"
        choose={segment => update({ ...reset, segment, filters: segment === 'Pre-market' ? [] : state.filters })} />
      {format !== 'Pre-market' ? (
        <Rail choices={choices} current={asset ?? 'All'} label="Asset"
          choose={value => update({ ...reset, filters: value === 'All' ? [] : [value] })} />
      ) : null}
    </View>
  ) }];
  if (format === 'Fast markets') rows.push({ id: 'rounds', content: (
    <Pressable ref={rounds} accessibilityRole="button" style={styles.notice}
      accessibilityLabel={asset ? 'Browse ' + asset + ' rounds' : 'Browse rounds by asset and interval'} onPress={() => {
      remember(rounds);
      router.push({ pathname: '/markets/polymarket/updown', params: { fastAsset: asset ?? 'All' } });
    }}>
      <Text style={styles.link}>{asset ? 'Browse ' + asset + ' rounds' : 'Browse rounds by asset and interval'}</Text>
      <Text style={styles.secondary}>Live, upcoming and past</Text>
    </Pressable>
  ) });
  if (stale && page.items.length) rows.push({ id: 'stale', content: (
    <Pressable accessibilityRole="button" style={styles.notice} onPress={() => void load()}>
      <Text style={styles.link}>Prices may be stale. Refresh markets</Text>
    </Pressable>
  ) });
  for (const group of groups) rows.push({
    id: group.event.id, content: <Group {...{ group, now, stale, remember }} />,
  });
  rows.push({ id: 'footer', content: (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      {pending ? <ActivityIndicator color={tokens.colors.accent} /> : error ? (
        <Pressable accessibilityRole="button" style={styles.action} onPress={() => void load(error === 'more' ? page.cursor : undefined)}>
          <Text style={styles.link}>{error === 'more' ? 'Could not load more. Retry' : 'Crypto feed unavailable. Retry'}</Text>
        </Pressable>
      ) : (
        <>
          {!groups.length ? <Text style={styles.secondary}>
            No {asset ? asset + ' ' : ''}{format.toLowerCase()} {page.cursor ? 'on these pages' : 'available'}
          </Text> : null}
          {page.cursor ? (
            <Pressable accessibilityRole="button" style={styles.action} onPress={() => void load(page.cursor)}>
              <Text style={styles.link}>Load more crypto markets</Text>
            </Pressable>
          ) : null}
          {page.limited ? <Text style={styles.secondary}>Catalog limit reached. Try a narrower search.</Text> : null}
        </>
      )}
    </View>
  ) });
  return <BrowseRows key={format + (asset ?? '')} rows={rows} session={session} bottom={bottom}
    refreshing={pending === 'refresh' && page.items.length > 0} onRefresh={() => void load()} />;
}

const styles = StyleSheet.create({
  filters: { paddingVertical: 8, gap: 4 },
  rail: { paddingHorizontal: 12, gap: 4 },
  choice: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 8 },
  selected: { backgroundColor: tokens.colors.surface },
  activeLabel: { color: tokens.colors.accent, fontWeight: '700', fontSize: 14 },
  group: { marginHorizontal: 16, paddingVertical: 14, borderTopWidth: StyleSheet.hairlineWidth, borderColor: tokens.colors.borderMuted },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 6 },
  title: { flex: 1, color: semantic.text.primary, fontWeight: '700', fontSize: 17 },
  icon: { width: 34, height: 34, borderRadius: 8 },
  symbol: { color: tokens.colors.accent, fontSize: 13, fontWeight: '700', maxWidth: '25%' },
  primary: { color: semantic.text.primary, fontSize: 15, fontWeight: '500' },
  secondary: { color: semantic.text.dim, fontSize: 13 },
  line: { flexDirection: 'row', minHeight: 52, alignItems: 'center', paddingVertical: 8, gap: 12 },
  copy: { flex: 1, gap: 4 },
  quote: { alignItems: 'flex-end', maxWidth: '35%' },
  figure: { color: semantic.text.primary, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  notice: { paddingHorizontal: 16, paddingVertical: 10 },
  action: { minHeight: 44, justifyContent: 'center' },
  link: { color: tokens.colors.accent, fontWeight: '600', fontSize: 14 },
});
