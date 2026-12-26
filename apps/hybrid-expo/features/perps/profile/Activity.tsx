import { Text, View } from 'react-native';
import { TokenIcon } from '@/components/TokenIcon';
import { decimal } from '../trade/draft';
import type { Markets, Order } from './model';
import type { EventRow } from './contract';
import type { useHistory } from './reads';
import { wrapSymbol, Action, Note, s, tone, usd, usePalette, utc } from './ui';

export function Icon({ symbol, markets }: { symbol: string; markets: Markets }) {
  return <TokenIcon size={31} identity={{ iconUrl: markets.get(symbol)?.icon ?? null }} letter={symbol[0]} />;
}
export function Orders({ orders, markets }: { orders: Order[]; markets: Markets }) {
  const c = usePalette();
  if (!orders.length) return <Note>No open orders</Note>;
  return (
    <>
      <Note>Reported triggers do not guarantee coverage or execution.</Note>
      {orders.map((o) => (
        <View key={o.key} style={[s.item, s.row, { borderColor: c.border }]}>
          <Icon symbol={o.symbol} markets={markets} />
          <View style={{ flex: 1, gap: 5 }}>
            <View style={s.line}>
              <Text style={[s.bold, { color: c.text }]}>{wrapSymbol(o.symbol + '-PERP')}</Text>
              <Text style={[s.bold, { color: c.text }]}>
                {o.exit ? 'Trigger ' : 'Limit '}
                {usd(o.price === null ? null : decimal(o.price), false, true)}
              </Text>
            </View>
            <View style={s.line}>
              <Note>
                {o.side === 'bid' ? 'Buy' : o.side === 'ask' ? 'Sell' : 'Side unknown'} · {o.kind}
              </Note>
              <Note>Remaining {o.remaining === null ? '—' : decimal(o.remaining)}</Note>
            </View>
            <Note>
              {o.child ? 'Isolated ' + o.child : 'Cross'} · #{o.id}
              {o.parent ? ' · Parent #' + o.parent : ''}
              {o.state === 'unknown' ? ' · Status uncertain' : ''}
            </Note>
          </View>
        </View>
      ))}
    </>
  );
}
function describe(row: EventRow) {
  switch (row.type) {
    case 'fill':
      return [
        row.symbol,
        row.action === 'flip' ? 'Flip ' + row.from + ' → ' + row.to : row.action + ' ' + (row.to ?? row.from),
        row.side +
          ' · ' +
          row.liquidity +
          ' · ' +
          row.quantity +
          ' at $' +
          row.priceUsd +
          ' · Gross $' +
          row.grossUsd,
      ];
    case 'trading_fee':
      return [row.symbol, Number(row.impactUsd) > 0 ? 'Trading rebate' : 'Trading fee', row.liquidity];
    case 'funding':
      return [row.symbol, 'Funding'];
    case 'flight_fee':
      return [row.symbols.join('/'), row.scope === 'shared' ? 'Shared Flight fee' : 'Flight fee'];
    default:
      return [
        row.asset,
        row.type,
        (row.amount === null
          ? 'Amount unavailable'
          : (Number(row.amount) > 0 ? '+' : '') + row.amount + ' ' + row.asset) +
          (Number(row.excessNative) ? ' · Excess ' + row.excessNative + ' native units' : ''),
      ];
  }
}
export function History({
  history,
  compact = false,
  markets,
  record,
}: {
  record: (id: string, y: number) => void;
  compact?: boolean;
  history: ReturnType<typeof useHistory>;
  markets: Markets;
}) {
  const c = usePalette();
  const { rows, reasons, loading, failure, done, next } = history;
  if (compact)
    return (
      <>
        {!rows.length && <Note>No activity yet</Note>}
        {rows.map((row) => {
          if (row.type !== 'deposit' && row.type !== 'withdrawal') return null;
          const incoming = row.type === 'deposit';
          const sign = incoming ? '+' : '−';
          return (
            <View key={row.id} style={[s.row, s.item, { borderColor: c.border, flexWrap: 'wrap' }]}>
              <View
                style={{
                  backgroundColor: c.inset,
                  width: 38,
                  height: 38,
                  borderRadius: 19,
                  justifyContent: 'center',
                  alignItems: 'center',
                }}
              >
                <Text style={{ color: incoming ? c.gain : c.gold, fontSize: 22 }}>
                  {incoming ? '↓' : '↑'}
                </Text>
              </View>
              <View style={{ flexGrow: 1, gap: 4 }}>
                <Text style={[s.bold, { color: c.text }]}>
                  {row.asset} {incoming ? 'deposit' : 'withdrawal'}
                </Text>
                <Note>{utc(row.timestamp)}</Note>
              </View>
              <View style={{ alignItems: 'flex-end', marginLeft: 'auto', gap: 4, maxWidth: '100%' }}>
                <Text style={[s.bold, { color: incoming ? c.gain : c.text }]}>
                  {row.amount == null
                    ? usd(row.impactUsd, true)
                    : sign + row.amount.replace(/^[-+]/, '') + ' ' + row.asset}
                </Text>
                <Note>Completed</Note>
              </View>
            </View>
          );
        })}
      </>
    );
  return (
    <>
      <Note>Portfolio 0 · All markets{loading && rows.length ? ' · Refreshing previous activity' : ''}</Note>
      {rows.map((row, index) => {
        const [symbol, action, detail] = describe(row);
        return (
          <View
            // A prepended page can change position without resizing this row.
            key={index + ':' + row.id}
            onLayout={(e) => record(row.id, e.nativeEvent.layout.y)}
            style={[s.row, s.item, { borderColor: c.border }]}
          >
            <Icon symbol={symbol} markets={markets} />
            <View style={{ flex: 1, gap: 4 }}>
              <View style={s.line}>
                <Text style={[s.bold, { color: c.text }]}>
                  {wrapSymbol(symbol)} · {action}
                </Text>
                <Text style={[s.bold, { color: tone(c, row.impactUsd) }]}>
                  {row.type === 'fill' ? 'Realized ' : ''}
                  {row.impactUsd === null ? 'Historical value unavailable' : usd(row.impactUsd, true)}
                </Text>
              </View>
              {!!detail && <Note>{detail}</Note>}
              <Note>
                {utc(row.timestamp)} · {row.subaccountIndex ? 'Isolated ' + row.subaccountIndex : 'Cross'}
              </Note>
            </View>
          </View>
        );
      })}
      {!!reasons.length && <Note>Partial history · {reasons.join(' · ').replaceAll('_', ' ')}</Note>}
      {loading ? (
        <Note>Loading history…</Note>
      ) : done ? (
        <Note>
          {rows.length ? 'End of available history' : reasons.length ? 'No verified activity' : 'No activity'}
        </Note>
      ) : (
        <Action
          label={
            failure === 'loop'
              ? 'Pagination stopped · Restart history'
              : failure
                ? 'History unavailable · Retry'
                : 'Load more'
          }
          onPress={next}
        />
      )}
    </>
  );
}
