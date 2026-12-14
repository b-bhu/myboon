import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { TokenContext } from '@myboon/shared/tokens';
import { tokenOverview } from './state';
import { ReadStatus, styles, usePublicRead } from './TokenChecks';

export function TokenOverview({ mint }: { mint: string }) {
  const [expanded, setExpanded] = useState(false);
  const { data, status, retry } = usePublicRead<TokenContext>('/tokens/' + encodeURIComponent(mint) + '/context?part=overview');
  const { context, title, pool } = tokenOverview(data, mint);
  return <View style={styles.rows}>
    <Text accessibilityRole="header" style={overview.title}>{title}</Text>
    {!context ? <ReadStatus label={status} retry={retry} /> : <>
      {!context.rows.length && <ReadStatus label="No observations" retry={retry} />}
      {context.rows.map(row => <View key={row.name} style={styles.line}>
        <Text style={styles.text}>{row.name}</Text>
        <Text style={row.name === 'Price' ? overview.price : styles.value}>{row.value}</Text>
      </View>)}
      <Text style={styles.note}>{context.source} · {new Date(context.fetchedAt).toLocaleString()}</Text>
      {context.stale && <ReadStatus label="Stale" retry={retry} />}
    </>}
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)}>
      <Text style={styles.link}>Mint and pool addresses {expanded ? '−' : '+'}</Text>
    </Pressable>
    {expanded && <>
      <Text style={styles.text}>Token mint</Text>
      <Text selectable style={styles.note}>{mint}</Text>
      <Text style={styles.text}>Sampled pool · 24h buys / sells</Text>
      <Text selectable style={styles.note}>{pool || (status === 'Loading…' ? status : 'Unavailable')}</Text>
    </>}
  </View>;
}

const overview = StyleSheet.create({
  title: { ...styles.value, fontSize: 24 },
  price: { ...styles.value, fontSize: 20, fontVariant: ['tabular-nums'] },
});
