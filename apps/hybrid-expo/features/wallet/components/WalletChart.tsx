import { useAnimatedProps, type SharedValue } from 'react-native-reanimated';
import { Guide, Endpoint } from './MarketMarkers';
import { useEffect, useLayoutEffect, useMemo, useState, useRef } from 'react';
import { Pressable, Image, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import type { Holding } from '@myboon/shared/wallet-summary';
import { TokenMark } from './TokenMark';
import { tokenPrice } from '../token-price';
import Svg, { Path, Line, Circle, Defs, LinearGradient, Stop } from 'react-native-svg';
import { swapTheme as c } from '@/features/swap/swap.theme';
import { subscribeHistory } from '../../feed/use-replay';
import {
  comparisonWindow,
  historyWindow,
  marketGrid,
  marketPath,
  periodChange,
  periods,
  tokenInstrument,
  type Period,
  type Sample,
} from '../token-history';
import { MarketCredit } from '@/components/MarketCredit';
import { formatSpotPrice } from '../app-view/spot-token-list';
import { s, Action } from './WalletRead';
import { useTimeScrubber } from '@/components/ui/useTimeScrubber';
import SegmentedControl from '@/components/ui/SegmentedControl';

export function Periods({
  period,
  choose,
  all = false,
  profile,
}: {
  period: Period;
  choose: (p: Period) => void;
  all?: boolean;
  profile?: { selected: string; text: string; muted: string };
}) {
  if (profile) {
    return (
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: 4 }}>
        {periods.filter((p) => p !== '1Y').map((p) => (
          <Pressable
            key={p}
            accessibilityRole="tab"
            accessibilityState={{ selected: p === period }}
            onPress={() => choose(p)}
            style={{ flex: 1, minHeight: 44, justifyContent: 'center' }}
          >
            <View style={{ minHeight: 31, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
              backgroundColor: period === p ? profile.selected : undefined }}>
            <Text style={{ fontWeight: '600', fontSize: 12, color: p === period ? profile.text : profile.muted }}>{p}</Text>
            </View>
          </Pressable>
        ))}
      </View>
    );
  }
  return (
    <SegmentedControl
      variant="compact"
      options={periods.filter((p) => all || p !== 'All').map((p) => ({ key: p, label: p }))}
      selectedKey={period}
      onValueChange={(key) => choose(key as Period)}
    />
  );
}

export function Trace({
  data,
  selectedTime,
  begin,
  move,
  cancel,
  end,
  previous,
  next,
  trend,
  elapsed = false,
  spokenValue,
  small = false,
  tokenRow = false,
  previousGrid,
  collapse,
  reduced = false,
  label,
}: {
  data: Sample[];
  selectedTime: number | null;
  begin: (x: number, width: number) => void;
  move: (x: number, width: number) => void;
  cancel: () => void;
  end: () => void;
  previous: () => void;
  next: () => void;
  trend?: string;
  elapsed?: boolean;
  spokenValue?: string;
  small?: boolean;
  tokenRow?: boolean;
  previousGrid?: Sample[];
  collapse?: { scroll: SharedValue<number>; distance: number };
  reduced?: boolean;
  label: string;
}) {
  const origin = useRef({ x: 0, y: 0 });
  const [width, set] = useState(1);
  const scrubX = (x: number) => x - (width * 4) / 360;
  const plotWidth = (width * 352) / 360;
  const [from] = useState(() => {
    if (
      reduced ||
      !previousGrid?.length ||
      previousGrid.some((p) => p.value == null) ||
      data.some((p) => p.value == null)
    )
      return null;
    const values = previousGrid.map((p) => p.value!);
    const min = Math.min(...values),
      max = Math.max(...values);
    return values.map((v) => (max === min ? 50 : 94 - (88 * (v - min)) / (max - min)));
  });
  const [progress, advance] = useState(from ? 0 : 1);
  useEffect(() => {
    if (!from) return;
    let frame = 0;
    const start = performance.now();
    const draw = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - start) / 235));
      advance(1 - (1 - t) ** 3);
      if (t < 1) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [from]);
  const decoration = useAnimatedProps(() => ({
    opacity: !collapse || reduced ? 1 : Math.max(0, 1 - collapse.scroll.value / (collapse.distance * 0.42)),
  }));
  const values = data.flatMap((d) => (d.value === null ? [] : [d.value]));
  const min = Math.min(...values),
    max = Math.max(...values);
  const duration = elapsed && data.length ? data[data.length - 1].time - data[0].time : 0;
  const x = (i: number) =>
    4 + 352 * (duration > 0 ? (data[i].time - data[0].time) / duration : i / Math.max(1, data.length - 1));
  const y = (v: number) => (max === min ? 50 : 94 - (88 * (v - min)) / (max - min));
  const ordinate = (i: number) => {
    const dest = y(data[i].value!);
    if (!from || progress >= 1 || selectedTime != null) return dest;
    const position = (i * (from.length - 1)) / Math.max(1, data.length - 1);
    const a = Math.floor(position),
      b = Math.min(a + 1, from.length - 1);
    const source = from[a] + (position - a) * (from[b] - from[a]);
    return source + (dest - source) * progress;
  };
  const index = selectedTime === null ? null : data.findIndex((sample) => sample.time === selectedTime);
  let line = '',
    fill = '';
  let endpoint = -1;
  const singles: number[] = [];
  data.forEach(({ value }, i) => {
    if (value === null) return;
    endpoint = i;
    const start = data[i - 1]?.value == null;
    const end = data[i + 1]?.value == null;
    const coords = x(i) + ' ' + ordinate(i);
    line += (start ? 'M' : 'L') + coords;
    fill += (start ? 'M' + x(i) + ' 100' : '') + 'L' + coords + (end ? 'L' + x(i) + ' 100Z' : '');
    if (start && end) singles.push(i);
  });

  if (index !== null && index >= 0) endpoint = data[index].value == null ? -1 : index;
  const point = index === null || index < 0 ? undefined : data[index];
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{
        text: spokenValue ?? (point ? new Date(point.time).toLocaleString() + ' ' + (point.value ?? 'Gap') : 'Latest'),
      }}
      accessibilityActions={[
        { name: 'increment' },
        { name: 'decrement' },
        { name: 'activate', label: 'Latest' },
      ]}
      onAccessibilityAction={({ nativeEvent: { actionName: name } }) =>
        name === 'activate' ? end() : name === 'increment' ? next() : previous()
      }
      onLayout={(e) => set(e.nativeEvent.layout.width)}
      onTouchStart={collapse ? (e) => begin(scrubX(e.nativeEvent.locationX), plotWidth) : undefined}
      onTouchEnd={collapse ? end : undefined}
      onTouchCancel={collapse ? cancel : undefined}
      onStartShouldSetResponder={({ nativeEvent: e }) => {
        origin.current = { x: e.pageX, y: e.pageY };
        return false;
      }}
      onMoveShouldSetResponder={({ nativeEvent: e }) =>
        Math.abs(e.pageX - origin.current.x) > Math.max(4, Math.abs(e.pageY - origin.current.y))
      }
      onResponderGrant={(e) => begin(scrubX(e.nativeEvent.locationX), plotWidth)}
      onResponderMove={(e) => move(scrubX(e.nativeEvent.locationX), plotWidth)}
      onResponderTerminate={cancel}
      onResponderRelease={end}
      style={small ? { width: tokenRow ? '100%' : 76, height: 42 } : { flex: 1, minHeight: 26 }}
    >
      <Svg pointerEvents="none" width="100%" height="100%" viewBox="0 0 360 100" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={trend ?? c.positive} stopOpacity={trend ? 0.3 : 0.25} />
            <Stop offset="1" stopColor={trend ?? c.positive} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        {!small && (
          <Guide
            animatedProps={decoration}
            d="M0 18H360M0 50H360M0 82H360"
            stroke={c.border}
            strokeDasharray="2 5"
          />
        )}
        {!!fill && !tokenRow && <Path d={fill} fill="url(#fade)" />}
        {!!line && (
          <Path
            d={line}
            fill="none"
            stroke={trend ?? c.positive}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect={trend ? 'non-scaling-stroke' : undefined}
            strokeWidth={tokenRow ? 1.65 : trend ? 2.4 : small ? 5 : 2.4}
          />
        )}
        {trend && endpoint >= 0 && (
          <Endpoint
            animatedProps={decoration}
            cx={x(endpoint)}
            cy={ordinate(endpoint)}
            r={small ? 6 : 4}
            fill={tokenRow && index !== null ? c.gold : trend}
            stroke={c.navy}
          />
        )}
        {singles.filter((i) => !tokenRow || i !== endpoint).map((i) => (
          <Circle key={i} cx={x(i)} cy={y(data[i]!.value!)} r={small ? 6 : 3} fill={trend ?? c.positive} />
        ))}
        {index !== null && index >= 0 && (
          <Line
            x1={x(index)}
            x2={x(index)}
            y1={0}
            y2={100}
            stroke={collapse ? c.dim : c.gold}
            strokeDasharray={collapse ? '3 4' : undefined}
            strokeWidth={small ? 5 : collapse ? 1 : 2}
          />
        )}
      </Svg>
    </View>
  );
}

export function useMarket(address: string, native: boolean, period: Period, end: number, scope: 'row' | 'chart' = 'row') {
  const [retry, set] = useState(0);
  const instrument = tokenInstrument(address, native);
  const window = useMemo(() => scope === 'chart' ? comparisonWindow(period, end) : historyWindow(period, end),
    [scope, period, end]);
  const path = instrument ? marketPath(instrument, window) : null;
  const [result, save] = useState<{ path: string; data: Sample[] }>();
  useEffect(() => {
    if (!path || !instrument) return;
    let current = true;
    const read = subscribeHistory(path, 'wallet' + retry);
    const receive = (data: Parameters<typeof marketGrid>[0]) => {
      if (current)
        save({
          path,
          data: marketGrid(data, instrument, window),
        });
    };
    void read.promise.then(receive, () => receive(null));
    return () => {
      current = false;
      read.release();
    };
  }, [path, instrument, window, retry]);
  return {
    data: path === result?.path ? result?.data : path ? undefined : [],
    retry: () => {
      save(undefined);
      set((n) => n + 1);
    },
  };
}

function chartReading(data: Sample[] | undefined, sample: Sample | undefined, price: string) {
  const change = periodChange(data, sample);
  const delta = change === null ? '' : (change >= 0 ? '+' : '') + change.toFixed(2) + '%';
  const trend = change === null || change === 0 ? c.dim : change < 0 ? c.error : c.positive;
  const stamp = sample ? new Date(sample.time).toLocaleString() : '';
  const spoken = [stamp, sample?.value == null ? 'Gap' : price, delta].filter(Boolean).join(' · ');
  return { delta, trend, stamp, spoken };
}

export function TokenChart({
  address,
  native,
  symbol,
  compact = false,
  logoURI,
  preview,
  alternate,
  switchAsset,
  adaptive = false,
  detail,
  onOverflow,
}: {
  address: string;
  native: boolean;
  symbol: string;
  compact?: boolean;
  logoURI?: string | null;
  preview?: boolean;
  alternate?: string;
  switchAsset?: () => void;
  adaptive?: boolean;
  detail?: Holding;
  onOverflow?: (note: string | null) => void;
}) {
  const [height, setHeight] = useState(0);
  const [period, choose] = useState<Period>('1D');
  const [end] = useState(Date.now);
  const { data, retry } = useMarket(address, native, period, end, 'chart');
  const times = data?.map((point) => point.time) ?? [];
  const scrubber = useTimeScrubber({
    times,
    bounds: { start: times[0] ?? 0, end: times.at(-1) ?? 0 },
    width: 1,
    resetKey: [address, native, period, !!preview].join('|'),
  });
  const sample =
    data?.find((point) => point.time === scrubber.selectedTime) ??
    (scrubber.selectedTime === null ? data?.at(-1) : undefined);
  const available = data?.some((d) => d.value !== null);
  if (detail) {
    return (
      <DetailMarket
        key={detail.assetKey + '|' + period}
        item={detail}
        icon={logoURI}
        symbol={symbol}
        sample={sample}
        data={data}
        period={period}
        retry={retry}
        scrubber={scrubber}
        choose={(next) => { scrubber.end(); choose(next); }}
        onOverflow={onOverflow}
      />
    );
  }
  const price = sample?.value != null ? formatSpotPrice(sample.value) : '—';
  const { delta, trend, stamp, spoken } = chartReading(data, sample, price);
  if (adaptive) {
    const tiny = height < 89,
      short = height < 187;
    const graph =
      available && data ? (
        <Trace
          label={symbol + ' price'}
          trend={trend}
          spokenValue={spoken}
          small={tiny}
          data={data}
          selectedTime={sample?.value == null ? sample?.time ?? null : scrubber.selectedTime}
          begin={scrubber.begin}
          move={scrubber.move}
          cancel={scrubber.cancel}
          end={scrubber.end}
          previous={scrubber.previous}
          next={scrubber.next}
        />
      ) : data ? (
        <Action label={tiny ? 'Retry' : 'Price history unavailable · Retry'} onPress={retry} />
      ) : (
        <Text style={s.note}>Loading prices…</Text>
      );
    return (
      <View
        style={{ flex: 1, paddingHorizontal: 20, justifyContent: 'center' }}
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <Pressable
            accessibilityRole="button"
            disabled={!switchAsset}
            onPress={switchAsset}
            accessibilityLabel={switchAsset ? symbol + ', show ' + alternate + ' chart' : symbol}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, flexShrink: 1 }}
          >
            {!!logoURI && (
              <Image source={{ uri: logoURI }} style={{ width: 26, height: 26, borderRadius: 13 }} />
            )}
            <Text style={[s.title, { flexShrink: 1 }]}>
              {symbol}
              {switchAsset ? ' ⇄' : ''}
            </Text>
            {preview && <Text style={{ color: c.gold, fontSize: 12 }}>Preview</Text>}
          </Pressable>
          {!short && <Text style={s.note}>{period}</Text>}
          {tiny && graph}
          {short && <Text style={s.title}>{price}</Text>}
        </View>
        {!short && (
          <>
            <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
              <Text style={[s.title, { fontSize: 28, flexShrink: 1 }]}>
                {price}
              </Text>
              {!!delta && <Text style={{ color: trend, fontWeight: '600' }}>{delta}</Text>}
            </View>
            <Text style={s.note}>{stamp}</Text>
          </>
        )}
        {!tiny && <View style={{ flex: 1 }}>{graph}</View>}
        {!short && (
          <Periods
            period={period}
            choose={(p) => {
              scrubber.end();
              choose(p);
            }}
          />
        )}
        <MarketCredit style={s.note} sources="CoinGecko" />
      </View>
    );
  }
  return (
    <View style={{ paddingHorizontal: 14, paddingVertical: 4 }}>
      <Text style={s.title}>
        {symbol} · Market price {price}
      </Text>
      {!compact && (
        <>
          <Text style={s.note}>{stamp}</Text>
          {!data ? (
            <Text style={s.note}>Loading prices…</Text>
          ) : available ? (
            <View style={{ height: 96 }}>
              <Trace
                label={symbol + ' price'}
                spokenValue={spoken}
                trend={trend}
                data={data}
                selectedTime={sample?.value == null ? sample?.time ?? null : scrubber.selectedTime}
                begin={scrubber.begin}
                move={scrubber.move}
                cancel={scrubber.cancel}
                end={scrubber.end}
                previous={scrubber.previous}
                next={scrubber.next}
              />
            </View>
          ) : (
            <View style={s.row}>
              <Text style={s.note}>Price history unavailable</Text>
              <Action label="Retry" onPress={retry} />
            </View>
          )}
          <Periods
            period={period}
            choose={(p) => {
              scrubber.end();
              choose(p);
            }}
          />
          <MarketCredit style={s.note} sources="CoinGecko" />
        </>
      )}
    </View>
  );
}

function DetailMarket({
  item, icon, symbol, sample, data, retry, period, choose, scrubber, onOverflow,
}: {
  item: Holding;
  icon?: string | null;
  symbol: string;
  sample?: Sample;
  data?: Sample[];
  retry: () => void;
  period: Period;
  choose: (next: Period) => void;
  scrubber: ReturnType<typeof useTimeScrubber>;
  onOverflow?: (note: string | null) => void;
}) {
  const [full, setFull] = useState(false);
  const [{ height, width }, measure] = useState({ height: 0, width: 0 });
  const { fontScale } = useWindowDimensions();
  const compact = height < 205 * fontScale;
  const available = data?.some((point) => point.value !== null);
  const value = sample?.value;
  const price = value != null ? tokenPrice(item.mint, value, full) : '—';
  const { delta, trend, stamp, spoken } = chartReading(data, sample, price);
  const overflow = full && value != null && (compact || (price.length * 18 + 102) * fontScale > width);
  const note = overflow ? symbol + ' · ' + spoken : null;
  useLayoutEffect(() => {
    onOverflow?.(note);
    return () => onOverflow?.(null);
  }, [onOverflow, note]);
  const priceButton = value == null ? (
    <Text style={s.title}>—</Text>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={full ? 'Show compact price' : 'Show full price'}
      accessibilityValue={{ text: price }}
      accessibilityState={{ expanded: full }}
      onPress={() => setFull((previous) => !previous)}
      style={{ flexShrink: 1, minHeight: 42, justifyContent: 'center' }}
    >
      <Text style={[s.title, { fontSize: compact ? 16 : 28 }]}>
        {overflow ? tokenPrice(item.mint, value) + ' ⌄' : price}
      </Text>
    </Pressable>
  );
  const changeLabel = delta ? <Text style={{ color: trend, fontWeight: '600' }}>{delta}</Text> : null;
  return (
    <ScrollView
      onLayout={({ nativeEvent: { layout } }) => measure({ height: layout.height, width: layout.width })}
      contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 18, paddingBottom: 4 }}
    >
      <View style={[s.row, { minHeight: 36 }]}>
        <TokenMark item={item} icon={icon} />
        <Text style={[s.title, { flexShrink: 1 }]}>{symbol}</Text>
        {compact ? priceButton : null}
        {compact ? changeLabel : null}
        <Text style={[s.note, { marginLeft: 'auto' }]}>{period}</Text>
      </View>
      {!compact && <View style={s.row}>{priceButton}{changeLabel}</View>}
      {compact && <MarketCredit standalone style={s.note} sources="CoinGecko" />}
      <Text style={s.note}>{stamp}</Text>
      <View style={{ minHeight: 42, flexGrow: 1, justifyContent: 'center' }}>
        {available && data ? (
          <Trace
            label={symbol + ' price'}
            spokenValue={spoken}
            trend={trend}
            data={data}
            selectedTime={value == null ? sample?.time ?? null : scrubber.selectedTime}
            begin={scrubber.begin}
            move={scrubber.move}
            cancel={scrubber.cancel}
            end={scrubber.end}
            previous={scrubber.previous}
            next={scrubber.next}
          />
        ) : data ? (
          <Action label="Price history unavailable · Retry" onPress={retry} />
        ) : (
          <Text style={s.note}>Loading prices…</Text>
        )}
      </View>
      <Periods period={period} choose={choose} />
      {!compact && <MarketCredit standalone style={s.note} sources="CoinGecko" />}
    </ScrollView>
  );
}
