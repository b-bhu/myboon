import { MarketCredit, useMarketCredit } from '@/components/MarketCredit';
import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { MarketHistory } from '@myboon/shared/market-data';
import type { MeteoraLiquidityActivity, MeteoraPoolTradesResponse } from '@myboon/shared/meteora/discovery';
import { activityFeed, activityPath, activityTabs, type ActivityPair, type ActivityTab } from '../meteora.activity';
import { PoolTabs } from './pool-charts';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { change24h, EXPECTED, historyWindow, HOUR, poolCloses, sampledRange, type PoolPair } from '../meteora.sampled-range';
import { METEORA_COLORS as color } from '../meteora.theme';

// Coalesce a wallet's positions in the same tier. Only public reads share a request.
const flights = new Map<string, Promise<unknown>>();
function load(path: string) {
  const prior = flights.get(path);
  if (prior) return prior;
  const request = fetchWithTimeout(resolveApiBaseUrl() + path).then(async response => {
    if (response.status === 404 || response.status === 503) return null;
    if (!response.ok) throw Error();
    return response.json();
  }).finally(() => flights.delete(path));
  flights.set(path, request);
  return request;
}

function useRead<T>(path: string | null) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ path: string; attempt: number; data?: T | null }>();
  useEffect(() => {
    if (!path) return;
    let active = true;
    void load(path).then(data => {
      if (active) setResult({ path, attempt, data: data as T | null });
    }, () => { if (active) setResult({ path, attempt }); });
    return () => { active = false; };
  }, [path, attempt]);
  const current = result?.path === path && result.attempt === attempt ? result : null;
  const state = !current ? 'Loading…' : current.data === undefined ? 'Could not load' : 'Unavailable';
  return { data: current?.data, state, retry: () => setAttempt(v => v + 1) };
}

function Line({ text, retry }: { text: string; retry?: () => void }) {
  return <View style={styles.line}>
    <Text style={styles.body}>{text}</Text>
    {retry && <Pressable accessibilityRole="button" onPress={retry} hitSlop={6}>
      <Text style={styles.retry}>Retry</Text>
    </Pressable>}
  </View>;
}

export function SampledRange({ pair, min, max, compact = false }: {
  pair: PoolPair; min?: number; max?: number; compact?: boolean;
}) {
  const [enabled, setEnabled] = useState(!compact);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    const id = setTimeout(() => setNow(Date.now()), HOUR - now % HOUR + 1000);
    return () => clearTimeout(id);
  }, [now, enabled]);
  const query = new URLSearchParams({ instrument: 'solana:pool:' + pair.pool, interval: '1h', currency: 'quote', ...historyWindow(now) });
  const { data, state, retry } = useRead<MarketHistory>(enabled ? '/market/history?' + query.toString() : null);
  const closes = data && poolCloses(data, pair, now);
  const sample = closes && sampledRange(closes, Number(min), Number(max));
  const change = closes && change24h(closes, now);
  const end = historyWindow(now).to;
  const stale = !!data && !(Date.parse(data.asOf) >= Date.parse(end));
  useMarketCredit(compact && change != null && /coingecko/i.test(data?.attribution ?? ''));
  if (compact) {
    const label = !enabled ? '24h change' : change == null ? data ? 'Unavailable' : state
      : (change > 0 ? '+' : '') + change.toFixed(1) + '%';
    return <Pressable accessibilityRole="button" accessibilityLabel={label + ' · 24h to ' + end}
      onPress={() => { setNow(Date.now()); setEnabled(true); if (enabled) retry(); }}>
      <Text style={styles.compact}>{label}</Text>
      {enabled && <Text style={styles.compact}>{change == null ? 'Retry' : (stale ? 'Stale ' : '') + end.slice(11, 16) + 'Z'}</Text>}
    </Pressable>;
  }
  const summary = sample ? (sample.share * 100).toFixed(1) + '% of sampled closes in range' : 'Range share unavailable';
  return <View style={styles.context}>
    <Text selectable style={styles.title}>Pool {pair.pool.slice(0, 5)}…{pair.pool.slice(-5)} · hourly · 7 days</Text>
    <Line text={closes ? summary : state} retry={(!sample || stale) && state !== 'Loading…' ? retry : undefined} />
    {closes && <Text style={styles.note}>
      {closes.size}/{EXPECTED} valid · {EXPECTED - closes.size} gaps · through {end.slice(0, 16).replace('T', ' ')} UTC
      {stale ? ' · Stale' : ''}
    </Text>}
    {closes && <MarketCredit style={styles.note} sources={data?.attribution} />}
  </View>;
}

export function PoolActivity(pair: ActivityPair) {
  const [tab, setTab] = useState<ActivityTab>('Recent trades');
  const [opened, setOpened] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  // Mount the second feed on demand. Retry and response state remain local to each tab.
  return <View>
    <PoolTabs options={activityTabs} value={tab} select={next => {
      if (next === 'Liquidity activity') setOpened(true);
      setNow(Date.now());
      setTab(next);
    }} />
    {activityTabs.map(name => name === 'Recent trades' || opened ?
      <View key={pair.pool + name} style={name === tab ? undefined : { display: 'none' }}>
        <ActivityPanel pair={pair} tab={name} now={now} />
      </View> : null)}
  </View>;
}

function ActivityPanel({ pair, tab, now }: { pair: ActivityPair; tab: ActivityTab; now: number }) {
  const { data, state, retry } = useRead<MeteoraPoolTradesResponse | MeteoraLiquidityActivity>(activityPath(pair.pool, tab));
  const feed = activityFeed(pair, tab, data, now);
  return <View accessibilityLiveRegion="polite">
    {tab === 'Liquidity activity' && <Text style={styles.note}>
      Recent finalized transactions only{feed?.partial ? ' · Partial scan' : ''}
    </Text>}
    {!feed ? <Line text={state} retry={state === 'Loading…' ? undefined : retry} /> : <>
      {feed.stale && <Line text={'Stale · ' + feed.stale} retry={retry} />}
      {feed.empty && <Line text={feed.empty} retry={retry} />}
      {feed.rows.map(row => {
        const liquidity = 'deposit' in row;
        return <Pressable key={row.key} accessibilityRole="link" accessibilityHint="Open transaction in Solana Explorer"
          style={styles.transaction}
          onPress={() => void Linking.openURL('https://explorer.solana.com/tx/' + encodeURIComponent(row.signature)).catch(() => {
            Alert.alert('Could not open the transaction');
          })}>
          <View style={styles.line}>
            <Text style={styles.heading}>
              <Text style={liquidity ? { color: row.deposit ? color.positive : color.negative } : undefined}>{row.title}</Text>
              {liquidity && <Text style={styles.identity}>  {row.identity}</Text>}
            </Text>
            <Text style={liquidity ? styles.title : styles.note}>{liquidity ? row.value : row.age}</Text>
          </View>
          <View style={styles.line}>
            <Text style={[styles.note, styles.detail]}>{row.detail}</Text>
            <Text style={styles.note}>{liquidity ? row.age : row.value}</Text>
          </View>
        </Pressable>;
      })}
      {tab === 'Recent trades' && <MarketCredit style={styles.note} sources="coingecko" standalone />}
    </>}
  </View>;
}

const styles = StyleSheet.create({
  transaction: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.border, paddingVertical: 10, gap: 4 },
  heading: { flex: 1, color: color.text, fontSize: 13, fontWeight: '700' },
  identity: { fontFamily: 'monospace', fontWeight: '400', fontSize: 12, color: color.textDim },
  detail: { flex: 1 },
  context: { gap: 5, paddingVertical: 10 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: color.text, fontWeight: '700', fontSize: 13 },
  body: { color: color.textDim, flex: 1, fontSize: 13, lineHeight: 19 },
  retry: { color: color.accent, paddingVertical: 5, fontWeight: '600' },
  compact: { color: color.accent, fontSize: 10, textAlign: 'right', paddingRight: 6 },
  note: { color: color.textDim, fontSize: 11 },
});
