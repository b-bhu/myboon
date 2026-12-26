import { useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { HistoryItem } from './historyItems';
import type { EventRow } from './contract';
import { Note, s, tone, usd, usePalette, utc } from './ui';

const verbs: Record<string, string> = {
  open: 'Opened',
  increase: 'Increased',
  reduce: 'Reduced',
  close: 'Closed',
};

export function historySymbol(row: EventRow) {
  if ('asset' in row) return row.asset;
  if ('symbols' in row) return row.symbols.join('/');
  return row.symbol;
}

function description(row: EventRow) {
  switch (row.type) {
    case 'fill':
      return row.action === 'flip'
        ? 'Flipped ' + row.from + ' to ' + row.to
        : (verbs[row.action] ?? row.action) + ' ' + (row.to ?? row.from ?? '');
    case 'trading_fee':
      return Number(row.impactUsd) > 0 ? 'Trading rebate' : 'Trading fee';
    case 'funding':
      return row.symbol + ' funding';
    case 'flight_fee':
      return row.scope === 'shared' ? 'Shared Flight fee' : 'Flight fee';
    case 'deposit':
      return 'Deposit';
    case 'withdrawal':
      return 'Withdrawal';
  }
}

// Avoid displaying binary floating-point tails in historical fills.
function display(value: string) {
  return Number(value).toLocaleString('en-US', { maximumSignificantDigits: 12 });
}

function headline({ row, afterFees }: HistoryItem) {
  const mode = row.subaccountIndex ? 'Isolated' : 'Cross';
  if ('asset' in row) {
    const sign = row.type === 'deposit' ? '+' : '−';
    return [
      row.type === 'deposit' ? 'From wallet' : 'To wallet',
      row.amount === null ? 'Amount unavailable' : sign + row.amount.replace(/^[-+]/, ''),
      row.asset,
    ];
  }
  if (row.type === 'fill') {
    const qty = display(row.quantity) + ' ' + row.symbol;
    if (afterFees !== undefined) return [qty, usd(afterFees, true), 'After trading fees'];
    if (row.action === 'open' || row.action === 'increase')
      return [qty, '$' + display(row.priceUsd), row.action === 'open' ? 'Entry price' : 'Fill price'];
    return [qty, usd(row.impactUsd, true), 'Gross P&L'];
  }
  return [
    mode,
    usd(row.impactUsd, true),
    row.impactUsd === null ? 'Unavailable' : Number(row.impactUsd) < 0 ? 'Paid' : 'Received',
  ];
}

function details({ row, opening, openingFee, fee }: HistoryItem) {
  const items: [string, string][] = [['Margin mode', row.subaccountIndex ? 'Isolated' : 'Cross']];
  if (row.type === 'fill') {
    for (const f of opening ? [opening, row] : [row]) {
      items.push([
        (f.side === 'buy' ? 'Bought' : 'Sold') +
          ' at ' +
          utc(f.timestamp).slice(
            opening && utc(opening.timestamp).slice(0, 10) !== utc(row.timestamp).slice(0, 10) ? 0 : 11,
            16,
          ),
        '$' + display(f.priceUsd),
      ]);
    }
    if (!opening) items.push(['Trade value', '$' + display(row.grossUsd)]);
    if (row.action !== 'open' && row.action !== 'increase')
      items.push(['Gross P&L', usd(row.impactUsd, true)]);
    if (openingFee) items.push(['Opening fee', usd(openingFee, true)]);
    if (fee) items.push([opening ? 'Closing fee' : 'Trading fee', usd(fee, true)]);
  }
  if ('liquidity' in row && !opening) items.push(['Liquidity', row.liquidity]);
  if ('asset' in row) {
    items.push(['Historical value', row.impactUsd == null ? 'Unavailable' : usd(row.impactUsd, true)]);
    if (Number(row.excessNative)) items.push(['Excess', row.excessNative + ' native units']);
  }
  return items;
}
export function HistoryEntry({
  item,
  children,
  day,
}: {
  item: HistoryItem;
  children: ReactNode;
  day: boolean;
}) {
  const c = usePalette();
  const [open, setOpen] = useState(false);
  const { row, afterFees } = item;
  const [detail, value, caption] = headline(item);
  const date = new Date(row.timestamp);
  const title = description(row);
  const label =
    row.type === 'flight_fee' || row.type === 'trading_fee' || (row.type === 'fill' && row.action === 'flip')
      ? historySymbol(row) + ' ' + title
      : title;
  const neutral = row.type === 'fill' && ['open', 'increase'].includes(row.action);
  return (
    <>
      {day && (
        <View style={[s.line, { paddingTop: 16, paddingBottom: 4 }]}>
          <Note>
            {date.getUTCDate()} {date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })}{' '}
            {date.getUTCFullYear()}
          </Note>
          <Note>UTC</Note>
        </View>
      )}
      <View style={[s.item, { borderColor: c.border, paddingVertical: 10 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityHint={open ? 'Hide details' : 'Show details'}
          onPress={() => setOpen(!open)}
          style={[s.row, { minHeight: 44 }]}
        >
          {children}
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={[s.bold, { color: c.text, fontSize: 14 }]}>{label}</Text>
            <View style={[s.row, { flexWrap: 'wrap', rowGap: 1 }]}>
              <Note>{utc(row.timestamp).slice(11, 16)}</Note>
              <Note>{detail}</Note>
            </View>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 3, maxWidth: '42%' }}>
            <Text
              style={[
                s.bold,
                { fontSize: 14, color: neutral ? c.text : tone(c, afterFees ?? row.impactUsd) },
              ]}
            >
              {value}
            </Text>
            <Note>{caption}</Note>
          </View>
          <Text style={{ color: c.muted, fontSize: 14 }}>{open ? '⌃' : '⌄'}</Text>
        </Pressable>
        {open && (
          <View style={{ backgroundColor: c.inset, borderRadius: 12, padding: 12, gap: 10 }}>
            {details(item).map(([key, v]) => (
              <View key={key} style={s.line}>
                <Note>{key}</Note>
                <Text style={[s.label, { color: c.text }]}>{v}</Text>
              </View>
            ))}
            {afterFees !== undefined && <Note>Excludes funding and any Flight fees.</Note>}
          </View>
        )}
      </View>
    </>
  );
}
