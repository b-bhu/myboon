import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { fetchStoryQuotes } from '@/features/feed/stories.api';
import { createSwapOrder } from '@/features/swap/swap.api';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { tokens } from '@/theme';
import { earnMetric, quotedUsdc, swapPreview } from './reference';
import type { ShortcutSection } from './types';

const references = {
  swap: ['1 SOL → USDC', 'Jupiter estimate'],
  spot: ['Bitcoin', 'BTC / USD'],
  orca: ['SOL / USDC', 'Largest pool · TVL'],
  raydium: ['SOL / USDC', 'Largest pool · TVL'],
  kamino: ['USDC', 'Largest reserve · Supply APY'],
};
type Venue = keyof typeof references;

async function read(venue: Venue, signal: AbortSignal) {
  if (venue === 'swap') {
    // Omitting a taker requests a read-only quote. Never create a signed order from Apps.
    const quote = await createSwapOrder(swapPreview, signal);
    return quotedUsdc(quote, Date.now());
  }
  if (venue === 'spot') {
    const bitcoin = (await fetchStoryQuotes(['bitcoin'], signal)).get('coin:bitcoin');
    return bitcoin?.price ? '$' + bitcoin.price.toLocaleString('en-US', { maximumFractionDigits: 2 }) : null;
  }
  const path = '/' + venue + (venue === 'kamino' ? '/reserves' : '/pools');
  const response = await fetchWithTimeout(resolveApiBaseUrl() + path, { signal });
  if (!response.ok) return null;
  return earnMetric(venue, await response.json());
}

export function useReference(venue: Venue, active: boolean, open: () => void): ShortcutSection {
  const [label, caption] = references[venue];
  const id = venue + ':' + (venue === 'spot' ? 'bitcoin' : venue === 'kamino' ? 'usdc' : 'sol-usdc');
  const [value, setValue] = useState<string | null>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const next = await read(venue, signal).catch(() => null);
      if (signal.aborted) return;
      setValue(next);
      timer = setTimeout(refresh, venue === 'swap' ? 30_000 : 90_000);
    }
    setValue(previous => previous ?? undefined);
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [venue, active, version]);
  return {
    options: [{ id, label }], defaults: venue === 'swap' ? [id] : [],
    loading: active && value === undefined, retry: () => setVersion(n => n + 1),
    error: value === null ? label + ' unavailable' : undefined,
    render: () => !value ? null : <>
      <Pressable accessibilityRole="button" style={styles.row} onPress={open}>
        <Text style={styles.label}>{label}</Text>
        <View style={styles.right}><Text style={styles.value}>{value}</Text><Text style={styles.meta}>{caption}</Text></View>
      </Pressable>
      {venue === 'spot' && <Text accessibilityRole="link" style={styles.link}
        onPress={() => void Linking.openURL('https://www.coingecko.com/en/api').catch(() => {})}>Powered by Coingecko API</Text>}
    </>,
  };
}

const styles = StyleSheet.create({
  row: { minHeight: 58, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'space-between',
    borderTopWidth: 1, borderColor: tokens.colors.borderMuted, paddingTop: 8 },
  label: { color: tokens.colors.bone, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  right: { alignItems: 'flex-end', flexShrink: 1, gap: 3 },
  value: { color: tokens.colors.bone, fontSize: 15, fontVariant: ['tabular-nums'] },
  meta: { fontSize: 12, color: tokens.colors.textDim },
  link: { fontSize: 12, color: tokens.colors.textDim, textDecorationLine: 'underline', paddingVertical: 5 },
});
