import { Redirect, Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PriceChartPanel, type MarketCandle, type MarketChartSelection, type MarketChartStatus } from '@/features/charts';
import { tokens } from '@/theme/tokens';

const { colors } = tokens;
const scenarios = {
  Ready: { kind: 'ready' },
  Loading: { kind: 'loading' },
  Empty: { kind: 'empty', title: 'No trades yet' },
  Failed: { kind: 'error', title: 'History unavailable' },
  Retained: { kind: 'error', title: 'Refresh failed', description: 'Showing the previous snapshot.' },
} satisfies Record<string, MarketChartStatus>;

function fixture(): MarketCandle[] {
  const price = (i: number) => 146 + Math.sin(i / 6) + Math.cos(i / 2) * 0.44 + Math.sin(i * 8) * 0.18;
  return Array.from({ length: 500 }, (_, i) => {
    const open = price(i);
    const close = price(i + 1);
    return {
      timeMs: Date.UTC(2026, 0, 1, 11, (i - 499) * 5),
      open, close, high: Math.max(open, close) + 0.08 + (i % 7) * 0.018,
      low: Math.min(open, close) - 0.045 - (i % 4) * 0.04,
      volume: 12 + (i * 37) % 60 + Math.abs(close - open) * 100,
    };
  });
}

export default function DevMarketChartRoute() {
  if (!__DEV__) return <Redirect href="/" />;
  return <Preview />;
}

const emptySelection = { candle: null, candleIndex: null };
const formatPrice = (value: number) => '$' + value.toFixed(2);
const formatVolume = (value: number) => value.toFixed(2);
const formatTime = (time: number) => new Date(time).toISOString().slice(11, 16);
const formatInspectionTime = (time: number) =>
  new Date(time).toLocaleString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) + ' ' + formatTime(time) + ' UTC';

function Readout({ candle, live }: { candle: MarketCandle | null; live: number | null }) {
  const { width, fontScale } = useWindowDimensions();
  const columns = Math.max(1, Math.min(5, Math.floor((width - 24) / (70 * fontScale))));
  const row = Math.ceil((tokens.fontSize.sm + tokens.fontSize.md) * 1.5 * fontScale) + 2 * tokens.spacing.xs;
  const fields = candle ? [
    ['Open', formatPrice(candle.open)], ['High', formatPrice(candle.high)],
    ['Low', formatPrice(candle.low)], ['Close', formatPrice(candle.close)],
    ...(candle.volume == null ? [] : [['Volume', formatVolume(candle.volume)]]),
  ] : [['Live quote', live === null ? 'Unavailable' : formatPrice(live)]];
  return (
    <View testID="price-readout" style={{ backgroundColor: colors.walletCore, height: row * Math.ceil(5 / columns),
      flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start' }}>
      {fields.map(([label, value]) => (
        <View key={label} style={{ width: candle ? `${100 / columns}%` : '100%', height: row, gap: tokens.spacing.xs }}>
          <Text style={{ fontSize: tokens.fontSize.sm, color: colors.textDim }}>{label}</Text>
          <Text style={{ fontSize: tokens.fontSize.md, color: !candle && live === null ? colors.textDim : colors.bone }}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

function Preview() {
  const [selection, setSelection] = useState<MarketChartSelection>(emptySelection);
  const [candles] = useState(fixture);
  const [scenario, setScenario] = useState<keyof typeof scenarios>('Ready');
  const [quote, setQuote] = useState(true);
  const [historyRun, setHistoryRun] = useState(0);
  const [compact, setCompact] = useState(false);
  const [retries, setRetries] = useState(0);
  const retained = scenario === 'Ready' || scenario === 'Retained';
  const live = quote ? 147.12 : null;
  return (
    <SafeAreaView style={styles.page}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.heading}>Market chart · Simulated</Text>
        <Readout candle={retained ? selection.candle : null} live={live} />
        <View style={{ marginHorizontal: compact ? 26 : 0 }}>
          <PriceChartPanel
            key={historyRun}
            initialRange={historyRun ? { startTimeMs: candles[100].timeMs, endTimeMs: candles[133].timeMs } : undefined}
            marketKey="demo:SOL-USD"
            seriesKey="demo:SOL-USD:5m"
            series={{ kind: 'candles', data: retained ? candles : [] }}
            mode="candles"
            height={compact ? 260 : 400}
            liveQuote={live}
            formatPrice={formatPrice}
            formatTime={formatTime}
            formatInspectionTime={formatInspectionTime}
            formatVolume={formatVolume}
            onSelectionChange={setSelection}
            accessibilityLabel="Simulated SOL price in dollars"
            status={scenarios[scenario]}
            onRetry={() => {
              setRetries(count => count + 1);
              setScenario('Ready');
            }}
          />
        </View>
        <View style={styles.controls}>
          <Choice label={quote ? 'Remove quote' : 'Show quote'} press={() => setQuote(!quote)} />
          <Choice label={compact ? 'Expand' : 'Shrink'} press={() => setCompact(!compact)} />
          {retained && <Choice label="View history" press={() => {
            setSelection(emptySelection);
            setQuote(false);
            setHistoryRun(run => run + 1);
          }} />}
        </View>
        <Text style={styles.note}>Offline fixtures · Retry calls {retries}</Text>
        <View style={styles.controls}>
          {(Object.keys(scenarios) as (keyof typeof scenarios)[]).map(name => (
            <Choice key={name} label={name} selected={scenario === name} press={() => {
              if (name !== 'Ready' && name !== 'Retained') setSelection(emptySelection);
              setScenario(name);
            }} />
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Choice({ label, selected, press }: { label: string; selected?: boolean; press: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={press}
      style={[styles.choice, selected && styles.selected]}>
      <Text style={styles.caption}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.walletCore },
  content: { padding: 12, gap: 12 },
  heading: { color: colors.bone, fontSize: 20, fontWeight: '600' },
  note: { color: colors.textDim },
  caption: { color: colors.bone },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  choice: { minHeight: 48, minWidth: 48, justifyContent: 'center', backgroundColor: colors.backgroundDark,
    paddingHorizontal: 12, borderRadius: 10 },
  selected: { backgroundColor: colors.lift, borderWidth: 1, borderColor: colors.borderMuted },
});
