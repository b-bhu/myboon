import { Image } from 'expo-image';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import { formatUsdCompact } from '@/lib/format';
import { useOddsFormat } from '@/hooks/useOddsFormat';
import { formatPreviewOdds } from './previewOdds';
import type { UpDownRound } from './polymarket.api';
import { currentStatus, verifiedScore, type Preview } from './catalog/discoverHome';

type Open = (trigger: RefObject<View | null>) => void;

function markText(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase();
}

function Mark({ uri, name }: { uri?: string; name: string }) {
  const [broken, setBroken] = useState<string>();
  if (!uri || uri === broken) return (
    <View style={s.mark}><Text style={s.markText}>{markText(name)}</Text></View>
  );
  return <Image source={uri} recyclingKey={uri} contentFit="contain" style={s.mark} onError={() => setBroken(uri)} />;
}

function localDate(ms: number) {
  if (!Number.isFinite(ms)) return 'Time pending';
  return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function PricePair({ left, right }: { left: number | null; right: number | null }) {
  const valid = left !== null && right !== null && left + right > 0;
  return valid ? (
    <View style={s.bar}>
      <View style={{ flex: left, backgroundColor: tokens.colors.viridian }} />
      <View style={{ flex: right, backgroundColor: tokens.colors.vermillion }} />
    </View>
  ) : null;
}

export function DiscoverCard({ item, league, prices, now, connected, width, onOpen }: {
  item: Preview;
  league?: string;
  prices: Record<string, number | null>;
  now: number;
  connected: boolean;
  width?: number;
  onOpen: Open;
}) {
  const trigger = useRef<View>(null);
  const { format } = useOddsFormat();
  const sides = item.outcomes.map(outcome => {
    const price = Object.hasOwn(prices, outcome.asset) ? prices[outcome.asset] : outcome.price;
    return { ...outcome, price, odds: formatPreviewOdds(connected ? price : null, format) };
  });
  const game = item.type === 'match';
  const status = game && currentStatus(item, now, connected);
  const date = game ? status === 'live'
    ? ['Live', verifiedScore(item.score), item.period].filter(Boolean).join('  ')
    : status === 'upcoming' ? localDate(item.start) : 'Status unavailable'
    : item.endDate ? localDate(Date.parse(item.endDate)) : '';
  const sport = league || (game ? item.sport.toUpperCase() : item.category);
  const title = game ? sides[0].label + ' versus ' + sides[sides.length - 1].label : item.title;
  const volume = item.volume !== null ? formatUsdCompact(item.volume) + ' in 24h' : '';
  const spoken = [title, sport, date, ...sides.map(o => o.label + ' ' + o.odds), volume].filter(Boolean);
  return (
    <Pressable
      ref={trigger}
      accessibilityRole="button"
      accessibilityLabel={spoken.join('. ')}
      accessibilityHint="Open market details"
      onPress={() => onOpen(trigger)}
      style={({ pressed }) => [width ? [s.hero, { width }] : s.row, pressed && s.pressed]}
    >
      <View style={s.meta}>
        <Text style={s.muted}>{sport}</Text>
        <Text style={status === 'live' ? s.live : s.muted}>{date || volume}</Text>
      </View>
      {game ? (
        <View style={s.teams}>
          {sides.map(outcome => (
            <View style={outcome.label === 'Draw' ? s.draw : s.side} key={outcome.asset}>
              {outcome.label !== 'Draw' && <Mark uri={outcome.logo} name={outcome.label} />}
              <Text style={outcome.label === 'Draw' ? s.muted : s.team}>{outcome.label}</Text>
              <Text style={[s.value, outcome.label === 'Draw' && s.neutral]}>{outcome.odds}</Text>
            </View>
          ))}
        </View>
      ) : (
        <>
          <View style={s.body}>
            <Mark uri={item.image} name={item.title} />
            <Text style={[s.title, width ? s.large : null]}>{item.title}</Text>
          </View>
          <View style={s.meta}>
            <Text style={s.yes}>Yes  {sides[0].odds}</Text>
            <Text style={s.no}>No  {sides[1].odds}</Text>
          </View>
          <PricePair left={sides[0].price} right={sides[1].price} />
        </>
      )}
      {volume && date ? <Text style={s.muted}>{volume}</Text> : null}
    </Pressable>
  );
}

function money(value: number | null) {
  if (value == null || !Number.isFinite(value)) return 'Unavailable';
  return value.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export function DiscoverRound({ round, width, remaining, chart, onOpen }: {
  round: UpDownRound;
  width: number;
  remaining: string;
  chart: ReactNode;
  onOpen: Open;
}) {
  const trigger = useRef<View>(null);
  const spot = money(round.currentPrice);
  const target = money(round.priceToBeat);
  const { format } = useOddsFormat();
  const up = formatPreviewOdds(round.upPrice, format);
  const down = formatPreviewOdds(round.downPrice, format);
  return (
    <Pressable
      ref={trigger}
      accessibilityRole="button"
      accessibilityLabel={'Bitcoin one tap market. Indicative spot ' + spot + '. Official price to beat ' +
        target + '. ' + remaining + ' left. Up ' + up + '. Down ' + down}
      accessibilityHint="Open this hourly market"
      onPress={() => onOpen(trigger)}
      style={({ pressed }) => [s.hero, { width }, pressed && s.pressed]}
    >
      <View style={s.meta}>
        <Text style={s.title}>Bitcoin Up or Down</Text>
        <Text style={s.muted}>1 hour</Text>
      </View>
      <View style={s.meta}>
        <View style={s.amount}>
          <Text style={s.muted}>Indicative spot</Text>
          <Text style={s.value}>{spot}</Text>
        </View>
        <View style={s.amount}>
          <Text style={s.muted}>Official price to beat</Text>
          <Text style={[s.value, s.target]}>{target}</Text>
        </View>
      </View>
      {chart ?? <Text style={s.muted}>Spot chart unavailable</Text>}
      <View style={s.meta}>
        <Text style={s.yes}>Up  {up}</Text>
        <Text style={s.no}>Down  {down}</Text>
      </View>
      <PricePair left={round.upPrice} right={round.downPrice} />
      <Text style={s.muted}>{remaining} left</Text>
    </Pressable>
  );
}

export function Shortcut({ name, count, onPress, triggerRef }: {
  name: string;
  count?: number;
  onPress: () => void;
  triggerRef?: React.Ref<View>;
}) {
  return (
    <Pressable
      ref={triggerRef}
      accessibilityRole="button"
      accessibilityLabel={count ? name + ', ' + count + (count === 1 ? ' market' : ' markets') : 'Browse ' + name}
      onPress={onPress}
      style={({ pressed }) => [s.shortcut, pressed && s.pressed]}
    >
      <Text style={s.team}>{name}</Text>
    </Pressable>
  );
}

export function Heading({ title, action, onPress, triggerRef }: {
  title: string;
  action?: string;
  onPress?: () => void;
  triggerRef?: React.Ref<View>;
}) {
  return (
    <View style={s.heading}>
      <Text accessibilityRole="header" style={s.title}>{title}</Text>
      {action && onPress && (
        <Pressable accessibilityLabel={action + ' ' + title} accessibilityRole="button" ref={triggerRef}
          onPress={onPress} style={s.action}>
          <Text style={s.actionText}>{action}</Text>
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  hero: { minHeight: 244, gap: 10, padding: 16, borderRadius: 8, backgroundColor: tokens.colors.ground, justifyContent: 'space-between' },
  row: { gap: 9, marginHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: tokens.colors.borderMuted },
  pressed: { opacity: 0.72 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6, alignItems: 'baseline' },
  shortcut: { minHeight: 44, paddingHorizontal: 14, paddingVertical: 10, justifyContent: 'center', backgroundColor: tokens.colors.ground, borderRadius: 8 },
  heading: { marginHorizontal: 16, marginTop: 12, minHeight: 44, alignItems: 'center', flexDirection: 'row', gap: 6 },
  action: { minWidth: 44, minHeight: 44, justifyContent: 'center', flexShrink: 1 },
  actionText: { color: tokens.colors.accent, fontSize: 14, fontWeight: '600' },
  title: { flex: 1, color: semantic.text.primary, fontSize: 17, lineHeight: 22, fontWeight: '700' },
  large: { fontSize: 20, lineHeight: 26 },
  muted: { color: semantic.text.dim, fontSize: 13, flexShrink: 1 },
  body: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  teams: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  side: { flex: 1, alignItems: 'center', gap: 6 },
  draw: { flex: 0.65, alignItems: 'center', gap: 6 },
  team: { fontSize: 15, textAlign: 'center', fontWeight: '600', color: semantic.text.primary },
  mark: { width: 40, height: 40, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: tokens.colors.surface },
  markText: { color: tokens.colors.accent, fontWeight: '700' },
  amount: { minWidth: '44%', flexGrow: 1, gap: 4 },
  value: { color: semantic.text.primary, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  neutral: { color: semantic.text.dim },
  target: { color: tokens.colors.accent },
  live: { color: tokens.colors.live, fontWeight: '700', fontSize: 14 },
  yes: { color: tokens.colors.viridian, fontWeight: '600', fontSize: 15 },
  no: { color: tokens.colors.vermillion, fontWeight: '600', fontSize: 15 },
  bar: { height: 4, borderRadius: 2, overflow: 'hidden', flexDirection: 'row' },
});
