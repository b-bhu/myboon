import { MarketCredit } from '@/components/MarketCredit';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ContextPart, TokenContext, TokenSafetyResponse } from '@myboon/shared/tokens';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { semantic, tokens } from '@/theme';
import { checkedContext, holderDay, observationTime } from './state';

export function usePublicRead<T>(path: string | null) {
  const [count, setCount] = useState(0);
  const [result, update] = useState<{ key: string; data?: T | null }>();
  const key = count + ':' + path;
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void fetchWithTimeout(resolveApiBaseUrl() + path, { signal: controller.signal })
      .then(async response => {
        if (response.status === 404 || response.status === 503) return null;
        if (!response.ok) throw Error();
        return response.json();
      }).then(data => {
        if (!controller.signal.aborted) update({ key, data });
      }).catch(() => { if (!controller.signal.aborted) update({ key }); });
    return () => controller.abort();
  }, [key, path]);
  const current = result?.key === key ? result : null;
  const status = !current ? 'Loading…' : current.data === undefined ? 'Could not load' : 'Unavailable';
  return { data: current?.data, status, retry: () => setCount(v => v + 1) };
}

export function ReadStatus({ label, retry }: { label: string; retry: () => void }) {
  return <Pressable accessibilityRole="button" disabled={label === 'Loading…'} onPress={retry}>
    <Text style={styles.link}>{label}{label !== 'Loading…' && ' · Retry'}</Text>
  </Pressable>;
}

function authority(value: boolean | null) {
  return value == null ? 'Unavailable' : value ? 'Present' : 'Renounced';
}

export function observationLabel(context: TokenContext) {
  return context.stale ? 'Stale data' : context.rows.length ? null : 'No observations';
}

export function TokenChecks({ mint, part }: { mint: string; part: ContextPart | 'safety' }) {
  const { data, status, retry } = usePublicRead<TokenContext | TokenSafetyResponse>(
    '/tokens/' + encodeURIComponent(mint) + (part === 'safety' ? '/safety' : '/context?part=' + part));
  const failure = <ReadStatus label={status} retry={retry} />;
  if (!data) return failure;
  if (typeof data !== 'object') return failure;
  if ('status' in data) {
    if (part !== 'safety' || data.status !== 'ok' || data.safety?.token?.address !== mint
      || !data.safety.facts || !Array.isArray(data.safety.flags) || !Number.isFinite(data.fetchedAt)) return failure;
    const { safety } = data;
    return <View style={styles.rows}>
      <Text style={styles.value}>Risk · {safety.risk}</Text>
      <Text style={styles.text}>Holders · {safety.facts.holderCount?.toLocaleString() ?? 'Unavailable'}</Text>
      <Text style={styles.text}>Top 10 share · {safety.facts.top10HoldersPct == null ? 'Unavailable' : safety.facts.top10HoldersPct + '% of supply'}</Text>
      <Text style={styles.text}>Mint authority · {authority(safety.facts.mintAuthority)}</Text>
      <Text style={styles.text}>Freeze authority · {authority(safety.facts.freezeAuthority)}</Text>
      {safety.flags.map(flag => <Text key={flag.code} style={styles.text}>{flag.label}</Text>)}
      <MarketCredit style={styles.note} sources="coingecko" detail={observationTime(data.fetchedAt)} />
      {data.stale && <ReadStatus label="Stale" retry={retry} />}
    </View>;
  }
  const context = checkedContext(data, mint, part);
  if (!context || part === 'safety') return failure;
  const label = observationLabel(context);
  return <View style={styles.rows}>
    {context.symbol && <Text style={styles.value}>{context.name} · {context.symbol}</Text>}
    {!!context.note && <Text style={styles.note}>{context.note}</Text>}
    {context.rows.map((row, index) => <View key={index}>
      <View style={styles.line}><Text style={styles.text}>{part === 'holders' ? holderDay(row.name) : row.name}</Text><Text style={styles.value}>{row.value}</Text></View>
      {row.address && <Text selectable style={styles.note}>{row.address}</Text>}
    </View>)}
    <MarketCredit style={styles.note} sources={context.source} detail={observationTime(context.fetchedAt)} />
    {label && <ReadStatus label={label} retry={retry} />}
  </View>;
}

export const styles = StyleSheet.create({
  panel: { backgroundColor: semantic.background.surface, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 10 },
  section: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: semantic.border.muted },
  toggle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 48 },
  rows: { gap: 7, paddingVertical: 8 },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' },
  value: { color: semantic.text.primary, fontWeight: '600', fontSize: 15 },
  text: { color: semantic.text.dim, fontSize: 14, lineHeight: 20 },
  note: { color: semantic.text.dim, fontSize: 12, lineHeight: 17 },
  link: { color: tokens.colors.primaryDim, paddingVertical: 10, fontWeight: '600' },
});
