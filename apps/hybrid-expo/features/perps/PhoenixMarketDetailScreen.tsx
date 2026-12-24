import { useCallback, useEffect, useRef, useState } from 'react';
import { useProfileLauncher } from './profile/launcher';
import { useRouter } from 'expo-router';
import {
  ActivityIndicator,
  Pressable,
  useWindowDimensions,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppProfileButton } from '@/components/AppProfileButton';
import { MeteoraBack } from '../meteora/components/MeteoraBack';
import { METEORA_COLORS as c } from '../meteora/meteora.theme';
import { useWallet } from '@/hooks/useWallet';
import { formatUsdCompact, NO_DATA } from '@/lib/format';
import { parseDiscovery, price } from './discovery/model';
import { requestCatalog } from './discovery/useDiscovery';
import { fetchPhoenixMarket, fetchDayMarks, type PhoenixMarket } from './phoenix.api';
import { applyPhoenixLiveMarketStats } from './phoenix.live';
import { changes, cutoff, dayRange, selectedCatalog, step, verifyListing } from './detail';
import { PhoenixPriceChart, type ChartContext } from './PhoenixPriceChart';
import { PhoenixTrade } from './PhoenixTrade';

type Listing = ReturnType<typeof verifyListing>;

function useDay(symbol: string) {
  const [range, setRange] = useState<ReturnType<typeof dayRange>>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      const end = cutoff(Date.now());
      setRange(null);
      const rows = await fetchDayMarks(symbol, end, ctrl.signal).catch(() => []);
      if (ctrl.signal.aborted) return;
      const value = cutoff(Date.now()) === end ? dayRange(rows, end) : null;
      setRange(value);
      timer = setTimeout(load, Math.max(0, Math.min(value ? step : 30000, end + step - Date.now())));
    }
    void load();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [symbol]);
  return range;
}

export function PhoenixMarketDetailScreen({ symbol, marketId }: { symbol: string; marketId?: string }) {
  const launcher = useProfileLauncher();
  const router = useRouter();
  const [trading, setTrading] = useState(false);
  const dismiss = useRef<() => void>(() => {});
  const back = useRef<() => void>(() => {});
  const wallet = useWallet();
  const insets = useSafeAreaInsets();
  const [attempt, retry] = useState(0);
  const [verified, setVerified] = useState<{ market: PhoenixMarket; listing: Listing } | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    async function load() {
      if (!/^[A-Z0-9]+-PERP$/.test(symbol)) throw Error('Invalid Phoenix symbol');
      const [market, snapshot] = await Promise.all([
        fetchPhoenixMarket(symbol, ctrl.signal),
        (!attempt && selectedCatalog(marketId)) || requestCatalog(ctrl.signal).then(parseDiscovery),
      ]);
      const listing = verifyListing(snapshot, market, symbol, marketId);
      if (!ctrl.signal.aborted) setVerified({ market, listing });
    }
    void load().catch(() => {
      if (!ctrl.signal.aborted) setError(true);
    });
    return () => ctrl.abort();
  }, [symbol, marketId, attempt]);
  const setMarket = useCallback(
    (action: React.SetStateAction<PhoenixMarket>) =>
      setVerified((v) =>
        v ? { ...v, market: typeof action === 'function' ? action(v.market) : action } : v,
      ),
    [],
  );
  const current = verified?.market.symbol.toUpperCase() === symbol ? verified : null;
  return (
    <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: c.screen }}>
      <View style={s.header}>
        <MeteoraBack
          onPress={() =>
            trading ? back.current() : router.canGoBack() ? router.back() : router.replace('/markets/phoenix')
          }
        />
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={s.name} numberOfLines={trading ? 2 : 1} adjustsFontSizeToFit>
            {verified ? verified.listing.label + '-PERP' : 'Market'}
          </Text>
          {!trading && <Text style={[s.caption, { fontSize: 11 }]}>Phoenix</Text>}
        </View>
        {!!verified?.market.maxLeverage && verified.market.maxLeverage > 0 && (
          <Text style={s.max}>Max {verified.market.maxLeverage}×</Text>
        )}
        {trading ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close trade"
            style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}
            onPress={() => dismiss.current()}
          >
            <Text style={{ color: c.accent, fontWeight: '700' }}>Close</Text>
          </Pressable>
        ) : (
          <AppProfileButton
            label="Open Phoenix profile"
            connected={wallet.connected}
            triggerRef={launcher.ref}
            onPress={() => launcher.open(current?.listing)}
          />
        )}
      </View>
      {current ? (
        <Detail setMarket={setMarket} key={symbol} {...current} {...{ trading, setTrading, dismiss, back }} />
      ) : (
        <View style={s.center}>
          {error ? (
            <>
              <Text style={s.name}>Phoenix market unavailable</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setError(false);
                  retry((v) => v + 1);
                }}
              >
                <Text style={s.max}>Retry</Text>
              </Pressable>
            </>
          ) : (
            <ActivityIndicator accessibilityLabel="Checking Phoenix listing" color={c.accent} />
          )}
        </View>
      )}
    </View>
  );
}

const usd = (n: number | null) =>
  n === null || n < 0 ? NO_DATA : n >= 1e6 ? formatUsdCompact(n) : price(n, false);

function Detail({
  market,
  setMarket,
  listing,
  trading,
  setTrading,
  dismiss,
  back,
}: {
  market: PhoenixMarket;
  setMarket: React.Dispatch<React.SetStateAction<PhoenixMarket>>;
  listing: Listing;
  trading: boolean;
  setTrading: (value: boolean) => void;
  dismiss: React.RefObject<() => void>;
  back: React.RefObject<() => void>;
}) {
  const context = useRef<ChartContext | null>(null);
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  useEffect(() => {
    if (!trading) scroll.current?.scrollTo({ y: offset.current, animated: false });
  }, [trading]);
  useEffect(() => () => setTrading(false), [setTrading]);
  const { height } = useWindowDimensions();

  const [inspection, inspect] = useState<{ time: number; price: number } | null>(null);
  const fx = listing.asset === 'fx';
  const quote = price(inspection?.price ?? market.markPrice, fx);
  const range = useDay(market.venueSymbol);
  const change = changes(market.markPrice, market.yesterdayPrice, fx);
  const color = change?.diff ? (change.diff > 0 ? c.positive : c.negative) : c.textDim;
  const stats = [
    ['24h High', price(range?.high ?? null, fx)],
    ['24h Low', price(range?.low ?? null, fx)],
    ['24h Volume', usd(market.volume24h)],
    ['24h Change', change?.percent ?? NO_DATA],
    ['Open Interest', usd(market.openInterest)],
  ];
  return (
    <>
      <ScrollView
        ref={scroll}
        onScroll={(e) => {
          if (!trading) offset.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        style={trading ? { ...StyleSheet.absoluteFillObject, opacity: 0 } : { flex: 1 }}
        pointerEvents={trading ? 'none' : 'auto'}
        aria-hidden={trading}
        accessibilityElementsHidden={trading}
        importantForAccessibility={trading ? 'no-hide-descendants' : 'auto'}
        showsVerticalScrollIndicator={false}
      >
        <PhoenixPriceChart
          context={context}
          quote={
            <View style={s.quote}>
              <Text style={[s.price, quote.length > 9 && { fontSize: 16 }]} adjustsFontSizeToFit>
                {quote}
              </Text>
              {inspection ? (
                <Text style={s.caption}>
                  Trade · {new Date(inspection.time).toISOString().slice(0, 16).replace('T', ' ')} UTC
                </Text>
              ) : (
                <Text
                  style={[s.change, { color }]}
                  accessibilityLabel={
                    change
                      ? '24 hour change, ' +
                        (change.diff > 0 ? 'up ' : change.diff < 0 ? 'down ' : 'unchanged ') +
                        change.amount +
                        ', ' +
                        change.percent
                      : '24 hour change unavailable'
                  }
                >
                  {change?.amount ?? NO_DATA} {change?.percent ?? NO_DATA}
                </Text>
              )}
            </View>
          }
          symbol={market.venueSymbol}
          fx={fx}
          height={Math.min(300, Math.max(230, height * 0.41))}
          onScrub={(value, time) => inspect(value != null && time != null ? { time, price: value } : null)}
          onLiveMarketStats={(stats) => setMarket((m) => applyPhoenixLiveMarketStats(m, stats))}
        />
        <View style={s.grid}>
          {stats.map(([label, value]) => (
            <View key={label} style={s.cell}>
              <Text style={s.caption}>{label}</Text>
              <Text style={[s.value, label === '24h Change' && { color }]}>{value}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
      <PhoenixTrade {...{ market, trading, setTrading, dismiss, back, context, fx }} onMarket={setMarket} />
    </>
  );
}
const s = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    minHeight: 52,
    borderBottomWidth: 1,
    borderColor: c.border,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  name: { fontSize: 15, fontWeight: '700', color: c.text, flexShrink: 1 },
  caption: { fontSize: 12, color: c.textDim },
  max: {
    fontSize: 10,
    color: c.text,
    fontWeight: '700',
    backgroundColor: c.border,
    padding: 3,
    borderRadius: 4,
  },
  quote: { flex: 1, gap: 1 },
  price: { fontSize: 21, fontWeight: '700', fontVariant: ['tabular-nums'], color: c.text },
  change: { fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] },
  value: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'], color: c.text },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 14, justifyContent: 'space-between' },
  cell: { width: '47%', gap: 4, paddingVertical: 12, borderBottomWidth: 1, borderColor: c.border },
});
