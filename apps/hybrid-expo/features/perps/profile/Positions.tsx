import { useRef } from 'react';
import { Pressable, View, Text, type GestureResponderEvent } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { decimal, units } from '../trade/draft';
import { amount, markAt, gross, scenario, type Position, type Markets, type Listing } from './model';
import { wrapSymbol, Action, Note, Stats, s, tone, usd, usePalette } from './ui';
import { Icon } from './Activity';

function Simulator({
  p,
  range,
  chosen,
  choose,
}: {
  p: Position;
  range: NonNullable<ReturnType<typeof scenario>>;
  chosen: bigint | null;
  choose: (value: bigint) => void;
}) {
  const c = usePalette(),
    width = useRef(0),
    origin = useRef({ x: 0, y: 0 });
  const { start, low, high, tick } = range;
  const value = chosen !== null && chosen >= low && chosen <= high && chosen % tick === 0n ? chosen : start;
  const projected = gross(p, value);
  const percent =
    50 +
    (value === start ? 0 : (50 * Number(value - start)) / Number(value < start ? start - low : high - start));
  const adjust = (v: bigint) => choose(v < low ? low : v > high ? high : v);
  function drag({ nativeEvent: e }: GestureResponderEvent) {
    if (width.current <= 0) return;
    const f = Math.max(-1, Math.min(1, (e.locationX / width.current) * 2 - 1));
    adjust(start + BigInt(Math.round(f * Number((f < 0 ? start - low : high - start) / tick))) * tick);
  }
  const price = usd(decimal(value), false, true);
  return (
    <View>
      <View style={s.line}>
        <Text style={[s.label, { color: c.text }]}>What if {wrapSymbol(p.symbol)} hits</Text>
        <Text style={[s.bold, { color: c.text }]}>{price}</Text>
      </View>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={'Hypothetical ' + p.symbol + ' price'}
        accessibilityValue={{
          min: amount(low)!,
          max: amount(high)!,
          now: amount(value)!,
          text: price + ', projected gross price P&L ' + usd(projected, true),
        }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) =>
          adjust(value + (e.nativeEvent.actionName === 'increment' ? tick : -tick))
        }
        onLayout={(e) => {
          width.current = e.nativeEvent.layout.width;
        }}
        onStartShouldSetResponder={(e) => {
          origin.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
          return true;
        }}
        onResponderGrant={drag}
        onResponderMove={drag}
        onResponderTerminationRequest={(e) =>
          Math.abs(e.nativeEvent.pageY - origin.current.y) > Math.abs(e.nativeEvent.pageX - origin.current.x)
        }
        style={{ height: 48, justifyContent: 'center' }}
      >
        <View pointerEvents="none" style={[s.track, { backgroundColor: c.border }]}>
          <View style={{ height: 5, width: `${percent}%`, backgroundColor: c.accent }} />
          <View
            style={{
              position: 'absolute',
              left: `${percent}%`,
              marginLeft: -12,
              padding: 4,
              borderRadius: 12,
              backgroundColor: c.gold + '33',
            }}
          >
            <View style={{ height: 16, width: 16, borderRadius: 8, backgroundColor: c.gold }} />
          </View>
        </View>
      </View>
      <View style={s.line}>
        <Note>Projected gross price P&L</Note>
        <Text style={{ color: tone(c, projected) }}>{usd(projected, true)}</Text>
      </View>
      <Note>Hypothetical · Excludes fees and funding</Note>
    </View>
  );
}
type Props = {
  p: Position;
  markets: Markets;
  now: number;
  stale: boolean;
  view: (m: Listing) => void;
  expanded: boolean;
  toggle: () => void;
  reveal: (v: View) => void;
  chosen: bigint | null;
  choose: (v: bigint) => void;
};
export function PositionRow({
  p,
  markets,
  now,
  stale,
  view,
  expanded,
  toggle,
  reveal,
  chosen,
  choose,
}: Props) {
  const c = usePalette(),
    listing = markets.get(p.symbol),
    mark = markAt(listing, now);
  const px =
    mark && !mark.stale && !stale
      ? units(mark.value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 18 }))
      : null;
  const value = px ? gross(p, px) : null,
    range = px ? scenario(p, px) : null;
  const left = amount(p.left.price),
    right = amount(p.right.price);
  const valid =
    left !== null && right !== null && mark && left <= mark.value && right >= mark.value && right > left;
  const percent =
    valid && left !== null && right !== null && mark ? (100 * (mark.value - left)) / (right - left) : 50;
  const box = useRef<View>(null);
  function edge(level: Position['left']) {
    return (
      <Text
        style={[
          s.label,
          { fontSize: 11, color: !level.price ? c.muted : level.exit === 'TP' ? c.gain : c.loss },
        ]}
      >
        {level.exit}{' '}
        {level.price ? usd(decimal(level.price), false, true) : level.ambiguous ? 'uncertain' : 'unset'}
      </Text>
    );
  }
  return (
    <View style={[s.item, { borderColor: c.border, gap: 14 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={toggle}
        style={{ gap: 10 }}
      >
        <View style={s.row}>
          <Icon symbol={p.symbol} markets={markets} />
          <View style={{ flex: 1, gap: 4 }}>
            <View style={s.line}>
              <Text style={[s.bold, { color: c.text }]}>{wrapSymbol(p.symbol + '-PERP')}</Text>
              <Text style={[s.bold, { color: tone(c, value) }]}>{usd(value, true)}</Text>
            </View>
            <View style={s.line}>
              <Note>
                <Text style={{ color: p.long ? c.gain : c.loss }}>{p.long ? 'Long' : 'Short'}</Text> ·{' '}
                {p.child ? 'Isolated ' + p.child : 'Cross'}
              </Note>
              <Note>Est. gross P&L</Note>
            </View>
          </View>
          <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} color={c.muted} size={15} />
        </View>
        <View style={s.line}>
          {edge(p.left)}
          <Text style={[s.label, { fontSize: 11, color: c.text }]}>
            Mark {usd(mark?.value ?? null, false, true)}
            {mark?.stale ? ' · Stale ' + Math.floor(mark.age / 1000) + 's' : ''}
          </Text>
          {edge(p.right)}
        </View>
        <View style={[s.track, { height: 4, backgroundColor: c.border }]}>
          {valid && (
            <>
              <View style={{ height: 4, width: `${percent}%`, backgroundColor: p.long ? c.loss : c.gain }} />
              <View style={{ height: 4, flex: 1, backgroundColor: p.long ? c.gain : c.loss }} />
              <View
                style={{
                  position: 'absolute',
                  left: `${percent}%`,
                  marginLeft: -5,
                  width: 10,
                  height: 10,
                  borderRadius: 6,
                  backgroundColor: c.text,
                  borderColor: c.card,
                  borderWidth: 1,
                }}
              />
            </>
          )}
        </View>
      </Pressable>
      {expanded && (
        <View
          ref={box}
          onLayout={() => {
            if (box.current) reveal(box.current);
          }}
          style={{ padding: 12, borderRadius: 14, backgroundColor: c.inset, gap: 10 }}
        >
          <Stats
            items={[
              ['Entry', usd(amount(p.entry), false, true)],
              ['Initial margin', usd(p.margin)],
              ['Est. liq.', usd(p.liq, false, true)],
            ]}
          />
          {range ? (
            <Simulator {...{ range, p, chosen, choose }} />
          ) : (
            <Note>What if unavailable · Requires fresh mark, size, entry and tick</Note>
          )}
          <Action
            label={listing ? 'View ' + wrapSymbol(p.symbol) + ' market →' : 'Market unavailable'}
            disabled={!listing}
            onPress={() => listing && view(listing)}
          />
        </View>
      )}
    </View>
  );
}
