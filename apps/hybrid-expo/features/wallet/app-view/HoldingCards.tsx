import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Modal, Pressable, View, Text, ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import RangeIndicator from '@/components/ui/RangeIndicator';
import { swapTheme as c } from '@/features/swap/swap.theme';
import type { WalletMeteoraPosition, WalletPerpPositionDetail } from '@myboon/shared/wallet-summary';
import { rangeLabel, poolMetaLine, shortPosition, type MeteoraPoolMeta } from './meteora-positions-view';
import { useMeteoraPositions } from './useMeteoraPositions';
import { usePerpPositions } from './usePerpPositions';
import { usePhoenixOrders } from './usePhoenixOrders';
import { createPerpRefresher } from './perp-refresh';
import { perpCardFigures, perpPrice } from './phoenix-positions';
import { PhoenixTpslSheet } from './PhoenixTpslSheet';
import { triggerBar } from './holding-bars';

export const usd = (n: number | null | undefined) =>
  n != null && Number.isFinite(n) ? n.toLocaleString('en-US', { style: 'currency', currency: 'USD' }) : '—';
export const h = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
  card: {
    borderRadius: 13,
    padding: 10,
    gap: 5,
    backgroundColor: c.card,
    borderColor: c.border,
    borderWidth: 1,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    flexWrap: 'wrap',
  },
  label: { fontSize: 15, fontWeight: '600', color: c.text, fontVariant: ['tabular-nums'] },
  note: { fontSize: 12, color: c.dim, fontVariant: ['tabular-nums'] },
  link: { fontSize: 14, fontWeight: '600', color: c.gold, paddingVertical: 12 },
  track: { height: 5, borderRadius: 3, backgroundColor: c.border, marginTop: 4 },
  dot: {
    position: 'absolute',
    backgroundColor: c.text,
    width: 7,
    height: 9,
    top: -2,
    marginLeft: -3,
    borderRadius: 4,
  },
});
export function Link({
  children,
  press,
  disabled = false,
}: {
  children: string;
  press: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={disabled ? undefined : press}>
      <Text style={[h.link, disabled && { color: c.dim }]}>{children}</Text>
    </Pressable>
  );
}
export function Tray({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return (
    <Modal transparent animationType="none" onRequestClose={close}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#0009' }}>
        <Pressable style={{ flex: 1 }} accessibilityLabel="Dismiss" onPress={close} />
        <View
          style={{
            maxHeight: '82%',
            backgroundColor: c.navy,
            borderTopLeftRadius: 22,
            borderTopRightRadius: 22,
            padding: 18,
            paddingBottom: 38,
          }}
        >
          <View style={h.row}>
            <Text style={[h.label, { flex: 1, fontSize: 18 }]}>{title}</Text>
            <Link press={close}>Done</Link>
          </View>
          <ScrollView contentContainerStyle={{ gap: 12 }}>{children}</ScrollView>
        </View>
      </View>
    </Modal>
  );
}
export function Card({ press, children }: { press: () => void; children: ReactNode }) {
  const { width, fontScale } = useWindowDimensions();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={press}
      style={[h.card, { width: width / fontScale < 330 ? '100%' : '49%' }]}
    >
      {children}
    </Pressable>
  );
}
type LPProps = {
  read: ReturnType<typeof useMeteoraPositions>;
  meta: ReadonlyMap<string, MeteoraPoolMeta>;
  locked: boolean;
  fees: number | null;
};
export function LiquidityCards({ read, meta, locked, fees }: LPProps) {
  const [selected, select] = useState<string | null>(null);
  const router = useRouter();
  const rows = read.positions ?? [];
  const current = rows.find((p) => p.address === selected);
  const disabled = locked || !!read.error || read.loading || read.updating;
  const open = (p: WalletMeteoraPosition, action: 'add' | 'manage') => {
    if (disabled) return;
    select(null);
    router.push({
      pathname: '/markets/meteora/positions',
      params: { poolAddress: p.poolAddress, positionAddress: p.address, action },
    });
  };
  return (
    <>
      <Text style={h.note}>
        {read.loading
          ? 'Updating…'
          : read.updating
            ? 'Waiting for position updates'
            : rows.length + ' open · ' + rows.filter((p) => p.outOfRange === false).length + ' in range'}
        {' · ' + usd(fees) + ' unclaimed'}
      </Text>
      {read.error && <Link press={read.retry}>Positions may be stale · Retry</Link>}
      {read.hasMore && (
        <Link press={() => router.push('/markets/meteora/positions')}>Partial list · View positions ↗</Link>
      )}
      <View style={h.grid}>
        {rows.map((p) => {
          const m = meta.get(p.poolAddress);
          const price = p.activePrice ?? (m?.currentPrice ? Number(m.currentPrice) : null);
          const tone = p.outOfRange == null ? c.dim : p.outOfRange ? c.error : c.positive;
          return (
            <Card key={p.address} press={() => select(p.address)}>
              <Text style={h.label}>{p.poolName}</Text>
              <Text style={h.label}>{usd(p.balances?.totalUsd)}</Text>
              <Text style={h.note}>
                {poolMetaLine(m ? { ...m, currentPrice: price?.toString() ?? null } : null, 1).replace(
                  /1 pos( · )?/,
                  '',
                )}
              </Text>
              <Text style={[h.note, { color: tone }]}>
                {p.outOfRange == null ? '—' : p.outOfRange ? 'Out of range' : 'In range'}
              </Text>
              <RangeIndicator
                min={
                  p.minPrice !== null && p.maxPrice !== null
                    ? p.minPrice - (p.maxPrice - p.minPrice) / 2
                    : null
                }
                max={
                  p.minPrice !== null && p.maxPrice !== null
                    ? p.maxPrice + (p.maxPrice - p.minPrice) / 2
                    : null
                }
                mark={price}
                fill={
                  p.minPrice !== null && p.maxPrice !== null
                    ? { from: p.minPrice, to: p.maxPrice, color: tone }
                    : undefined
                }
                startLabel={p.minPrice === null ? '—' : usd(p.minPrice)}
                endLabel={p.maxPrice === null ? '—' : usd(p.maxPrice)}
                startColor={tone}
                endColor={tone}
                description={`${p.poolName} price range`}
                markLabel={price === null ? 'Current price unavailable' : `Current price ${usd(price)}`}
              />
            </Card>
          );
        })}
      </View>
      <Link press={() => router.push('/markets/meteora')}>Browse pools ↗</Link>
      {current && (
        <Tray title={current.poolName} close={() => select(null)}>
          <Text style={h.note}>
            {shortPosition(current.address)} · {rangeLabel(current.minPrice, current.maxPrice)}
          </Text>
          <Text style={h.label}>
            {usd(current.balances?.totalUsd)} · {usd(current.unclaimedFees?.totalUsd)} unclaimed
          </Text>
          <Link disabled={disabled} press={() => open(current, 'manage')}>
            Manage position ↗
          </Link>
          <Link disabled={disabled} press={() => open(current, 'add')}>
            Add liquidity ↗
          </Link>
        </Tray>
      )}
    </>
  );
}
const perpId = (p: WalletPerpPositionDetail) =>
  [p.symbol, p.side, p.traderPdaIndex, p.traderSubaccountIndex].join(':');
export function PerpCards({
  solana,
  locked,
  canMove,
  move,
}: {
  solana: string | null;
  locked: boolean;
  canMove: boolean;
  move: () => void;
}) {
  const { positions, retry, error, loading } = usePerpPositions('phoenix', solana);
  const { retry: orders } = usePhoenixOrders(solana);
  const refresh = useMemo(() => createPerpRefresher([retry, orders]), [retry, orders]);
  useEffect(() => () => refresh.dispose(), [refresh]);
  const [selected, select] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const router = useRouter();
  const current = positions?.find((p) => perpId(p) === selected);
  const card = current && perpCardFigures(current);
  const disabled = locked || !!error || loading;
  return (
    <>
      <View style={h.row}>
        <Text style={h.note}>
          {loading ? 'Updating…' : positions ? positions.length + ' open' : 'Unavailable'}
        </Text>
        <Link disabled={!canMove} press={move}>
          Move USDC
        </Link>
      </View>
      {error && <Link press={retry}>Positions may be stale · Retry</Link>}
      <View style={h.grid}>
        {positions?.map((p) => {
          const fig = perpCardFigures(p);
          const { left, right, dot } = triggerBar(p);
          return (
            <Card
              key={perpId(p)}
              press={() => {
                select(perpId(p));
                setEdit(false);
              }}
            >
              <Text style={h.label}>
                {fig.title} · {fig.tag}
              </Text>
              <Text style={h.note}>Mark {fig.mark}</Text>
              <Text
                style={[
                  h.label,
                  { color: fig.pnlTone === null ? c.dim : fig.pnlTone === 'up' ? c.positive : c.error },
                ]}
              >
                {fig.pnl}
              </Text>
              <View style={h.row}>
                {[left, right].map((edge) => (
                  <Text
                    key={edge.label}
                    style={[
                      h.note,
                      { color: edge.price === null ? c.dim : edge.label === 'TP' ? c.positive : c.error },
                    ]}
                  >
                    {edge.label} {perpPrice(edge.price)}
                  </Text>
                ))}
              </View>
              <RangeIndicator
                min={
                  left.price !== null && right.price !== null && left.price !== right.price
                    ? Math.min(left.price, right.price)
                    : 0
                }
                max={
                  left.price !== null && right.price !== null && left.price !== right.price
                    ? Math.max(left.price, right.price)
                    : 1
                }
                mark={
                  dot === null
                    ? null
                    : left.price !== null && right.price !== null && left.price !== right.price
                      ? (dot / 100) *
                          (Math.max(left.price, right.price) - Math.min(left.price, right.price)) +
                        Math.min(left.price, right.price)
                      : 0.5
                }
                startLabel={`${left.label} ${perpPrice(left.price)}`}
                endLabel={`${right.label} ${perpPrice(right.price)}`}
                startColor={left.label === 'TP' ? c.positive : c.error}
                endColor={right.label === 'TP' ? c.positive : c.error}
                description={`${fig.title} ${fig.tag}; take profit ${perpPrice(p.takeProfitPriceUsd)}; stop loss ${perpPrice(p.stopLossPriceUsd)}`}
                markLabel={fig.mark === '—' ? 'Mark unavailable' : `Mark ${fig.mark}`}
              />
            </Card>
          );
        })}
      </View>
      {card && current && !edit && (
        <Tray title={card.title + ' · ' + card.tag} close={() => select(null)}>
          <Text style={h.label}>
            {card.size} · {card.pnl}
          </Text>
          <Text style={h.note}>
            Entry {card.entry} · Mark {card.mark} · Est. liquidation {card.liq}
          </Text>
          <Text style={h.label}>{card.tpsl}</Text>
          <Link disabled={disabled} press={() => setEdit(true)}>
            Edit TP / SL
          </Link>
          <Link
            disabled={disabled}
            press={() => {
              select(null);
              router.push(card.marketHref as never);
            }}
          >
            Close position in market ↗
          </Link>
        </Tray>
      )}
      <PhoenixTpslSheet
        position={edit && current && !disabled ? current : null}
        onClose={() => select(null)}
        onUpdated={refresh.run}
      />
    </>
  );
}
