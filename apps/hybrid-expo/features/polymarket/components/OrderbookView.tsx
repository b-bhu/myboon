import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import { capacityText, cents, depthMessages, estimateDepth, selectedBook,
  type DepthEstimate, type DepthIdentity, type DepthSelection } from '../catalog/selectedDepth';
import { depthLevels } from '../orderbookQuote';
import type { Orderbook } from '../polymarket.types';

type Props = {
  book: Orderbook | null;
  loading: boolean;
  selected?: DepthIdentity;
  stale?: boolean;
  failed?: boolean;
  retry?: () => void;
};

function Action({ label, press, active }: { label: string; press: () => void; active?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={active == null ? undefined : { selected: active }}
    onPress={press} style={s.action}>
    <Text style={active === false ? s.note : s.link}>{label}</Text>
  </Pressable>;
}

export function ExecutionPreview({ estimate, buying, compact }: {
  estimate: DepthEstimate; buying: boolean; compact?: boolean;
}) {
  const [show, setShow] = useState(false);
  const { used, average, worst, capacity, unmet, message, orderShares, market } = estimate;
  return <View style={s.group}>
    <Text style={s.note}>Estimated before fees. No fill guaranteed.</Text>
    {message && <Text accessibilityLiveRegion="polite" style={s.link}>{message}</Text>}
    {!market && orderShares != null && <Text style={s.text}>Limit size   {orderShares} shares</Text>}
    {market && <>
      <Text style={s.text}>Capacity   {capacityText(capacity, buying)}</Text>
      {!!unmet && <Text style={s.text}>Unmet   {capacityText(unmet, buying)}</Text>}
      {average != null && worst != null && <Text style={s.text}>
        {unmet ? 'Partial average' : 'Average'}   {cents(average)}     Worst   {cents(worst)}
      </Text>}
      {!!used.length && <Action label={show ? 'Hide levels used' : 'Levels used (' + used.length + ')'}
        press={() => setShow(!show)} />}
      {show && used.map(level => <View key={level.price} style={s.row}>
        <Text style={s.text}>{cents(level.price)}</Text>
        <Text style={s.note}>{level.used} of {level.size} shares</Text>
      </View>)}
      {!compact && orderShares != null && <Text style={s.note}>Protected size   {orderShares} shares</Text>}
    </>}
  </View>;
}

function Calculator({ selection }: { selection: DepthSelection }) {
  const [buying, setBuying] = useState(true);
  const [value, setValue] = useState('');
  const amount = Number(value);
  const estimate = value && estimateDepth(selection, buying ? 'BUY' : 'SELL', amount);
  const label = buying ? 'Spend in pUSD' : 'Shares to sell';
  return <View style={s.group}>
    <Text style={s.text} accessibilityRole="header">Execution preview</Text>
    <View style={s.row}>
      <Action label="Buy estimate" active={buying} press={() => { setBuying(true); setValue(''); }} />
      <Action label="Sell estimate" active={!buying} press={() => { setBuying(false); setValue(''); }} />
    </View>
    <TextInput value={value} style={s.input} keyboardType="decimal-pad" accessibilityLabel={label}
      placeholder={label} placeholderTextColor={semantic.text.dim} onChangeText={v => {
        const next = v.replace(',', '.');
        if (/^\d{0,9}(?:\.\d{0,2})?$/.test(next)) setValue(next);
      }} />
    {estimate ? <ExecutionPreview estimate={estimate} buying={buying} /> : null}
  </View>;
}

function Ladder({ levels, ask }: { levels: ReturnType<typeof depthLevels>['asks']; ask: boolean }) {
  const [all, setAll] = useState(false);
  const side = ask ? 'Asks' : 'Bids';
  const max = levels.at(-1)?.cumulative || 1;
  return <View>
    <View style={s.row}>
      <Text style={s.text}>{side}</Text>
      <Text style={s.note}>Shares</Text>
      <Text style={s.note}>Cumulative</Text>
    </View>
    {!levels.length && <Text style={s.note}>No {side.toLowerCase()} available.</Text>}
    {(all ? levels : levels.slice(0, 6)).map(l => (
      <View key={l.price} style={s.row} accessible accessibilityLabel={side + ' ' + cents(l.price) +
        ', ' + l.size + ' shares, ' + l.cumulative + ' cumulative shares'}>
        <View style={[s.depth, { width: `${100 * l.cumulative / max}%`,
          backgroundColor: ask ? semantic.sentiment.negative : semantic.sentiment.positive }]} />
        <Text style={[s.text, { color: ask ? semantic.sentiment.negative : semantic.sentiment.positive }]}>{cents(l.price)}</Text>
        <Text style={s.text}>{l.size}</Text>
        <Text style={s.text}>{l.cumulative}</Text>
      </View>
    ))}
    {levels.length > 6 && <Action label={(all ? 'Fewer ' : 'All ') + side.toLowerCase()} press={() => setAll(!all)} />}
  </View>;
}

export function OrderbookView({ book, loading, selected, stale, failed, retry }: Props) {
  const selection = selected && { ...selected, book };
  const depth = selection ? selectedBook(selection) : depthLevels(book);
  const issue = failed ? 'Couldn’t refresh this market.' : stale ? depthMessages.stale :
    depth.issue ? depthMessages[depth.issue] : null;
  const empty = !depth.asks.length && !depth.bids.length;
  const visible = !loading && book && depth.issue !== 'mismatch';
  return <View style={s.group}>
    {loading ? <ActivityIndicator accessibilityLabel="Loading order book" color={semantic.text.dim} />
      : issue ? <Text accessibilityLiveRegion="polite" style={s.link}>{issue}</Text>
      : empty ? <Text style={s.note}>No resting orders.</Text> : null}
    {visible && <>
      {!issue && <View style={s.row}>
        <Text style={s.text}>Bid   {depth.bestBid == null ? '—' : cents(depth.bestBid)}</Text>
        <Text style={s.text}>Ask   {depth.bestAsk == null ? '—' : cents(depth.bestAsk)}</Text>
        {depth.spread != null && <Text style={s.note}>Spread   {cents(depth.spread)}</Text>}
      </View>}
      {!!selected && <Text style={s.note}>{book.minOrderSize != null ? 'Minimum   ' + book.minOrderSize + ' shares'
        : 'Minimum unavailable'}    {book.tickSize ? 'Tick   ' + cents(book.tickSize) : 'Tick unavailable'}</Text>}
      {!issue && book.lastPrice != null && <Text style={s.note}>Last trade   {cents(book.lastPrice)}</Text>}
      {!empty && <>
        <Ladder key={'asks:' + book.assetId} levels={depth.asks} ask />
        <Ladder key={'bids:' + book.assetId} levels={depth.bids} ask={false} />
      </>}
      {!issue && selection && <Calculator key={selection.conditionId + ':' + selection.assetId} selection={selection} />}
    </>}
    {retry && !loading && <Action label="Refresh order book" press={retry} />}
  </View>;
}

const s = StyleSheet.create({
  group: { gap: tokens.spacing.sm, paddingVertical: tokens.spacing.xs },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6, paddingVertical: 5 },
  text: { fontSize: tokens.fontSize.md, color: semantic.text.primary, fontVariant: ['tabular-nums'] },
  note: { fontSize: tokens.fontSize.sm, color: semantic.text.dim },
  link: { fontSize: tokens.fontSize.md, fontWeight: '600', color: semantic.text.accentDim },
  action: { justifyContent: 'center', minHeight: 44 },
  depth: { position: 'absolute', top: 0, bottom: 0, opacity: .13, right: 0 },
  input: { backgroundColor: semantic.background.lift, minHeight: 46, borderRadius: tokens.radius.md,
    paddingHorizontal: tokens.spacing.sm, color: semantic.text.primary, fontSize: tokens.fontSize.md },
});
