import { SvgXml } from 'react-native-svg';
import { SOLANA_MARK_SVG } from './ChainMarks';
import SegmentedControl from '@/components/ui/SegmentedControl';
import { MarketCredit } from '@/components/MarketCredit';
import { useSolPrice } from '../useSolPrice';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useLayoutEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, {
  useDerivedValue,
  useAnimatedStyle,
  useReducedMotion,
  type SharedValue,
} from 'react-native-reanimated';
import type { WalletHoldings } from '@myboon/shared/wallet-summary';
import { swapTheme as c } from '@/features/swap/swap.theme';
import { PORTFOLIO_IDS, type WalletSourcesState, type WalletTotals } from '../wallet.types';
import { balanceCoverage } from '../value-history';
import { periods, type Period } from '../token-history';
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
  active: boolean;
  hidden: boolean;
  toggle: () => void;
  scroll: SharedValue<number>;
  note: string;
  totals: WalletTotals;
  walletSources: WalletSourcesState;
  summaryLoading: boolean;
  holdings: { data?: WalletHoldings; loading: boolean; error?: string };
  refreshKey: number;
  onCompactValue?: (value: string) => void;
  onMainBalanceBottom?: (bottom: number) => void;
};

export function PortfolioOverview({
  active,
  hidden,
  toggle,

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
  const { data, error, retry } = useSolPrice(period, active, refreshKey);
  const grid = data?.grid ?? [];
  const latest = grid.filter((p) => p.value !== null).at(-1);
  const scrub = useTimeScrubber({
    times: grid.map((p) => p.time),
    bounds: { start: grid[0]?.time ?? 0, end: grid.at(-1)?.time ?? 0 },
    width: 1,
    resetKey: period,
  });
  const inspected = grid.find((p) => p.time === scrub.selectedTime);
  const close = inspected ?? latest;
  const baseline = grid[0]?.value;
  const change = inspected
    ? baseline && inspected.value != null
      ? (inspected.value / baseline - 1) * 100
      : null
    : data?.change;
  const quoteColor = change == null || change === 0 ? c.dim : change < 0 ? '#EF476F' : '#06D6A0';
  const stamp = inspected
    ? new Date(inspected.time).toLocaleString(
        undefined,
        period === '1D'
          ? { hour: '2-digit', minute: '2-digit' }
          : { month: 'short', day: 'numeric', year: 'numeric' },
      )
    : '';
  const trend = !data?.change ? c.dim : data.change < 0 ? '#EF476F' : '#06D6A0';
  const { height, fontScale, width } = useWindowDimensions();
  const plotHeight = Math.max(76, Math.min(128, height * 0.13));
  const [distance, measure] = useState(300);
  const reduced = useReducedMotion();
  const collapse = useDerivedValue(() =>
    reduced ? 0 : Math.min(1, Math.max(0, scroll.value / Math.max(distance, 1))),
  );
  const hero = useAnimatedStyle(() => {
    const progress = collapse.value;
    return {
      opacity: Math.min(1, Math.max(0, (0.95 - progress) / 0.25)),
      transform: [{ translateY: distance * Math.min(0.6, progress) }],
    };
  });
  const fade = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 - collapse.value * 4) }));
  const graph = useAnimatedStyle(() => {
    const t = Math.min(1, collapse.value / 0.6);
    return {
      transform: [
        { translateX: (width - 32) * 0.3 * t },
        { translateY: -(plotHeight / 2 + 52) * t },
        { scaleX: 1 - 0.6 * t },
        { scaleY: 1 - 0.55 * t },
      ],
    };
  });
  const balance = useAnimatedStyle(() => ({
    transform: [{ translateY: -40 * collapse.value }, { scale: 1 - 0.4 * collapse.value }],
  }));
  const current = balanceCoverage(totals.totalUsd, walletSources, holdings.data);
  const headline = hidden
    ? '••••'
    : current.value === null
      ? summaryLoading || holdings.loading
        ? 'Loading portfolio…'
        : 'Portfolio unavailable'
      : usd(current.value);
  useLayoutEffect(() => {
    onCompactValue?.(headline);
  }, [headline, onCompactValue]);
  const stale = PORTFOLIO_IDS.flatMap((id) =>
    walletSources[id]?.status === 'stale' ? [walletSources[id].resolvedAt] : [],
  ).filter((v): v is number => !!v);
  const messages = [
    current.unpriced ? 'Some assets unpriced' : current.partial ? 'Partial balance' : null,
    stale.length ? 'Stale · ' + new Date(Math.min(...stale)).toLocaleString() : null,
    holdings.error && holdings.data
      ? 'Stale holdings · ' + new Date(holdings.data.asOf).toLocaleString()
      : null,
    note,
  ]
    .filter(Boolean)
    .join(' · ');
  const digits = {
    fontVariant: ['tabular-nums'] as ['tabular-nums'],
    fontWeight: '700' as const,
    color: '#F5FAFC',
  };
  const totalStyle = { ...digits, fontSize: 32, lineHeight: 39 };
  return (
    <View
      onLayout={(e) => {
        const { height: h, y } = e.nativeEvent.layout;
        measure(h);
        onMainBalanceBottom?.(y + h * (reduced ? 0.32 : 0.89));
      }}
    >
      <Animated.View style={hero}>
        <Animated.View style={[s.row, fade]}>
          <Text style={s.title}>Portfolio</Text>
          <Pressable
            style={{ minWidth: 44, minHeight: 44, justifyContent: 'center' }}
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Show balances' : 'Hide balances'}
            onPress={toggle}
          >
            <MaterialIcons name={hidden ? 'visibility-off' : 'visibility'} size={22} color={c.dim} />
          </Pressable>
          <Text style={[s.note, { marginLeft: 'auto' }]}>Current value</Text>
        </Animated.View>
        <Animated.View style={[{ transformOrigin: 'left center', paddingBottom: 8 }, balance]}>
          {current.value === null || headline.length * 20 * fontScale > width - 32 ? (
            <Text style={current.value === null ? s.title : totalStyle}>{headline}</Text>
          ) : (
            <RollingNumber
              value={headline}
              masked={hidden}
              textStyle={totalStyle}
              digitHeight={Math.ceil(39 * fontScale)}
              accessibilityLabel={'Portfolio balance ' + headline}
            />
          )}
          {!hidden && !!messages && <Text style={s.note}>{messages}</Text>}
        </Animated.View>
        <View
          style={[
            s.row,
            {
              borderTopWidth: StyleSheet.hairlineWidth,
              borderColor: c.border,
              paddingVertical: 8,
              minHeight: 16 + fontScale * (width / fontScale < 360 ? 48 : 36),
              gap: 4,
            },
          ]}
        >
          <SvgXml xml={SOLANA_MARK_SVG} width={20} height={20} />
          <Text style={[s.title, { fontSize: 14, lineHeight: 20 }]}>SOL price</Text>
          <Animated.View style={[s.row, { flex: 1, justifyContent: 'flex-end' }, fade]}>
            <Text style={[s.note, { flex: 1, textAlign: 'center', minWidth: 52 }]}>{stamp}</Text>
            {close && (
              <Text style={[digits, { fontSize: 18, lineHeight: 24 }]}>
                {close.value === null ? 'Gap' : usd(close.value)}
              </Text>
            )}
            {change != null && (
              <Text style={[digits, { fontSize: 14, lineHeight: 20, fontWeight: '600', color: quoteColor }]}>
                {(change > 0 ? '+' : '') + change.toFixed(2) + '%'}
              </Text>
            )}
          </Animated.View>
        </View>
        <Animated.View
          style={[
            { minHeight: plotHeight, justifyContent: 'center' },
            latest && data && data.size > 1 ? graph : fade,
          ]}
        >
          {latest && data && data.size > 1 ? (
            <View style={{ height: plotHeight }}>
              <Trace
                label={
                  'SOL price in USD · ' +
                  period +
                  ' · Latest ' +
                  usd(latest.value!) +
                  ' ' +
                  new Date(latest.time).toLocaleString()
                }
                data={grid}
                trend={trend}
                {...scrub}
              />
            </View>
          ) : latest ? (
            <Text style={s.note}>{new Date(latest.time).toLocaleString()}</Text>
          ) : !error ? (
            <Text style={s.note}>{data ? 'No SOL prices available' : 'Loading SOL price…'}</Text>
          ) : null}
          {error && !latest && (
            <View style={s.row}>
              <Text style={s.note}>Couldn’t load SOL price</Text>
              <Action label="Retry" onPress={retry} />
            </View>
          )}
        </Animated.View>
        <Animated.View style={fade}>
          {error && latest && (
            <View style={s.row}>
              <Text style={s.note}>Stale SOL price · {new Date(latest.time).toLocaleString()}</Text>
              <Action label="Retry" onPress={retry} />
            </View>
          )}
          <SegmentedControl
            label="SOL price range"
            variant="market"
            options={periods.map((key) => ({ key, label: key }))}
            selectedKey={period}
            onValueChange={(key) => choose(key as Period)}
          />
          {data && (
            <MarketCredit
              style={s.note}
              sources={data.attribution}
              detail={data.incomplete ? 'Incomplete coverage' : undefined}
            />
          )}
          {!hidden && (
            <>
              {holdings.data ? (
                <Coverage
                  gaps={holdings.data.gaps}
                  attribution={holdings.data.attribution}
                  asOf={holdings.data.asOf}
                />
              ) : null}
              {holdings.data?.items
                .filter((item) => item.valueUsd === null)
                .map((item) => (
                  <Text
                    key={item.assetKey}
                    style={s.note}
                    accessibilityLabel={`${item.symbol ?? item.mint} ${holdingQuantity(item.quantityRaw, item.decimals)} units, unpriced`}
                  >
                    {item.symbol ?? item.mint.slice(0, 8)} ·{' '}
                    {holdingQuantity(item.quantityRaw, item.decimals)} · Unpriced
                  </Text>
                ))}
            </>
          )}
        </Animated.View>
      </Animated.View>
    </View>
  );
}
