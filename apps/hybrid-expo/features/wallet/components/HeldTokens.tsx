import { useMemo, useRef, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import type { Holding, WalletSummary, TradingResult } from '@myboon/shared/wallet-summary';
import { swapTheme as c } from '@/features/swap/swap.theme';
import { MarketCredit } from '@/components/MarketCredit';
import { quantity } from '../wallet-history';
import { usd } from '../app-view/phoenix-top';
import { formatSpotPrice, SPOT_DUST_USD } from '../app-view/spot-token-list';
import { Action, State, Coverage, useWalletRead, s } from './WalletRead';
import { Trace, TokenChart, useMarket } from './WalletChart';
import { HoldingUpdates } from './HoldingUpdates';
import { WalletHistory } from './WalletHistory';
import { polymarketCash } from '../asset-sources';
import { SOL_ADDRESS, tokenInstrument } from '../token-history';
import { useTimeScrubber } from '@/components/ui/useTimeScrubber';
import RollingNumber from '@/components/ui/RollingNumber';

export function tokenName(h: Holding) {
  return h.kind === 'native'
    ? 'SOL'
    : h.mint === SOL_ADDRESS
      ? 'Wrapped SOL'
      : h.symbol || h.mint.slice(0, 6);
}
function mark(h: Holding) {
  return h.valueUsd == null ? 'Unpriced' : usd(Number(h.valueUsd));
}
export type AssetPage = {dust: boolean; count: number};
export type AssetAllocation = {
  focus:string | null;
  toggle:(id:string) => void;
  page:AssetPage;
  setPage:(page:AssetPage) => void;
};
type Common = {
  rememberTarget?: (node: React.RefObject<View | null>) => void;
  allocation?: AssetAllocation;
  hidden: boolean;
  open: (item: Holding) => void;
};
function Token(props: TokenProps) {
  if (polymarketCash(props.item) || !tokenInstrument(props.item.mint, props.item.kind === 'native')) return <TokenRow {...props} />;
  return <MarketToken {...props} />;
}
function MarketToken(props: TokenProps) {
  const market = useMarket(props.item.mint, props.item.kind === 'native', '1D', props.end);
  return <TokenRow {...props} market={market} />;
}
type TokenProps = Common & {
  item: Holding;
  icon?: string | null;
  selectedTime: number | null;
  scrubber: ReturnType<typeof useTimeScrubber>;
  end: number;
};
function TokenRow({
  item,
  open,allocation,rememberTarget,
  hidden,
  icon,
  selectedTime,
  scrubber,
  market,
}: TokenProps & {market?: ReturnType<typeof useMarket>}) {
  const trigger=useRef<View>(null);
  const data = market?.data;
  const point = selectedTime === null ? undefined : data?.find((entry) => entry.time === selectedTime);
  const price = point?.value;
  const symbol = tokenName(item);
  return (
    <View style={[s.entry, s.row,allocation?.focus===item.assetKey&&{backgroundColor:c.card}, { flexWrap: 'nowrap' }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={symbol + (polymarketCash(item) ? ' · Polymarket' : item.kind === 'spl' ? ' · ' + item.mint.slice(0, 4) + '…' + item.mint.slice(-4) : '') +
          (hidden ? '' : ' · ' + quantity(item.quantityRaw, item.decimals))}
        ref={trigger}
        onPress={() => {rememberTarget?.(trigger);open(item)}}
        style={[s.row, { flex: 1, flexWrap: 'nowrap' }]}
      >
        {icon ? (
          <Image source={{ uri: icon }} style={{ width: 28, height: 28, borderRadius: 14 }} />
        ) : (
          <View
            style={{
              backgroundColor: c.card,
              borderRadius: 14,
              width: 28,
              height: 28,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={s.link}>{symbol[0]}</Text>
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={s.title}>
            {symbol}
          </Text>
          <Text numberOfLines={1} style={s.note}>
            {hidden ? '••••' : quantity(item.quantityRaw, item.decimals)}
          </Text>
          {polymarketCash(item) ? <Text style={s.note}>Polymarket</Text> : item.kind === 'spl' && (
            <Text style={s.note}>
              {item.mint.slice(0, 4)}…{item.mint.slice(-4)}
            </Text>
          )}
        </View>
      </Pressable>
      {!hidden && market &&
        (data?.some((p) => p.value !== null) ? (
          <Trace
            label={symbol + ' price'}
            small
            data={data}
            selectedTime={selectedTime}
            begin={scrubber.begin}
            move={scrubber.move}
            cancel={scrubber.cancel}
            end={scrubber.end}
            previous={scrubber.previous}
            next={scrubber.next}
          />
        ) : data ? (
          <Pressable onPress={market.retry} accessibilityRole="button">
            <Text style={s.note}>Retry chart</Text>
          </Pressable>
        ) : (
          <Text style={s.note}>…</Text>
        ))}
      <Pressable
        accessibilityRole="button"
        onPress={() => allocation&&!hidden&&Number(item.valueUsd)>0?allocation.toggle(item.assetKey):(rememberTarget?.(trigger),open(item))}
        style={{ alignItems: 'flex-end', maxWidth: '36%' }}
      >
        <RollingNumber centerGlyphs
          value={hidden?'••••':mark(item)}
          masked={hidden}
          textStyle={s.title}
          accessibilityLabel={hidden ? 'Hidden value' : `${symbol} ${mark(item)}`}
        />
        {!hidden && market &&
          (selectedTime !== null ? (
            <Text style={s.note}>{price == null ? 'Gap' : formatSpotPrice(price)}</Text>
          ) : (
            item.move24hPct != null && (
              <Text style={[s.note, { color: Number(item.move24hPct) < 0 ? c.error : c.positive }]}>
                {Number(item.move24hPct).toFixed(2)}%
              </Text>
            )
          ))}
      </Pressable>
    </View>
  );
}

export function HeldTokens({
  items,
  creditProvided=false,
  open,allocation,rememberTarget,
  hidden,
  summary,
}: Common & { creditProvided?:boolean;items: Holding[]; summary: WalletSummary | null }) {
  const [local, setLocal] = useState({dust:false,count:6});
  const {dust, count} = allocation?.page ?? local;
  const setPage = allocation?.setPage ?? setLocal;
  const [end] = useState(() => Math.floor(Date.now() / 3600000) * 3600000);
  const timeline = useMemo(
    () =>
      Array.from({ length: 24 }, (_, i) => ({
        time: end - (23 - i) * 3600000,
        value: null,
      })),
    [end],
  );
  const scrubber = useTimeScrubber({
    times: timeline.map((point) => point.time),
    bounds: { start: timeline[0]!.time, end: timeline.at(-1)!.time },
    width: 76,
    resetKey: String(end),
  });
  const { selectedTime } = scrubber;
  const filtered = items
    .filter((h) => dust || h.valueUsd === null || Number(h.valueUsd) >= SPOT_DUST_USD)
    .sort((a, b) => Number(b.valueUsd) - Number(a.valueUsd));
  return (
    <View>
      {!hidden && selectedTime !== null && (
        <Text style={s.note}>Market prices · {new Date(selectedTime).toLocaleString()}</Text>
      )}
      {filtered.slice(0, count).map((item) => (
        <Token
          key={item.assetKey}
          item={item}
          icon={polymarketCash(item) ? null : summary?.apps.spot.summary?.tokens.find((t) => t.mint === item.mint)?.iconUrl}
          {...{ open,allocation,rememberTarget, hidden, selectedTime, scrubber, end }}
        />
      ))}
      {!items.length && <Text style={s.note}>No tokens reported</Text>}
      {filtered.length > count && <Action label="More tokens" onPress={() => setPage({dust,count:count + 10})} />}
      {(dust || filtered.length < items.length) && (
        <Action label={dust ? 'Hide dust' : 'Show tokens under $1'} onPress={() => setPage({count,dust: !dust})} />
      )}
      {!creditProvided && items.some(item => !polymarketCash(item)) && !hidden && <MarketCredit style={s.note} sources="CoinGecko" />}
    </View>
  );
}

export function TokenDetail({ item, solana, hidden }: { item: Holding; solana: string; hidden: boolean }) {
  const [tab, set] = useState<string>();
  const read = useWalletRead<TradingResult>(
    solana,
    hidden ? null : '/wallet/trading-result?' + new URLSearchParams({ solana, assetKey: item.assetKey }),
  );
  const data = read.data?.assetKey === item.assetKey ? read.data : null;
  return (
    <View style={s.panel}>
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
      {!hidden && (
        <>
          <TokenChart address={item.mint} native={item.kind === 'native'} symbol={tokenName(item)} />
          <State read={read} />
          {data && (
            <>
              {data.averageBuyUsd !== null && (
                <Text style={s.body}>Average buy {formatSpotPrice(Number(data.averageBuyUsd))}</Text>
              )}
              {data.unrealizedUsd !== null && (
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
