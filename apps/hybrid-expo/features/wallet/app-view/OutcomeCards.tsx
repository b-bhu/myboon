import { useLayoutEffect, useRef, useState, type Ref } from 'react';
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
  cashButtonRef?: Ref<View>;
  bindClaimButton?: (pick: PolymarketPositionsTabProps['redeemablePositions'][number], node: View | null) => void;
  move: () => void;
  retry: () => void;
  warning: string | null;
  ready: number | null;
  showingLabel?: string | null;
};
export function OutcomeCards({
  positions,
  redeemablePositions,
  cash,
  cashButtonRef,
  bindClaimButton,
  ready,
  showingLabel,
  sellQuotes,
  onCollect,
  reviewCollection,
  onCashOut,
  onOpenPosition,
  redeemingId,
  redeemError,
  actionsDisabled,
  polyClient,
  move,
  warning,
  retry,
}: Props) {
  const [selected, select] = useState<(typeof positions)[number] | null>(null);
  const current = selected && positions.find(row => positionKey(row) === positionKey(selected)
    && row.proxyWallet.toLowerCase() === selected.proxyWallet.toLowerCase()) || null;
  const quote = getPositionSellQuote(sellQuotes, current);
  const locked = actionsDisabled || !polyClient || !!warning;
  const canSell = !locked && !!quote?.executable && !!quote.bestBid && !quote.loading && !quote.error;
  // Guard late native callbacks as well as disabled controls. A dismissed
  // tray must not be able to open a review for the same token later.
  const frame = {};
  const live = useRef<object | null>(null);
  useLayoutEffect(() => {
    live.current = frame;
    return () => { live.current = null; };
  });
  useLayoutEffect(() => {
    if (selected && !current) select(null);
  }, [selected, current]);
  const dismiss = () => {
    if (live.current !== frame) return;
    live.current = null;
    select(null);
  };
  return (
    <>
      <View style={h.row}>
        <Text style={h.label}>{usd(cash)} pUSD</Text>
        <Link
          buttonRef={locked || !cash ? undefined : cashButtonRef}
          press={() => { if (live.current === frame && !locked && cash) move(); }}
          disabled={locked || !cash}>
          Move
        </Link>
      </View>
      {warning && <Link press={retry}>{warning + ' · Retry'}</Link>}
      {showingLabel && <Text style={h.note}>{showingLabel}</Text>}
      <Text style={h.note}>Ready to collect{reviewCollection ? '   ' : ' · '}{usd(ready)}</Text>
      {redeemablePositions
        .filter((p) => reviewCollection || p.currentValue >= 0.01)
        .map((p) => (
          <View key={positionKey(p)}>
            <Text style={h.label}>
              {p.title}{reviewCollection ? '   ' : ' · '}{p.outcome}
            </Text>
            {redeemError?.id === positionKey(p) && <Text style={h.note}>{redeemError.message}</Text>}
            <Link
              buttonRef={reviewCollection ? (node: View | null) => bindClaimButton?.(p, node) : undefined}
              accessibilityLabel={[reviewCollection ? 'Collect review' : 'Collect', usd(p.currentValue), p.title, p.outcome].join(' ')}
              disabled={reviewCollection ? !polyClient : locked || !!redeemingId}
              press={() => {
                if (live.current === frame && (reviewCollection ? !!polyClient : !locked && !redeemingId)) void onCollect(p);
              }}>
              {reviewCollection ? 'Review settlement' : redeemingId === positionKey(p) ? 'Collecting…' : 'Collect ' + usd(p.currentValue)}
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
            <Card key={positionKey(p)} press={() => { if (live.current === frame) select(p); }}>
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
        <Tray title={current.title} close={dismiss}>
          <Text style={h.label}>
            {current.size} {current.outcome} shares · Mark {usd(current.currentValue)}
          </Text>
          <Text style={h.note}>If this outcome settles at $1 per share · {usd(current.size)}</Text>
          {onOpenPosition ? <Link accessibilityLabel={['Manage shares', current.title, current.outcome].join(' ')}
            press={() => {
              if (live.current !== frame) return;
              dismiss();
              onOpenPosition(current);
            }}>Manage shares</Link> : <>
            <Text style={h.label}>Estimated cash out · {usd(quote?.estimatedProceeds)}</Text>
            <Link
            accessibilityLabel={['Cash out', current.title, current.outcome].join(' ')}
            disabled={!canSell}
            press={() => {
              if (!canSell || live.current !== frame) return;
              dismiss();
              onCashOut(current);
            }}
          >
            Cash out
          </Link>
          </>}
        </Tray>
      )}
    </>
  );
}
