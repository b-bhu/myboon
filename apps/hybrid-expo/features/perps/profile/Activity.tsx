import { historyItems } from './historyItems';
import { useMemo, useState } from 'react';
import type { useCancelLimit } from './useCancelLimit';
import { Text, View } from 'react-native';
import { TokenIcon } from '@/components/TokenIcon';
import { decimal } from '../trade/draft';
import type { Markets, Order } from './model';
import { HistoryEntry, historySymbol } from './HistoryEntry';
import type { useHistory } from './reads';
import { wrapSymbol, Action, Note, s, usd, usePalette, utc } from './ui';

export function Icon({ symbol, markets }: { symbol: string; markets: Markets }) {
  return (
    <TokenIcon
      size={31}
      identity={{ iconUrl: markets.get(symbol)?.icon ?? (symbol === 'USDC' ? '/tokens/icon/usdc' : null) }}
      letter={symbol[0]}
    />
  );
}
export function Orders({
  orders,
  markets,
  cancellation,
  blocked,
}: {
  orders: Order[];
  markets: Markets;
  cancellation: ReturnType<typeof useCancelLimit>;
  blocked: boolean;
}) {
  const c = usePalette();
  const [selected, select] = useState<Order>();
  const groups = new Map<string, Order[]>();
  for (const order of orders) {
    const key = order.symbol + ':' + order.child;
    const group = groups.get(key) ?? [];
    group.push(order);
    groups.set(key, group);
  }
  return (
    <>
      {!!cancellation.recoveryMessage && <Note>{cancellation.recoveryMessage}</Note>}
      {!!cancellation.message && <Note>{cancellation.message}</Note>}
      {!orders.length && <Note>No open orders</Note>}
      {[...groups].map(([key, group]) => {
        const { symbol, child } = group[0];
        return (
          <View key={key} style={[s.item, { borderColor: c.border }]}>
            <View style={s.row}>
              <Icon symbol={symbol} markets={markets} />
              <Text style={[s.bold, { color: c.text }]}>{wrapSymbol(symbol + '-PERP')}</Text>
              <Note>{child ? 'Isolated ' + child : 'Cross'}</Note>
            </View>
            {group.map((o) => {
              const side = o.side === 'bid' ? 'Buy' : o.side === 'ask' ? 'Sell' : 'Side unknown';
              const canCancel =
                !o.exit &&
                o.state === 'active' &&
                o.price &&
                o.remaining &&
                o.remaining > 0n &&
                o.priceTicks &&
                o.sizeRemainingLots &&
                side !== 'Side unknown';
              const confirming = selected === o && !blocked && cancellation.available;
              return (
                <View key={o.key} style={{ paddingLeft: 39, gap: 4 }}>
                  <View style={s.line}>
                    <Text style={[s.label, { color: c.muted }]}>
                      {side} {o.kind.toLowerCase()}
                    </Text>
                    <Text style={[s.bold, { color: c.text }]}>
                      {usd(o.price === null ? null : decimal(o.price), false, true)}
                    </Text>
                  </View>
                  <View style={s.line}>
                    {o.remaining !== null && (
                      <Note>
                        {decimal(o.remaining)} {wrapSymbol(symbol)} left
                      </Note>
                    )}
                    {o.state === 'unknown' && <Note>Status uncertain</Note>}
                    {!!canCancel && !confirming && (
                      <Action
                        label={cancellation.running === o.key ? 'Cancelling…' : 'Cancel order'}
                        disabled={blocked || !cancellation.available}
                        onPress={() => select(o)}
                      />
                    )}
                  </View>
                  {confirming && (
                    <>
                      <Note>Cancel the unfilled amount? Any fills will remain.</Note>
                      <View style={s.line}>
                        <Action label="Keep order" onPress={() => select(undefined)} />
                        <Action
                          label="Confirm cancel"
                          onPress={() => {
                            select(undefined);
                            void cancellation.cancel(o);
                          }}
                        />
                      </View>
                    </>
                  )}
                </View>
              );
            })}
          </View>
        );
      })}
    </>
  );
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
  const items = useMemo(() => historyItems(rows, !!done), [rows, done]);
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
      {loading && !!rows.length && <Note>Refreshing activity…</Note>}
      {items.map((item, index) => {
        const row = item.row;
        return (
          <View
            // A prepended page can change position without resizing this row.
            key={index + ':' + row.id}
            onLayout={(e) => record(row.id, e.nativeEvent.layout.y)}
          >
            <HistoryEntry
              item={item}
              day={
                index === 0 ||
                utc(items[index - 1].row.timestamp).slice(0, 10) !== utc(row.timestamp).slice(0, 10)
              }
            >
              <Icon symbol={historySymbol(row)} markets={markets} />
            </HistoryEntry>
          </View>
        );
      })}
      {reasons.includes('unpriced_cash_flow') && <Note>Some transfers have no historical USD value.</Note>}
      {reasons.includes('missing_asset_scale') && <Note>Some transfer amounts are unavailable.</Note>}
      {reasons.some(
        (r) => !r.startsWith('Flight ') && !['missing_asset_scale', 'unpriced_cash_flow'].includes(r),
      ) && <Note>Some activity may be missing.</Note>}
      {loading ? (
        <Note>Loading history…</Note>
      ) : done ? (
        !rows.length && <Note>{reasons.length ? 'No verified activity' : 'No activity'}</Note>
      ) : (
        <Action
          label={failure === 'loop' ? 'Restart history' : failure ? 'Retry history' : 'Load more'}
          onPress={next}
        />
      )}
    </>
  );
}
