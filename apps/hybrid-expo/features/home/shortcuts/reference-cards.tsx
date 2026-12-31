import { useEffect, useState } from 'react';
import { LauncherMark } from '../components/LauncherMark';
import { byId } from './preferences';
import { MarketCredit } from '@/components/MarketCredit';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { fetchStoryQuotes } from '@/features/feed/stories.api';
import { createSwapOrder } from '@/features/swap/swap.api';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { tokens } from '@/theme';
import { earnPool, type PoolReading } from './pool-comparison';
import { earnMetric, swapEstimate, swapPreview } from './reference';
import type { ShortcutSection } from './types';

const references = {
  swap: ['1 SOL → USDC', 'Jupiter estimate'],
  spot: ['Bitcoin', 'BTC / USD'],
  orca: ['SOL / USDC', 'Largest pool by TVL'],
  raydium: ['SOL / USDC', 'Largest pool by TVL'],
  kamino: ['USDC', 'Supply APY'],
};
type Venue = keyof typeof references;

async function read(venue: Venue, signal: AbortSignal) {
  if (venue === 'swap') {
    // Omitting a taker requests a read-only quote. Never create a signed order from Apps.
    const quote = await createSwapOrder(swapPreview, signal);
    return swapEstimate(quote, Date.now());
  }
  if (venue === 'spot') {
    const bitcoin = (await fetchStoryQuotes(['bitcoin'], signal)).get('coin:bitcoin');
    return bitcoin?.price ? '$' + bitcoin.price.toLocaleString('en-US', { maximumFractionDigits: 2 }) : null;
  }
  const path = '/' + venue + (venue === 'kamino' ? '/reserves' : '/pools');
  const response = await fetchWithTimeout(resolveApiBaseUrl() + path, { signal });
  if (!response.ok) return null;
  const data = await response.json();
  return { display: earnMetric(venue, data), pool: venue === 'kamino' ? undefined : earnPool(venue, data) };
}

export function useReference(venue: Venue, active: boolean, open: () => void): ShortcutSection {
  const [label, caption] = references[venue];
  const id = venue + ':' + (venue === 'spot' ? 'bitcoin' : venue === 'kamino' ? 'usdc' : 'sol-usdc');
  const [cached, setValue] = useState<string | ReturnType<typeof swapEstimate>>();
  const [pool, setPool] = useState<PoolReading>();
  const [version, setVersion] = useState(0);
  const estimate = typeof cached === 'object' && cached !== null ? cached : null;
  const value = typeof cached === 'object' && cached !== null
    ? cached.expiresAt !== null && cached.expiresAt <= Date.now() ? null : cached.value
    : cached;

  // Expiry only retires the displayed estimate. Refresh remains scheduled from read completion.
  useEffect(() => {
    if (!active || !estimate || estimate.expiresAt === null) return;
    const deadline = estimate.expiresAt;
    let timer: ReturnType<typeof setTimeout>;
    function expire() {
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        timer = setTimeout(expire, Math.min(remaining, 2_147_483_647));
        return;
      }
      setValue(previous => previous === estimate ? null : previous);
    }
    expire();
    return () => clearTimeout(timer);
  }, [active, estimate]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const next = await read(venue, signal).catch(() => null);
      if (signal.aborted) return;
      if (next != null && typeof next === 'object' && 'display' in next) {
        setPool(next.pool);
        setValue(next.display);
      } else {
        setPool(undefined);
        setValue(next);
      }
      timer = setTimeout(refresh, venue === 'swap' ? 30_000 : 90_000);
    }
    if (venue !== 'swap') setValue(previous => previous ?? undefined);
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [venue, active, version]);
  return {
    comparison: pool,
    options: [{ id, label }], defaults: venue === 'swap' ? [id] : [],
    loading: active && value === undefined, retry: () => setVersion(n => n + 1),
    error: value === null ? label + ' unavailable' : undefined,
    render: () => !value ? null : <>
      <Pressable accessibilityRole="button" style={styles.row} onPress={open}>
        <LauncherMark id={venue} size={32} />
        <View style={styles.identity}><Text style={styles.label}>{label}</Text>
          <Text style={styles.meta}>{byId[venue].name}</Text></View>
        <View style={styles.right}><Text style={styles.value}>{value}</Text><Text style={styles.meta}>{caption}</Text></View>
      </Pressable>
      {venue === 'spot' && <MarketCredit sources="coingecko" style={styles.credit} />}
    </>,
  };
}

const styles = StyleSheet.create({
  row: { minHeight: 58, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 6 },
  identity: { flex: 1, gap: 3 },
  label: { color: tokens.colors.bone, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  right: { alignItems: 'flex-end', flexShrink: 1, gap: 3 },
  value: { color: tokens.colors.bone, fontSize: 15, fontVariant: ['tabular-nums'] },
  meta: { fontSize: 12, color: tokens.colors.textDim },
  credit: { fontSize: 12, color: tokens.colors.textDim, paddingVertical: 5 },
});
