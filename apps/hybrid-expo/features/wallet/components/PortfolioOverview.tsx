import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, type SharedValue } from 'react-native-reanimated';
import type { WalletHoldings, WalletValuePage } from '@myboon/shared/wallet-summary';
import { swapTheme as c } from '@/features/swap/swap.theme';
import {
  WALLET_PROTOCOL_IDS,
  type WalletProtocolId,
  type WalletSourcesState,
  type WalletTotals,
} from '../wallet.types';
import { balanceCoverage, historyPath, portfolioGrid, sourceNames } from '../value-history';
import { historyWindow, type Period } from '../token-history';
import { Action, Coverage, s, useWalletRead } from './WalletRead';
import { Periods, Trace } from './WalletChart';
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
  focus: WalletProtocolId | null;
  scroll: SharedValue<number>;
  note: string;
  retry: () => void;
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
  focus,
  scroll,
  note,
  retry,
  totals,
  walletSources,
  summaryLoading,
  holdings,
  refreshKey,
  onCompactValue,
  onMainBalanceBottom,
}: Props) {
  const overviewTop = useRef(0);
  const balanceBottom = useRef(0);
  const reportBalanceBottom = () => onMainBalanceBottom?.(overviewTop.current + balanceBottom.current);
  const [period, choose] = useState<Period>('1D');
  const [page, older] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [source, pick] = useState<WalletProtocolId | null>(null);
  const w = historyWindow(period, now, page);
  const path = (id: WalletProtocolId) =>
    historyPath(id, active ? (id === 'polymarket' ? evm : solana) : null, w);
  const scope = [solana, evm].join('|');
  const reads = {
    spot: useWalletRead<WalletValuePage>(scope, path('spot')),
    phoenix: useWalletRead<WalletValuePage>(scope, path('phoenix')),
    pacifica: useWalletRead<WalletValuePage>(scope, path('pacifica')),
    meteora: useWalletRead<WalletValuePage>(scope, path('meteora')),
    polymarket: useWalletRead<WalletValuePage>(scope, path('polymarket')),
  };
  const refreshReads = useRef<() => void>(() => {});
  refreshReads.current = () => {
    Object.values(reads).forEach((read) => read.retry());
    holdings.retry();
  };
  useEffect(() => {
    if (!refreshKey) return;
    refreshReads.current();
  }, [refreshKey]);
  useEffect(() => {
    pick(null);
    older(0);
    choose('1D');
  }, [scope]);
  const current = balanceCoverage(totals.totalUsd, walletSources, holdings.data);
  const headline =
    current.value === null
      ? summaryLoading || holdings.loading
        ? 'Loading portfolio…'
        : 'Portfolio unavailable'
      : usd(current.value);
  const currentNote =
    holdings.error && holdings.data
      ? 'Holdings may be stale'
      : current.unpriced > 0
        ? 'Some assets unpriced'
        : current.partial
          ? 'Partial or stale balance'
          : note;
  useEffect(() => {
    onCompactValue?.(headline);
  }, [headline, onCompactValue]);
  const ids = WALLET_PROTOCOL_IDS.filter((id) => !!path(id) && walletSources[id].status !== 'idle');
  const selected = focus ?? source;
  const sources = selected ? [selected] : ids;
  const loading = sources.some((id) => reads[id].loading);
  const grid = portfolioGrid(
    sources.map((id) => (reads[id].data?.source === id ? reads[id].data : undefined)),
    w,
  );
  const timeline = grid.map((point) => point.time);
  const scrubber = useTimeScrubber({
    times: timeline,
    bounds: { start: timeline[0] ?? w.start, end: timeline.at(-1) ?? w.end },
    width: 360,
    resetKey: scope + '|' + period + '|' + selected,
  });
  const { selectedTime } = scrubber;
  const points = grid.filter((p) => p.value !== null);
  const first = points[0],
    last = points[points.length - 1];
  const cursor = selectedTime === null ? undefined : grid.find((point) => point.time === selectedTime);
  const delta = first && last && points.length > 1 ? last.value! - first.value! : null;
  const incomplete = points.length !== w.count;
  const reduced = useReducedMotion();
  const morph = useAnimatedStyle(() => {
    const progress = reduced ? 0 : Math.max(0, Math.min(scroll.value / 95, 1));
    return {
      transform: [{ translateY: progress * 32 }, { scaleY: 1 - progress * 0.69 }],
    };
  });
  const reset = () => {
    scrubber.end();
    setNow(Date.now());
  };
  const date = (time: number) =>
    new Date(time).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: '2-digit',
    });
  return (
    <View
      style={{ paddingTop: 6, paddingBottom: 8 }}
      onLayout={(event) => {
        overviewTop.current = event.nativeEvent.layout.y;
        reportBalanceBottom();
      }}
    >
      <View style={s.row}>
        <Text style={[s.title, { fontSize: 18 }]}>Portfolio</Text>
        <Pressable
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={hidden ? 'Show balances' : 'Hide balances'}
          onPress={toggle}
        >
          <MaterialIcons name={hidden ? 'visibility-off' : 'visibility'} size={22} color={c.dim} />
        </Pressable>
        <Text style={[s.note, { marginLeft: 'auto' }]}>Current value</Text>
      </View>
      <View
        onLayout={(event) => {
          balanceBottom.current = event.nativeEvent.layout.y + event.nativeEvent.layout.height;
          reportBalanceBottom();
        }}
      >
        <RollingNumber
          value={headline}
          masked={hidden}
          accessibilityLabel={hidden ? 'Portfolio balance hidden' : `Portfolio balance ${headline}`}
        />
      </View>
      {!!currentNote && (
        <View style={s.row}>
          <Text style={[s.note, { flexShrink: 1 }]}>{currentNote}</Text>
          <Action label="Retry" onPress={retry} />
        </View>
      )}
      {holdings.error ? <Action label="Retry holdings" onPress={holdings.retry} /> : null}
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
            accessibilityLabel={
              hidden
                ? `${item.symbol ?? 'Token'} balance hidden, unpriced`
                : `${item.symbol ?? item.mint} ${holdingQuantity(item.quantityRaw, item.decimals)} units, unpriced`
            }
          >
            {item.symbol ?? item.mint.slice(0, 8)} ·{' '}
            {hidden ? '••••' : holdingQuantity(item.quantityRaw, item.decimals)} · Unpriced
          </Text>
        ))}
      {ids.length > 0 && (
        <>
          {selected && <Text style={s.title}>{sourceNames[selected]} history</Text>}
          {loading && !points.length ? (
            <Text style={s.note}>Loading history…</Text>
          ) : (
            <>
              {incomplete && (
                <Text style={s.note}>
                  {selected ? 'Source history incomplete' : 'Portfolio history incomplete'}
                </Text>
              )}
              {first && last && (
                <Text style={s.note}>
                  {cursor
                    ? new Date(cursor.time).toLocaleString()
                    : first === last
                      ? new Date(first.time).toLocaleString()
                      : date(first.time) + ' – ' + date(last.time)}
                  {hidden
                    ? '  ••••'
                    : cursor
                      ? '  ' + (cursor.value == null ? 'Gap' : usd(cursor.value))
                      : delta === null
                        ? '  ' + usd(first.value!)
                        : '   ' + (delta >= 0 ? '+' : '') + usd(delta) + ' including transfers'}
                </Text>
              )}
              {!hidden && points.length > 1 && (
                <Animated.View style={[{ height: 106 }, morph]}>
                  <Trace
                    data={grid}
                    selectedTime={selectedTime}
                    begin={scrubber.begin}
                    move={scrubber.move}
                    cancel={scrubber.cancel}
                    end={scrubber.end}
                    previous={scrubber.previous}
                    next={scrubber.next}
                    label={(selected ? sourceNames[selected] : 'Portfolio') + ' history'}
                  />
                </Animated.View>
              )}
              {(incomplete || selected) && !focus && (
                <View style={[s.row, { marginTop: 6 }]}>
                  {selected && (
                    <Action
                      label="Portfolio"
                      onPress={() => {
                        pick(null);
                        scrubber.end();
                      }}
                    />
                  )}
                  {ids.map((id) => (
                    <Action
                      key={id}
                      active={selected === id}
                      label={sourceNames[id] + ' · ' + (reads[id].data?.coverage ?? 'unavailable')}
                      onPress={() => {
                        pick(id);
                        scrubber.end();
                      }}
                    />
                  ))}
                </View>
              )}
              {sources.some((id) => reads[id].error) && (
                <Action label="Retry history" onPress={() => sources.forEach((id) => reads[id].retry())} />
              )}
            </>
          )}
          <Periods
            all
            period={period}
            choose={(p) => {
              choose(p);
              older(0);
              reset();
            }}
          />
          {period === 'All' && (
            <View style={s.row}>
              <Action
                label="Older year"
                onPress={() => {
                  older(page + 1);
                  scrubber.end();
                }}
              />
              <Text style={s.note}>
                {date(w.start)} – {date(w.end)}
              </Text>
              {!!page && (
                <Action
                  label="Newer year"
                  onPress={() => {
                    older(page - 1);
                    scrubber.end();
                  }}
                />
              )}
            </View>
          )}
        </>
      )}
    </View>
  );
}
