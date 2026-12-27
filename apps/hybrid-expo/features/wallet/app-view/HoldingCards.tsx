import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Modal, Pressable, View, Text, ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import RangeIndicator from '@/components/ui/RangeIndicator';
import { swapTheme as c } from '@/features/swap/swap.theme';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import { rangeLabel, poolMetaLine, shortPosition, type MeteoraPoolMeta } from './meteora-positions-view';
import { useMeteoraPositions } from './useMeteoraPositions';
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
  buttonRef,
  accessibilityLabel,
  disabled = false,
}: {
  children: string;
  press: () => void;
  buttonRef?: Ref<View>;
  accessibilityLabel?: string;
  disabled?: boolean;
}) {
  return (
    <Pressable ref={buttonRef} accessibilityLabel={accessibilityLabel} accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={disabled ? undefined : press}>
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
export function Card({ press, children, buttonRef, label }: {
  press: () => void;
  children: ReactNode;
  buttonRef?: Ref<View>;
  label?: string;
}) {
  const { width, fontScale } = useWindowDimensions();
  return (
    <Pressable
      ref={buttonRef}
      accessibilityLabel={label}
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
  cards: Map<string, View>;
  canInteract: () => boolean;
  onSelect: () => void;
  onLaunch: (key: string, push: () => void) => void;
};
function cardKey(p: WalletMeteoraPosition) {
  return JSON.stringify([p.poolAddress, p.address, p.lowerBinId, p.upperBinId]);
}

export function LiquidityCards({ read, meta, locked, fees, cards, canInteract, onSelect, onLaunch }: LPProps) {
  const [selected, select] = useState<string | null>(null);
  const router = useRouter();
  const rows = read.positions ?? [];
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.address)) duplicates.add(row.address);
    seen.add(row.address);
  }
  const valid = (p: WalletMeteoraPosition) => p.poolAddress && p.address && !duplicates.has(p.address) &&
    Number.isSafeInteger(p.lowerBinId) && Number.isSafeInteger(p.upperBinId) && p.lowerBinId <= p.upperBinId;
  const current = rows.find((p) => cardKey(p) === selected && valid(p));
  const disabled = locked || !!read.error || read.loading || read.updating || read.hasMore || !!current?.syncing;
  // A handler can outlive the tray, including across a retry of the same range.
  const live = useRef<object | null>(null);
  const frame = {};
  useLayoutEffect(() => {
    live.current = frame;
    if (selected && !current) select(null);
    return () => { live.current = null; };
  });
  const choose = (key: string | null) => {
    if (live.current !== frame || !canInteract()) return false;
    live.current = null;
    onSelect();
    select(key);
    return true;
  };
  const open = (action: 'add' | 'manage') => {
    if (!selected || !current || disabled || !choose(null)) return;
    onLaunch(selected, () => router.push({
      pathname: '/markets/meteora/positions',
      params: { poolAddress: current.poolAddress, positionAddress: current.address, action },
    }));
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
        <Link press={() => {
          if (live.current === frame && !selected && canInteract()) router.push('/markets/meteora/positions');
        }}>Partial list · View positions ↗</Link>
      )}
      <View style={h.grid}>
        {rows.map((p, index) => {
          const key = cardKey(p);
          const unique = valid(p);
          const m = meta.get(p.poolAddress);
          const price = p.activePrice ?? (m?.currentPrice ? Number(m.currentPrice) : null);
          const tone = p.outOfRange == null ? c.dim : p.outOfRange ? c.error : c.positive;
          return (
            <Card
              key={unique ? key : index}
              label={[p.poolName, rangeLabel(p.minPrice, p.maxPrice), shortPosition(p.address),
                usd(p.balances?.totalUsd), p.outOfRange == null ? '—' : p.outOfRange ? 'Out of range' : 'In range'].join(', ')}
              buttonRef={unique && !disabled && !p.syncing ? (node) => {
                if (node) cards.set(key, node);
                else cards.delete(key);
              } : undefined}
              press={() => { if (!selected && unique) choose(key); }}
            >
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
      <Link press={() => {
        if (live.current === frame && !selected && canInteract()) router.push('/markets/meteora');
      }}>Browse pools ↗</Link>
      {current && (
        <Tray title={current.poolName} close={() => choose(null)}>
          <Text style={h.note}>
            {shortPosition(current.address)} · {rangeLabel(current.minPrice, current.maxPrice)}
          </Text>
          <Text style={h.label}>
            {usd(current.balances?.totalUsd)} · {usd(current.unclaimedFees?.totalUsd)} unclaimed
          </Text>
          <Link disabled={disabled} press={() => open('manage')}>
            Manage position ↗
          </Link>
          <Link disabled={disabled} press={() => open('add')}>
            Add liquidity ↗
          </Link>
        </Tray>
      )}
    </>
  );
}
