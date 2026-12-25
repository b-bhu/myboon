import { useRef } from 'react';
import { Pressable, View, Text } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { decimal, units } from '../trade/draft';
import { amount, markAt, gross, type Position, type Markets, type Listing } from './model';
import { wrapSymbol, Action, Note, Stats, s, tone, usd, usePalette } from './ui';
import { Icon } from './Activity';

type Props = {
  p: Position;
  markets: Markets;
  now: number;
  stale: boolean;
  view: (m: Listing) => void;
  expanded: boolean;
  toggle: () => void;
  reveal: (v: View) => void;
  close: (listing: Listing) => void;
};
export function PositionRow({ p, markets, now, stale, view, expanded, toggle, reveal, close }: Props) {
  const c = usePalette(),
    listing = markets.get(p.symbol),
    mark = markAt(listing, now);
  const px =
    mark && !mark.stale && !stale
      ? units(mark.value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 18 }))
      : null;
  const value = px ? gross(p, px) : null;

  const canClose =
    !!listing &&
    !stale &&
    /^-?[1-9]\d*$/.test(p.positionLots) &&
    Number.isSafeInteger(Number(p.positionLots)) &&
    /^\d+$/.test(p.sequence);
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
      <View style={s.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'View ' + p.symbol + ' market'}
          disabled={!listing}
          onPress={() => listing && view(listing)}
          style={[s.row, { flex: 1, minHeight: 44 }]}
        >
          <Icon symbol={p.symbol} markets={markets} />
          <View style={{ flexShrink: 1 }}>
            <Text style={[s.bold, { color: c.text }]}>{wrapSymbol(p.symbol + '-PERP')}</Text>
            <Note>
              <Text style={{ color: p.long ? c.gain : c.loss }}>{p.long ? 'Long' : 'Short'}</Text> ·{' '}
              {p.child ? 'Isolated ' + p.child : 'Cross'}
            </Note>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={p.symbol + ' position details'}
          accessibilityState={{ expanded }}
          onPress={toggle}
          style={[s.row, { minHeight: 44, flexShrink: 1 }]}
        >
          <View style={{ alignItems: 'flex-end', flexShrink: 1 }}>
            <Text style={[s.bold, { color: tone(c, value) }]}>{usd(value, true)}</Text>
            <Note>Est. gross P&L</Note>
          </View>
          <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} color={c.muted} size={16} />
        </Pressable>
      </View>
      <Pressable accessible={false} onPress={toggle} style={{ gap: 10 }}>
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
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !canClose }}
            disabled={!canClose}
            onPress={() => listing && close(listing)}
            style={{
              minHeight: 44,
              justifyContent: 'center',
              alignItems: 'center',
              borderWidth: 1,
              borderColor: canClose ? c.loss : c.border,
              borderRadius: 12,
            }}
          >
            <Text style={{ fontWeight: '600', color: canClose ? c.loss : c.muted }}>Close position</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
