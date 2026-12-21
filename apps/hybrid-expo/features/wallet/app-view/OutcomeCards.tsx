import { useState } from 'react';
import { View, Text } from 'react-native';
import RangeIndicator from '@/components/ui/RangeIndicator';
import { positionKey } from '@/features/portfolio/polymarket/polymarket.format';
import type { PolymarketPositionsTabProps } from '@/features/portfolio/polymarket/PolymarketPositionsTab';
import { getPositionSellQuote } from '@/features/polymarket/positionSellQuoteMap';
import { swapTheme as c } from '@/features/swap/swap.theme';
import { Card, Link, h, usd, Tray } from './HoldingCards';
import { probability } from './holding-bars';

type Props = Omit<PolymarketPositionsTabProps, 'onOpenMarket'> & {
  cash: number | null;
  move: () => void;
  retry: () => void;
  warning: string | null;
  ready: number | null;
};
export function OutcomeCards({
  positions,
  redeemablePositions,
  cash,
  ready,
  sellQuotes,
  onCollect,
  onCashOut,
  redeemingId,
  redeemError,
  actionsDisabled,
  polyClient,
  move,
  warning,
  retry,
}: Props) {
  const [selected, select] = useState<string | null>(null);
  const current = positions.find((p) => positionKey(p) === selected);
  const quote = getPositionSellQuote(sellQuotes, current);
  const locked = actionsDisabled || !polyClient || !!warning;
  return (
    <>
      <View style={h.row}>
        <Text style={h.label}>{usd(cash)} pUSD</Text>
        <Link press={move} disabled={locked || !cash}>
          Move
        </Link>
      </View>
      {warning && <Link press={retry}>{warning + ' · Retry'}</Link>}
      <Text style={h.note}>Ready to collect · {usd(ready)}</Text>
      {redeemablePositions
        .filter((p) => p.currentValue > 0)
        .map((p) => (
          <View key={positionKey(p)}>
            <Text style={h.label}>
              {p.title} · {p.outcome}
            </Text>
            {redeemError?.id === positionKey(p) && <Text style={h.note}>{redeemError.message}</Text>}
            <Link disabled={locked || !!redeemingId} press={() => void onCollect(p)}>
              {redeemingId === positionKey(p) ? 'Collecting…' : 'Collect ' + usd(p.currentValue)}
            </Link>
          </View>
        ))}
      <Text style={h.note}>{positions.length} open positions</Text>
      <View style={h.grid}>
        {positions.map((p) => {
          const fill = probability(p.curPrice),
            tick = probability(p.avgPrice);
          const tone = p.outcome.toLowerCase() === 'no' ? c.error : c.positive;
          return (
            <Card key={positionKey(p)} press={() => select(positionKey(p))}>
              <Text style={h.label} numberOfLines={2}>
                {p.title}
              </Text>
              <Text style={h.label}>{usd(p.currentValue)}</Text>
              <Text style={[h.note, { color: tone }]}>
                {p.outcome} {fill === null ? '—' : Math.round(fill) + '¢'} · Entry{' '}
                {tick === null ? '—' : Math.round(tick) + '¢'}
              </Text>
              <Text style={h.note}>Return {usd(p.cashPnl)}</Text>
              <RangeIndicator
                min={0}
                max={100}
                mark={fill}
                entryMark={tick}
                fill={fill === null ? undefined : { from: 0, to: fill, color: tone }}
                startLabel="0¢"
                endLabel="100¢"
                startColor={tone}
                endColor={tone}
                description={`${p.outcome} held-side probability`}
                markLabel={fill === null ? 'Current price unavailable' : `${Math.round(fill)}¢ current price`}
              />
            </Card>
          );
        })}
      </View>
      {current && (
        <Tray title={current.title} close={() => select(null)}>
          <Text style={h.label}>
            {current.size} {current.outcome} shares · Mark {usd(current.currentValue)}
          </Text>
          <Text style={h.note}>If this outcome settles at $1 per share · {usd(current.size)}</Text>
          <Text style={h.label}>Estimated cash out · {usd(quote?.estimatedProceeds)}</Text>
          <Link
            disabled={locked || !quote?.executable || !quote.bestBid || quote.loading || !!quote.error}
            press={() => {
              select(null);
              onCashOut(current);
            }}
          >
            Cash out
          </Link>
        </Tray>
      )}
    </>
  );
}
