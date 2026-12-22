import { subscribeHistory } from '../../feed/use-replay';
import { SvgXml } from 'react-native-svg';
import { SOLANA_MARK_SVG } from './ChainMarks';
import { periods } from '../token-history';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View, StyleSheet, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, type SharedValue } from 'react-native-reanimated';
import type { WalletHoldings } from '@myboon/shared/wallet-summary';
import { swapTheme as c } from '@/features/swap/swap.theme';
import { type WalletSourcesState, type WalletTotals } from '../wallet.types';
import { balanceCoverage, solWindow, solSeries } from '../value-history';
import { type Period } from '../token-history';
import { Action, Coverage, s } from './WalletRead';
import { Trace } from './WalletChart';
import { usd } from '../app-view/phoenix-top';
import { useTimeScrubber } from '@/components/ui/useTimeScrubber';
import RollingNumber from '@/components/ui/RollingNumber';

function holdingQuantity(raw: string, decimals: number): string {
  if (!/^\d+$/.test(raw) || !Number.isInteger(decimals) || decimals < 0 || decimals > 255)
    return 'Unknown units';
  const scale = 10n ** BigInt(decimals);
  const amount = BigInt(raw);
  const whole = amount / scale;
  const fractional = (amount % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fractional ? `${whole}.${fractional}` : whole.toString();
}

type Props = {
  solana: string | null;
  evm: string | null;
  active: boolean;
  hidden: boolean;
  toggle: () => void;
  spot?: import('@myboon/shared/wallet-summary').SpotSummary | null;
  scroll: SharedValue<number>;
  note: string;
  totals: WalletTotals;
  walletSources: WalletSourcesState;
  summaryLoading: boolean;
  holdings: { data?: WalletHoldings; loading: boolean; error?: string; retry: () => void };
  refreshKey: number;
  onCompactValue?: (value: string) => void;
  onMainBalanceBottom?: (bottom: number) => void;
};

export function PortfolioOverview({
  solana,
  evm,
  active,
  hidden,
  toggle,
  spot,

  scroll,
  note,

  totals,
  walletSources,
  summaryLoading,
  holdings,
  refreshKey,
  onCompactValue,
  onMainBalanceBottom,
}: Props) {
  const [period, choose] = useState<Period>('1D');
  const { width, height, fontScale } = useWindowDimensions();
  const [distance, measure] = useState(340);
  const [plotTop, place] = useState(140);
  const plotHeight = Math.min(128, Math.max(76, height * 0.13));
  const reduced = useReducedMotion();
  const morph = useAnimatedStyle(() => {
    const p = reduced ? 0 : Math.min(1, Math.max(0, scroll.value / distance));
    const shrink = Math.min(1, p / 0.6);
    return {
      opacity: 1 - Math.min(1, Math.max(0, (p - 0.68) / 0.18)),
      transform: [
        { translateX: (width - 32) * 0.3 * shrink },
        { translateY: p * distance - (plotTop + plotHeight / 2 - distance * 0.18) * shrink },
        { scaleX: 1 - 0.6 * shrink },
        { scaleY: 1 - 0.55 * shrink },
      ],
    };
  });
  const compactQuote = useAnimatedStyle(() => {
    const p = reduced ? 0 : Math.min(1, Math.max(0, scroll.value / distance));
    const t = Math.max(0, Math.min(1, (p - 0.36) / 0.18));
    const exit = Math.min(1, Math.max(0, (p - 0.68) / 0.18));
    return { opacity: t * (1 - exit), transform: [{ translateY: p * distance + 8 }] };
  });
  const [refresh, bump] = useState(0);
  const retryHoldings = useRef(holdings.retry);
  retryHoldings.current = holdings.retry;
  useEffect(() => {
    if (refreshKey) {
      retryHoldings.current();
      bump((n) => n + 1);
    }
  }, [refreshKey]);
  const market = useSolPrice(active, period, refresh);
  const { grid = [], latest, delta, incomplete, size, attribution } = market.series ?? {};
  const times = grid.map((p) => p.time);
  const scrubber = useTimeScrubber({
    times,
    width: width - 32,
    bounds: { start: times[0] ?? 0, end: times.at(-1) ?? 0 },
    resetKey: period,
  });
  const point = grid.find((p) => p.time === scrubber.selectedTime) ?? latest;
  const date = point ? new Date(point.time).toLocaleString() : '';
  const trend = delta == null || delta === 0 ? c.dim : delta < 0 ? '#EF476F' : '#06D6A0';
  const current = balanceCoverage(totals.totalUsd, walletSources, holdings.data);
  const headline =
    current.value === null
      ? summaryLoading || holdings.loading
        ? 'Loading portfolio…'
        : 'Portfolio unavailable'
      : (current.value < 0 ? '−' : '') + usd(current.value);
  useEffect(() => {
    onCompactValue?.(hidden ? '••••' : headline);
  }, [headline, hidden, onCompactValue]);
  const stale = Object.values(walletSources).filter((source) => source.status === 'stale');
  const dates = stale.flatMap((source) => (source.resolvedAt ? [source.resolvedAt] : []));
  if (holdings.data && (holdings.error || holdings.data.items.some((item) => item.freshness === 'stale')))
    dates.push(Date.parse(holdings.data.asOf));
  const missingMarks = spot?.tokens.filter((token) => token.valueUsd === null) ?? [];
  const status = [
    note,
    current.unpriced || missingMarks.length
      ? 'Some assets unpriced'
      : current.partial
        ? 'Partial balance'
        : '',
    dates.length ? 'Stale · ' + new Date(Math.min(...dates)).toLocaleString() : stale.length ? 'Stale' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View
      style={{ gap: 4 }}
      onLayout={({ nativeEvent: { layout } }) => {
        measure(layout.height);
        onMainBalanceBottom?.(layout.y + layout.height * 0.9);
      }}
    >
      {!reduced && !!latest && !!size && size > 1 && (
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            { position: 'absolute', top: 0, left: 0, width: '56%', zIndex: 1, backgroundColor: c.navy },
            compactQuote,
          ]}
        >
          <Text style={styles.label}>{hidden ? '••••' : headline}</Text>
          <Text style={[styles.label, { color: trend }]}>SOL price · {usd(latest.value!)}</Text>
        </Animated.View>
      )}
      <View style={s.row}>
        <Text style={[s.title, { fontSize: 18 }]}>Portfolio</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={hidden ? 'Show balances' : 'Hide balances'}
          onPress={toggle}
          style={styles.eye}
        >
          <MaterialIcons name={hidden ? 'visibility-off' : 'visibility'} size={22} color={c.dim} />
        </Pressable>
        <Text style={[s.note, { marginLeft: 'auto' }]}>Current value</Text>
      </View>
      {current.value === null || headline.length * 20 * fontScale > width - 32 ? (
        <Text style={styles.total}>{hidden ? '••••' : headline}</Text>
      ) : (
        <RollingNumber
          key={solana + '|' + evm}
          value={hidden ? '••••' : headline}
          masked={hidden}
          textStyle={styles.total}
          digitHeight={Math.ceil(39 * fontScale)}
          accessibilityLabel={'Portfolio balance ' + (hidden ? 'hidden' : headline)}
        />
      )}
      {!hidden && !!status && <Text style={s.note}>{status}</Text>}
      {!hidden &&
        holdings.data?.items
          .filter((item) => item.valueUsd === null)
          .map((item) => (
            <Text key={item.assetKey} style={s.note}>
              {item.symbol ?? item.mint} · {holdingQuantity(item.quantityRaw, item.decimals)} units · Unpriced
            </Text>
          ))}
      {!hidden &&
        !holdings.data &&
        missingMarks.map((item) => (
          <Text key={item.mint} style={s.note}>
            {item.symbol ?? item.mint} · {item.balance ?? 'Unknown'} units · Unpriced
          </Text>
        ))}
      <View style={[s.row, styles.quote]}>
        <SvgXml width={20} height={20} xml={SOLANA_MARK_SVG} />
        <Text style={styles.label}>SOL price</Text>
        <View style={[s.row, { marginLeft: 'auto' }]}>
          <Text style={styles.price}>{point?.value != null ? usd(point.value) : point ? 'Gap' : '—'}</Text>
          {delta != null && (
            <Text style={[styles.label, { color: trend }]}>
              {delta > 0 ? '+' : ''}
              {delta.toFixed(2)}%
            </Text>
          )}
        </View>
      </View>
      <Animated.View
        style={[{ height: plotHeight, justifyContent: 'center' }, size && size > 1 ? morph : undefined]}
        onLayout={(e) => place(e.nativeEvent.layout.y)}
      >
        {size && size > 1 ? (
          <Trace
            label={
              'SOL price in USD · ' + period + ' · Latest close ' + new Date(latest!.time).toLocaleString()
            }
            data={grid}
            trend={trend}
            {...scrubber}
          />
        ) : (
          <Text style={s.note}>
            {size === 1
              ? date
              : market.error
                ? 'Couldn’t load SOL price'
                : market.loading
                  ? 'Loading SOL price…'
                  : 'No SOL prices available'}
          </Text>
        )}
      </Animated.View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {periods.map((p) => (
          <Pressable
            key={p}
            accessibilityRole="button"
            accessibilityState={{ selected: p === period }}
            style={[
              styles.period,
              { minWidth: 42 * fontScale },
              p === period && { backgroundColor: '#063343' },
            ]}
            onPress={() => {
              scrubber.end();
              choose(p);
            }}
          >
            <Text style={[styles.label, { color: p === period ? '#FFD166' : c.dim }]}>{p}</Text>
          </Pressable>
        ))}
      </View>
      {market.error && (
        <View style={s.row}>
          {!!size && <Text style={s.note}>Couldn’t load SOL price · Stale</Text>}
          <Action label="Retry" onPress={() => bump((n) => n + 1)} />
        </View>
      )}
      {!!point && (
        <Coverage
          gaps={incomplete ? ['Incomplete coverage'] : []}
          attribution={attribution}
          asOf={new Date(point.time).toISOString()}
        />
      )}
      {!hidden && holdings.data?.attribution && (
        <Coverage
          gaps={holdings.data.gaps}
          attribution={holdings.data.attribution}
          asOf={holdings.data.asOf}
        />
      )}
    </View>
  );
}

type Quote = { series?: ReturnType<typeof solSeries>; loading: boolean; error: boolean };
let requestId = 0;
function useSolPrice(active: boolean, period: Period, refresh: number) {
  const [quotes, set] = useState<Partial<Record<Period, Quote>>>({});
  useEffect(() => {
    if (!active) return;
    const w = solWindow(period, Date.now());
    const request = subscribeHistory(w.path, 'portfolio:' + ++requestId);
    let current = true;
    const update = (loading: boolean, error: boolean, series?: Quote['series']) => {
      if (current)
        set((prev) => ({ ...prev, [period]: { loading, error, series: series ?? prev[period]?.series } }));
    };
    update(true, false);
    void request.promise
      .then((data) => update(false, false, solSeries(data, w)))
      .catch(() => update(false, true));
    return () => {
      current = false;
      request.release();
    };
  }, [active, period, refresh]);
  return quotes[period] ?? { loading: true, error: false };
}
const styles = StyleSheet.create({
  eye: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  total: { fontSize: 32, lineHeight: 39, fontWeight: '700', color: '#F5FAFC', fontVariant: ['tabular-nums'] },
  quote: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.border, paddingTop: 8, marginTop: 8 },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: '#F5FAFC', fontVariant: ['tabular-nums'] },
  price: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: '#F5FAFC', fontVariant: ['tabular-nums'] },
  period: {
    flexGrow: 1,
    flexBasis: 0,
    minHeight: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
