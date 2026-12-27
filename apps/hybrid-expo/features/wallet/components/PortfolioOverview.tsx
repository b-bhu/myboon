import { subscribeHistory } from '../../feed/use-replay';
import { SvgXml } from 'react-native-svg';
import { SOLANA_MARK_SVG } from './ChainMarks';
import { periods } from '../token-history';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, Text, View, StyleSheet, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, type SharedValue } from 'react-native-reanimated';
import type { WalletHoldings, WalletSummary } from '@myboon/shared/wallet-summary';
import { swapTheme as c } from '@/features/swap/swap.theme';
import { type WalletSourcesState, type WalletTotals } from '../wallet.types';
import { balanceCoverage, solWindow, solSeries, type PortfolioBalance } from '../value-history';
import { type Period, type Sample } from '../token-history';
import { MarketCredit } from '@/components/MarketCredit';
import { Action, s } from './WalletRead';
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
  summary?: WalletSummary | null;
  scroll: SharedValue<number>;
  legacyFunded?: boolean;
  resolving?: boolean;
  totals: WalletTotals;
  walletSources: WalletSourcesState;
  summaryLoading: boolean;
  holdings: { data?: WalletHoldings; loading: boolean; error?: string; retry: () => void };
  refreshKey: number;
  onPreviewChange?: (node: React.ReactNode) => void;
  contracted?: boolean;
  clearPin?: () => void;
  onCompactValue?: (value: PortfolioBalance) => void;
  onMainBalanceBottom?: (bottom: number) => void;
};

export function PortfolioOverview({
  solana,
  evm,
  active,
  hidden,
  toggle,
  summary,
  scroll,
  legacyFunded,
  resolving,
  totals,
  walletSources,
  summaryLoading,
  holdings,
  refreshKey,
  onCompactValue,
  clearPin,
  onPreviewChange,
  contracted = false,
  onMainBalanceBottom,
}: Props) {
  const [period, choose] = useState<Period>('1D');
  const { width, height, fontScale } = useWindowDimensions();
  const [distance, measure] = useState(340);
  const [plotTop, place] = useState(140);
  const plotHeight = Math.min(128, Math.max(76, height * 0.13));
  const reduced = useReducedMotion();
  const [quoteTop, measureQuote] = useState(75);
  const [previousGrid, setPreviousGrid] = useState<Sample[]>([]);
  const morph = useAnimatedStyle(() => {
    const p = reduced ? 0 : Math.min(1, Math.max(0, scroll.value / distance));
    const shrink = Math.min(1, p / 0.6);
    return {
      opacity: 1 - Math.min(1, Math.max(0, (p - 0.68) / 0.32)),
      transform: [
        { translateX: (width - 32) * 0.3 * shrink },
        { translateY: p * distance - (plotTop + plotHeight / 2 - distance * 0.18) * shrink },
        { scaleX: 0.4 + 0.6 * (1 - shrink) ** 2 },
        { scaleY: 1 - 0.55 * shrink },
      ],
    };
  });
  const balanceMotion = useAnimatedStyle(() => {
    const p = reduced ? 0 : Math.max(0, Math.min(1, scroll.value / distance));
    const shrink = Math.min(1, p / 0.6);
    const exit = Math.max(0, (p - 0.68) / 0.32);
    return {
      opacity: 1 - exit,
      transform: [
        { translateY: p * distance - 26 * shrink - exit * distance * 0.36 },
        { scale: 1 - 0.27 * shrink - 0.23 * exit },
      ],
    };
  });
  const quoteMotion = useAnimatedStyle(() => {
    const p = reduced ? 0 : Math.max(0, Math.min(1, scroll.value / distance));
    const shrink = Math.min(1, p / 0.6);
    const exit = Math.max(0, (p - 0.68) / 0.32);
    return {
      opacity: 1 - exit,
      borderTopColor: shrink > 0.3 ? 'transparent' : c.border,
      transform: [
        { translateY: p * distance - (quoteTop - 44) * shrink - exit * distance * 0.36 },
        { scale: 1 - 0.1 * shrink },
      ],
    };
  });
  const fade = useAnimatedStyle(() => ({
    opacity: reduced ? 1 : Math.max(0, 1 - scroll.value / (distance * 0.22)),
  }));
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
  const retryable = useRef<Quote | null>(null);
  useLayoutEffect(() => {
    retryable.current = active && market.error && !market.loading ? market : null;
    return () => { retryable.current = null; };
  }, [active, market]);
  function retryMarket() {
    // A double tap or a delayed press must not restart a successor request.
    if (retryable.current !== market) return;
    retryable.current = null;
    bump((n) => n + 1);
  }
  const { grid = [], latest, delta, incomplete, size, attribution } = market.series ?? {};
  // A single close still has a full grid of gaps. Removing the scrub targets
  // resets the shared cursor even if the range and UTC window did not change.
  const hasChart = (size ?? 0) > 1;
  const times = hasChart ? grid.map((p) => p.time) : [];
  const scrubber = useTimeScrubber({
    times,
    width: width - 32,
    bounds: { start: times[0] ?? 0, end: times.at(-1) ?? 0 },
    resetKey: period,
  });
  const selected = hasChart ? grid.find((p) => p.time === scrubber.selectedTime) : undefined;
  const inspecting = !!selected;
  const point = selected ?? latest;
  const baseline = grid[0]?.value;
  const comparison = !inspecting
    ? delta
    : point?.value != null && baseline && delta != null
      ? (point.value / baseline - 1) * 100
      : null;
  const latestClose = latest ? new Date(latest.time).toLocaleString() : '';
  const stamp =
    inspecting && point
      ? new Date(point.time).toLocaleString(
          undefined,
          period === '1D'
            ? { hour: 'numeric', minute: '2-digit' }
            : period === '1W' || period === '1M'
              ? { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
              : { month: 'short', day: 'numeric', year: 'numeric' },
        )
      : '';
  const showStamp = inspecting && (width - 32) / fontScale >= 252 + stamp.length * 6;
  const trend = delta == null || delta === 0 ? c.dim : delta < 0 ? '#EF476F' : '#06D6A0';
  const quoteColor = !comparison ? c.dim : comparison < 0 ? '#EF476F' : '#06D6A0';
  const sources = [attribution, hidden ? undefined : holdings.data?.attribution].filter(
    (s): s is string => !!s,
  );
  const gaps = [
    incomplete && size ? 'Incomplete coverage' : '',
    ...(!hidden ? (holdings.data?.gaps ?? []) : []),
  ].filter(Boolean);
  const current = balanceCoverage(totals.totalUsd, walletSources, holdings.data, {
    summary,
    detailError: holdings.error,
  });
  const pending = summaryLoading || resolving ||
    Object.values(walletSources).some((source) => source.status === 'loading');
  const headline = hidden
    ? '••••'
    : current.value === null
      ? pending ? 'Loading portfolio…' : 'Portfolio unavailable'
      : (current.value < 0 ? '−' : '') + usd(current.value);
  const status = hidden ? '' : [
    legacyFunded && 'Excludes Pacifica',
    resolving && 'Resolving Polymarket…',
    current.hasUnpriced && 'Some assets unpriced',
    current.partialLabel,
    current.staleLabel,
  ].filter(Boolean).join(' · ');
  const cue: PortfolioBalance['cue'] = hidden || current.value === null ? ''
    : current.staleLabel ? 'Stale'
    : current.partial ? 'Partial'
    : resolving ? 'Resolving'
    : legacyFunded ? 'Scoped'
    : '';

  // Only the full chart has room to explain a stale market price.
  const previewQuote = market.error ? undefined : market.series;
  // Publish coverage changes even when the displayed dollars stayed the same.
  // Do this before paint so a newly hidden balance cannot linger above a tray.
  useLayoutEffect(() => {
    const balance = { text: headline, status, cue };
    onCompactValue?.(balance);
    onPreviewChange?.(<ActionOverview balance={balance} quote={previewQuote} trend={trend} />);
  }, [headline, status, cue, previewQuote, trend, onCompactValue, onPreviewChange]);
  return (
    <View
      style={{ overflow: 'hidden' }}
      onLayout={({ nativeEvent: { layout } }) => {
        measure(layout.height);
        onMainBalanceBottom?.(layout.y + layout.height * 0.9);
      }}
    >
      <Animated.View
        style={[s.row, fade]}
        pointerEvents={contracted ? 'none' : 'auto'}
        importantForAccessibility={contracted ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={contracted}
      >
        <Text style={[s.note, { fontSize: 13, fontWeight: '500' }]}>Portfolio</Text>
        {clearPin && !hidden && (
          <Pressable
            onPress={clearPin}
            accessibilityLabel="Clear allocation focus"
            accessibilityRole="button"
            hitSlop={6}
          >
            <Text style={{ color: c.gold, fontSize: 20 }}>×</Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={hidden ? 'Show balances' : 'Hide balances'}
          hitSlop={4}
          onPress={toggle}
          style={styles.eye}
        >
          <MaterialIcons name={hidden ? 'visibility-off' : 'visibility'} size={22} color={c.dim} />
        </Pressable>
        <Text style={[s.note, { marginLeft: 'auto' }]}>Current value</Text>
      </Animated.View>
      <Animated.View style={[{ transformOrigin: 'left center' }, balanceMotion]}>
        {current.value === null || headline.length * 20 * fontScale > width - 32 ? (
          <Text style={styles.total}>{headline}</Text>
        ) : (
          <RollingNumber centerGlyphs
            key={solana + '|' + evm}
            value={headline}
            masked={hidden}
            textStyle={styles.total}
            digitHeight={Math.ceil(39 * fontScale)}
            accessibilityLabel={'Portfolio balance ' + (hidden ? 'hidden' : headline)}
          />
        )}
        {!!status && <Text style={s.note}>{status}</Text>}
      </Animated.View>
      <Animated.View style={fade}>
        {!hidden &&
          current.unpricedItems.map((item, index) => (
            <Text key={item.mint + index} style={s.note}>
              {item.symbol ?? item.mint} · {holdingQuantity(item.quantityRaw, item.decimals)} units · Unpriced
            </Text>
          ))}
        {!hidden &&
          current.missingMarks.map((item, index) => (
            <Text key={item.mint + index} style={s.note}>
              {item.symbol ?? item.mint} · {item.balance ?? 'Unknown'} units · Unpriced
            </Text>
          ))}
      </Animated.View>
      <Animated.View
        onLayout={(e) => measureQuote(e.nativeEvent.layout.y)}
        style={[s.row, styles.quote, { transformOrigin: 'left center' }, quoteMotion]}
      >
        <SvgXml width={20} height={20} xml={SOLANA_MARK_SVG} />
        <Text style={styles.label}>SOL price</Text>
        {showStamp && <Text style={s.note}>{stamp}</Text>}
        <Animated.View
          style={[
            {
              flexDirection: 'row',
              alignItems: 'center',
              flexWrap: 'wrap',
              justifyContent: 'flex-end',
              flexShrink: 1,
              gap: 6,
              marginLeft: 'auto',
            },
            fade,
          ]}
        >
          <Text style={styles.price}>{point?.value != null ? usd(point.value) : point ? 'Gap' : '—'}</Text>
          {comparison != null && (
            <Text style={[styles.label, { color: quoteColor }]}>
              {comparison > 0 ? '+' : ''}
              {comparison.toFixed(2)}%
            </Text>
          )}
        </Animated.View>
      </Animated.View>
      <Animated.View
        style={[{ height: plotHeight, justifyContent: 'center' }, hasChart ? morph : fade]}
        onLayout={(e) => place(e.nativeEvent.layout.y)}
      >
        {hasChart ? (
          <Trace
            label={'SOL price in USD · ' + period + ' · Latest close ' + latestClose}
            data={grid}
            reduced={reduced}
            key={period}
            previousGrid={previousGrid}
            collapse={{ scroll, distance }}
            trend={trend}
            {...scrubber}
          />
        ) : (
          <Text style={s.note}>
            {size === 1
              ? latestClose
              : market.error
                ? 'Couldn’t load SOL price'
                : market.loading
                  ? 'Loading SOL price…'
                  : 'No SOL prices available'}
          </Text>
        )}
      </Animated.View>
      <Animated.View
        style={fade}
        pointerEvents={contracted ? 'none' : 'auto'}
        accessibilityElementsHidden={contracted}
        importantForAccessibility={contracted ? 'no-hide-descendants' : 'auto'}
      >
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
          {periods.map((p) => (
            <Pressable
              key={p}
              accessibilityRole="button"
              hitSlop={{ top: 4, bottom: 4 }}
              accessibilityState={{ selected: p === period }}
              style={[
                styles.period,
                { minWidth: 42 * fontScale },
                p === period && { backgroundColor: '#063343' },
              ]}
              onPress={() => {
                scrubber.end();
                setPreviousGrid(grid);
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
            <Action label="Retry" disabled={!active || market.loading} onPress={retryMarket} />
          </View>
        )}
        <View style={{ minHeight: 18 }}>
          {inspecting && !showStamp && point && (
            <Text style={s.note}>{new Date(point.time).toLocaleString()}</Text>
          )}
          <MarketCredit
            style={s.note}
            sources={sources}
            detail={[...gaps, market.error && latest ? 'As of ' + latestClose : ''].filter(Boolean).join(' · ')}
          />
        </View>
      </Animated.View>
    </View>
  );
}

/** A non-interactive projection of the same quote while the action occupies the lower viewport. */
function ActionOverview({
  balance,
  quote,
  trend,
}: {
  balance: PortfolioBalance;
  quote?: Quote['series'];
  trend: string;
}) {
  const { fontScale, height, width } = useWindowDimensions();
  const [bounds, resize] = useState({ height: 0, width });
  const available = bounds.height;
  const compact = available < 190 * fontScale;
  const amount = balance.cue ? balance.cue + ' · ' + balance.text : balance.text;
  // Reserve the Portfolio label and horizontal padding. A long partial
  // amount can be read from the full overview, never abbreviate the cue.
  const room = bounds.width - 32 - 70 * fontScale;
  const small = compact || amount.length * 20 * fontScale > room;
  const cueOnly = balance.cue && amount.length * 11 * fontScale > room;
  const latest = quote?.latest;
  const grid = quote?.grid ?? [];
  const scrub = useTimeScrubber({ times: [], width: 0, bounds: { start: 0, end: 0 }, resetKey: 'preview' });
  return (
    <View
      style={{ flex: 1, overflow: 'hidden', paddingHorizontal: 16 }}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={({ nativeEvent: { layout } }) => resize({ height: layout.height, width: layout.width ?? width })}
    >
      {available >= 24 * fontScale && (
        <View style={[s.row, { flexWrap: 'nowrap', justifyContent: 'space-between' }]}>
          <Text style={s.note}>Portfolio</Text>
          <Text adjustsFontSizeToFit numberOfLines={1} style={[small ? styles.price : styles.total, { flexShrink: 1 }]}>
            {cueOnly ? balance.cue : amount}
          </Text>
        </View>
      )}
      {available >= 86 * fontScale && latest && (
        <View style={{ flex: 1 }}>
          <View style={s.row}>
            <SvgXml xml={SOLANA_MARK_SVG} width={20} height={20} />
            <Text style={styles.label}>SOL price</Text>
            <Text style={[styles.price, { marginLeft: 'auto' }]}>{usd(latest.value!)}</Text>
          </View>
          {(quote?.size ?? 0) > 1 && (
            <View style={{ flex: 1, maxHeight: Math.min(height * 0.13, 128) }}>
              <Trace data={grid} {...scrub} trend={trend} label="SOL price in USD" />
            </View>
          )}
        </View>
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
    // A pending retry is not evidence of recovery. Only a valid response
    // (including an empty series) replaces this range's last result.
    set((prev) => ({ ...prev, [period]: { error: false, ...prev[period], loading: true } }));
    void request.promise
      .then((data) => {
        if (!current) return;
        const series = solSeries(data, w);
        set((prev) => ({ ...prev, [period]: { loading: false, error: false, series } }));
      })
      .catch(() => {
        if (current) set((prev) => ({ ...prev, [period]: { ...prev[period], loading: false, error: true } }));
      });
    return () => {
      current = false;
      request.release();
    };
  }, [active, period, refresh]);
  return quotes[period] ?? { loading: true, error: false };
}
const styles = StyleSheet.create({
  eye: { width: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  total: { fontSize: 32, lineHeight: 39, fontWeight: '700', color: '#F5FAFC', fontVariant: ['tabular-nums'] },
  quote: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    paddingVertical: 8,
    marginTop: 6,
  },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: '#F5FAFC', fontVariant: ['tabular-nums'] },
  price: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: '#F5FAFC', fontVariant: ['tabular-nums'] },
  period: {
    flexGrow: 1,
    flexBasis: 0,
    minHeight: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
