import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { TokenMark } from './TokenMark';
import type { Holding, WalletSummary, TradingResult } from '@myboon/shared/wallet-summary';
import { swapTheme as c } from '@/features/swap/swap.theme';
import { MarketCredit } from '@/components/MarketCredit';
import { units } from '../asset-ownership';
import { quantity } from '../wallet-history';
import { usd } from '../app-view/phoenix-top';
import { formatSpotPrice, SPOT_DUST_USD } from '../app-view/spot-token-list';
import { Action, State, Coverage, useWalletRead, s } from './WalletRead';
import { Trace, TokenChart, useMarket } from './WalletChart';
import { HoldingUpdates } from './HoldingUpdates';
import { WalletHistory } from './WalletHistory';
import { polymarketCash } from '../asset-sources';
import { historyWindow, tokenInstrument } from '../token-history';
import { tokenPrice } from '../token-price';
import { useTimeScrubber } from '@/components/ui/useTimeScrubber';
import RollingNumber from '@/components/ui/RollingNumber';
import {
  initialPage, tokenLabel, tokenName, tokenPage, valueTarget, type Allocation, type AssetPage,
} from './holding-allocation';
export { tokenName } from './holding-allocation';

function mark(h: Holding) {
  return h.valueUsd == null ? 'Unpriced' : usd(Number(h.valueUsd));
}
export type AssetAllocation = Allocation & {
  tokens: ReturnType<typeof tokenPage>;
  page: AssetPage;
  setPage: (page: AssetPage) => void;
};
type Common = {
  rememberTarget?: (node: React.RefObject<View | null>) => void;
  allocation?: AssetAllocation;
  hidden: boolean;
  open: (item: Holding) => void;
};

function dailyChange(raw: string | null) {
  const change = Number(raw);
  if (!raw?.trim() || !Number.isFinite(change)) return { color: c.dim };
  const rounded = Number(change.toFixed(2));
  return {
    color: rounded < 0 ? c.error : rounded > 0 ? c.positive : c.dim,
    text: (rounded > 0 ? '+' : '') + rounded.toFixed(2) + '%',
  };
}

function RowTrace({ begin, move, cancel, end, ...props }: React.ComponentProps<typeof Trace>) {
  // A refresh can remove the responder before native sends a release or termination.
  const state = useRef<'idle' | 'dragging' | 'removed'>('idle');
  useLayoutEffect(() => {
    state.current = 'idle';
    return () => {
      if (state.current === 'dragging') cancel();
      state.current = 'removed';
    };
  }, [cancel]);
  const finish = (release: () => void) => {
    if (state.current === 'removed') return;
    state.current = 'idle';
    release();
  };
  return (
    <Trace
      {...props}
      small
      tokenRow
      begin={(x, width) => {
        if (state.current === 'removed') return;
        state.current = 'dragging';
        begin(x, width);
      }}
      move={(x, width) => { if (state.current === 'dragging') move(x, width); }}
      cancel={() => finish(cancel)}
      end={() => finish(end)}
    />
  );
}

function Token(props: TokenProps) {
  if (polymarketCash(props.item) || !tokenInstrument(props.item.mint, props.item.kind === 'native')) return <TokenRow {...props} />;
  return <MarketToken {...props} />;
}
function MarketToken(props: TokenProps) {
  const market = useMarket(props.item.mint, props.item.kind === 'native', '1D', props.end);
  const usable = market.data?.some((point) => point.value != null);
  const { setChartCount } = props;
  useLayoutEffect(() => {
    if (!usable) return;
    setChartCount((count) => count + 1);
    return () => setChartCount((count) => count - 1);
  }, [usable, setChartCount]);
  return <TokenRow {...props} market={market} usable={usable} />;
}
type TokenProps = Common & {
  item: Holding;
  icon: string | null;
  setChartCount: React.Dispatch<React.SetStateAction<number>>;
  valueWidth: number;
  fontScale: number;
  scrubber: ReturnType<typeof useTimeScrubber>;
  end: number;
};
function TokenRow({
  item,
  open, allocation, rememberTarget,
  hidden,
  icon,
  valueWidth,
  fontScale,
  scrubber,
  market,
  usable,
}: TokenProps & { market?: ReturnType<typeof useMarket>; usable?: boolean }) {
  const trigger = useRef<View>(null);
  const { selectedTime } = scrubber;
  const data = market?.data;
  const price = data?.find((point) => point.time === selectedTime)?.value;
  const change = dailyChange(item.move24hPct);
  const reading = selectedTime === null ? change.text : price == null ? 'Gap' : tokenPrice(item.mint, price);
  // Size for the entire session, including changes absent at rest. A longer
  // close must not push the next chart out from under the user's finger.
  const longest = useMemo(() => {
    let length = change.text?.length ?? 0;
    for (const point of data ?? []) {
      if (point.value != null) length = Math.max(length, tokenPrice(item.mint, point.value).length);
    }
    return length;
  }, [data, change.text, item.mint]);
  const lines = Math.max(1, Math.ceil(longest * 8 / valueWidth));
  const symbol = tokenName(item);
  const label = tokenLabel(item);
  const value = hidden ? '••••' : mark(item);
  const valueLabel = hidden ? 'Hidden value' : symbol + ' ' + value;
  const segment = !hidden ? allocation?.segments.get(item.assetKey) : undefined;
  const tint = segment && allocation?.focus === item.assetKey ? segment.color : null;
  const showDetails = () => { rememberTarget?.(trigger); open(item); };
  const pin = !hidden && valueTarget(allocation, item.assetKey, 'Explore ' + label + ', ' + value);
  return (
    <View style={[s.entry, s.row, { flexWrap: 'nowrap', gap: 6 }, tint && { backgroundColor: tint + '22', borderRadius: 16 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label + (hidden ? '' : ' · ' + quantity(item.quantityRaw, item.decimals))}
        ref={trigger}
        onPress={showDetails}
        style={[s.row, { flex: 1, minHeight: 44, flexWrap: 'nowrap', gap: 6 }]}
      >
        <TokenMark item={item} icon={icon} />
        <View style={{ flex: 1 }}>
          <Text style={[s.title, tint && { color: tint }]}>{symbol}</Text>
          <Text style={s.note}>{hidden ? '••••' : quantity(item.quantityRaw, item.decimals)}</Text>
          {polymarketCash(item) ? <Text style={s.note}>Polymarket</Text> : item.kind === 'spl' && (
            <Text style={s.note}>{item.mint.slice(0, 4)}…{item.mint.slice(-4)}</Text>
          )}
        </View>
      </Pressable>
      {!hidden && (
        <View style={{ width: '29%', alignItems: 'center' }}>
          {market && (usable && data ? (
            <RowTrace
              label={label + ' price'}
              trend={change.color}
              data={data}
              spokenValue={selectedTime === null
                ? change.text ? '24h change ' + change.text : 'Latest'
                : new Date(selectedTime).toLocaleString() + ' · ' + (price == null ? 'Gap' : tokenPrice(item.mint, price, true))}
              {...scrubber}
            />
          ) : data ? (
            <Pressable
              onPress={market.retry}
              accessibilityRole="button"
              accessibilityLabel={'Retry chart for ' + label}
              style={{ minHeight: 44, justifyContent: 'center' }}
            >
              <Text style={s.link}>Retry chart</Text>
            </Pressable>
          ) : (
            <Text accessibilityLabel={'Loading chart for ' + label} style={s.note}>…</Text>
          ))}
        </View>
      )}
      <Pressable
        key={allocation?.pressKey(item.assetKey)}
        accessibilityRole="button"
        {...(pin || { onPress: showDetails })}
        style={{ alignItems: 'flex-end', justifyContent: 'center', minHeight: 44, width: '28%' }}
      >
        {fontScale > 1.1 || value.length * 10 > valueWidth ? (
          <Text style={[s.title, { textAlign: 'right' }]} accessibilityLabel={valueLabel}>{value}</Text>
        ) : (
          <RollingNumber centerGlyphs value={value} masked={hidden} textStyle={s.title} accessibilityLabel={valueLabel} />
        )}
        {segment && <Text style={[s.note, { color: segment.color }]}>● {segment.share}</Text>}
        {!hidden && market && (
          <View style={{ minHeight: Math.ceil(18 * fontScale * lines), width: '100%' }}>
            {(selectedTime === null || usable) && reading && (
              <Text
                numberOfLines={lines}
                adjustsFontSizeToFit
                style={[s.note, { color: selectedTime === null ? change.color : c.gold, textAlign: 'right', includeFontPadding: false }]}
              >
                {reading}
              </Text>
            )}
          </View>
        )}
      </Pressable>
    </View>
  );
}

function PageControl({ id, label, expanded, allocation, onPress }: {
  id: 'small' | 'more';
  label: string;
  expanded?: boolean;
  allocation?: AssetAllocation;
  onPress: () => void;
}) {
  const segment = allocation?.segments.get(id);
  const pin = valueTarget(allocation, id);
  // Keep the same accessible button when revealing the rows retires the group pin.
  return (
    <View style={[s.row, segment && allocation?.focus === id && { backgroundColor: segment.color + '22', borderRadius: 12 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onPress}
        style={({ pressed }) => [s.action, { flex: 1, minHeight: 44 }, pressed && { opacity: 0.6 }]}
      >
        <Text style={s.link}>{label}</Text>
      </Pressable>
      {pin && segment && (
        <Pressable
          key={allocation?.pressKey(id)}
          accessibilityRole="button"
          {...pin}
          style={{ minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'flex-end' }}
        >
          <Text style={[s.note, { color: segment.color }]}>● {segment.share}</Text>
        </Pressable>
      )}
    </View>
  );
}

export function HeldTokens({
  items,
  creditProvided = false,
  open, allocation, rememberTarget,
  hidden,
  summary,
}: Common & { creditProvided?: boolean; items: Holding[]; summary: WalletSummary | null }) {
  const [local, setLocal] = useState(initialPage);
  const { dust, count } = allocation?.page ?? local;
  const setPage = allocation?.setPage ?? setLocal;
  const [chartCount, setChartCount] = useState(0);
  const { fontScale, width } = useWindowDimensions();
  const [listWidth, setListWidth] = useState(width);
  // Animated digits do not wrap. Render long values as normal, wrapping text.
  const valueWidth = Math.max(1, listWidth * 0.28 / fontScale);
  const guideWidth = 'Market prices · Dec 26, 12:00 PM'.length * 8;
  const guideLines = Math.ceil(guideWidth * fontScale / Math.max(1, listWidth));
  const guideHeight = Math.max(32, Math.ceil(guideLines * fontScale * 18) + 2);
  const [window] = useState(() => historyWindow('1D', Date.now()));
  const times = useMemo(
    () => Array.from({ length: window.count }, (_, i) => window.start + window.step * (i + 1)),
    [window],
  );
  const scrubber = useTimeScrubber({
    times,
    bounds: { start: times[0]!, end: window.end },
    width: 76,
    resetKey: JSON.stringify([summary?.solana, summary?.evm?.toLowerCase(), !!allocation, hidden]),
  });
  const { selectedTime } = scrubber;
  const { visible, more } = allocation?.tokens ?? tokenPage(items, local);
  const hasSmall = items.some((item) => item.valueUsd != null && Number(item.valueUsd) < SPOT_DUST_USD);
  const tokens = summary?.apps.spot.summary?.tokens;
  const icons = useMemo(() => {
    const index = new Map<string, string | null>();
    for (const token of tokens ?? []) {
      index.set(token.mint, index.has(token.mint) ? null : token.iconUrl?.trim() || null);
    }
    return index;
  }, [tokens]);
  return (
    <View onLayout={(event) => setListWidth(event.nativeEvent.layout.width)}>
      {hasSmall && (
        <PageControl
          id="small"
          expanded={dust}
          label={(dust ? 'Hide' : 'Show') + (hidden ? ' small tokens' : ' tokens under $1')}
          allocation={hidden ? undefined : allocation}
          onPress={() => setPage({ count, dust: !dust })}
        />
      )}
      {!hidden && chartCount > 0 && (
        <View style={[s.row, { minHeight: guideHeight, gap: 0, justifyContent: 'space-between', borderBottomWidth: 1, borderColor: c.border }]}>
          {selectedTime === null ? (
            <>
              <Text style={[s.note, { includeFontPadding: false }]}>Drag across a chart</Text>
              <Text style={[s.note, { includeFontPadding: false }]}>24h change</Text>
            </>
          ) : (
            <Text numberOfLines={guideLines} adjustsFontSizeToFit style={[s.note, { color: c.gold, includeFontPadding: false }]}>
              Market prices · {new Date(selectedTime).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
            </Text>
          )}
        </View>
      )}
      {visible.map((item) => (
        <Token
          key={item.assetKey}
          item={item}
          icon={icons.get(item.mint) ?? null}
          end={window.end}
          {...{ open, allocation, rememberTarget, hidden, scrubber, valueWidth, fontScale, setChartCount }}
        />
      ))}
      {!items.length && <Text style={s.note}>No tokens reported</Text>}
      {more.length > 0 && (
        <PageControl id="more" label="More tokens" allocation={hidden ? undefined : allocation}
          onPress={() => setPage({ dust, count: count + 10 })} />
      )}
      {!creditProvided && items.some(item => !polymarketCash(item)) && !hidden && <MarketCredit style={s.note} sources="CoinGecko" />}
    </View>
  );
}

function WalletBalance({ item, hidden, data }: {
  item: Holding; hidden: boolean; data: TradingResult | null;
}) {
  const average = data?.averageBuyUsd;
  const pnl = data?.unrealizedUsd;
  return (
    <View style={{ backgroundColor: c.navy, borderRadius: 17, padding: 14, gap: 6 }}>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text style={s.note}>Your balance</Text>
        <Text selectable style={[s.body, { flexShrink: 1, textAlign: 'right' }]}>
          {hidden ? '••••' : units(item.quantityRaw, item.decimals) + ' ' + tokenName(item)}
        </Text>
      </View>
      <Text
        selectable
        style={[s.title, { fontSize: 27, fontWeight: '700' }]}
        accessibilityLabel={hidden ? 'Hidden value' : tokenName(item) + ' ' + mark(item)}
      >
        {hidden ? '••••' : mark(item)}
      </Text>
      {!hidden && average?.trim() && Number.isFinite(Number(average)) ? (
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          <Text style={s.note}>Average buy</Text>
          <Text style={[s.body, { flexShrink: 1 }]}>{formatSpotPrice(Number(average))}</Text>
        </View>
      ) : null}
      {!hidden && pnl?.trim() && Number.isFinite(Number(pnl)) ? (
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          <Text style={s.note}>Unrealized P&L</Text>
          <Text style={[s.body, { color: Number(pnl) < 0 ? c.error : c.positive, flexShrink: 1 }]}>
            {Number(pnl) > 0 ? '+' : ''}{usd(Number(pnl))}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function TokenDetail({ item, solana, hidden, inTray }: {
  item: Holding; solana: string; hidden: boolean; inTray?: boolean;
}) {
  const [tab, set] = useState<string>();
  const read = useWalletRead<TradingResult>(
    solana,
    hidden ? null : '/wallet/trading-result?' + new URLSearchParams({ solana, assetKey: item.assetKey }),
  );
  const data = read.data?.assetKey === item.assetKey ? read.data : null;
  return (
    <View style={s.panel}>
      {inTray ? (
        <>
          <WalletBalance item={item} hidden={hidden} data={data} />
          {item.kind === 'spl' && <Text selectable style={s.note}>{item.mint}</Text>}
        </>
      ) : (
        <>
          <Text selectable style={s.note}>
            {item.kind === 'native' ? 'Native SOL' : item.mint}
          </Text>
          <View style={s.row}>
            <Text style={s.title}>
              {hidden ? '••••' : quantity(item.quantityRaw, item.decimals) + ' ' + tokenName(item) + ' · '}
            </Text>
            <RollingNumber centerGlyphs
              value={hidden?'••••':mark(item)}
              masked={hidden}
              textStyle={s.title}
              accessibilityLabel={hidden ? 'Hidden value' : `${tokenName(item)} ${mark(item)}`}
            />
          </View>
        </>
      )}
      {!hidden && (
        <>
          {!inTray && <TokenChart address={item.mint} native={item.kind === 'native'} symbol={tokenName(item)} />}
          <State read={read} />
          {data && (
            <>
              {!inTray && data.averageBuyUsd !== null && (
                <Text style={s.body}>Average buy {formatSpotPrice(Number(data.averageBuyUsd))}</Text>
              )}
              {!inTray && data.unrealizedUsd !== null && (
                <Text style={s.body}>Unrealized P&L {usd(Number(data.unrealizedUsd))}</Text>
              )}
              <Coverage {...data} />
            </>
          )}
          <View style={s.row}>
            <Action
              label="History"
              active={tab === 'history'}
              onPress={() => set(tab === 'history' ? undefined : 'history')}
            />
            {item.assetRef && (
              <Action
                label="Updates"
                active={tab === 'updates'}
                onPress={() => set(tab === 'updates' ? undefined : 'updates')}
              />
            )}
          </View>
          {tab === 'history' && <WalletHistory solana={solana} assetKey={item.assetKey} />}
          {tab === 'updates' && item.assetRef && <HoldingUpdates solana={solana} assetRef={item.assetRef} />}
        </>
      )}
    </View>
  );
}
