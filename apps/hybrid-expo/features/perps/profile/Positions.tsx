import { useRef } from 'react';
import { Pressable, View, Text } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { decimal, units } from '../trade/draft';
import { amount, markAt, gross, type Position, type Markets, type Listing } from './model';
import { wrapSymbol, Note, Stats, s, tone, usd, usePalette } from './ui';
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
  edit: () => void;
  blocked: boolean;
  close: (listing: Listing) => void;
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
  edit,
  blocked,
  close,
}: Props) {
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
  const legacy = p.left.legacy || p.right.legacy;
  const canEdit =
    !legacy && canClose && !!p.tick && !!p.quantity && !p.left.ambiguous && !p.right.ambiguous && !blocked;
  const left = amount(p.left.price),
    right = amount(p.right.price);
  const valid =
    !stale &&
    mark &&
    !mark.stale &&
    (left !== null || right !== null) &&
    (left === null || left <= mark.value) &&
    (right === null || right >= mark.value) &&
    (left === null || right === null || right > left);
  // A single exit has no opposite bound. Keep its side colored and the unset side neutral.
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
            <View style={[s.row, { flexWrap: 'wrap', gap: 6, marginTop: 3 }]}>
              <Text style={[s.label, { color: p.long ? c.gain : c.loss, fontWeight: '600' }]}>
                {p.long ? 'Long' : 'Short'}
              </Text>
              <Note>{p.child ? 'Isolated' : 'Cross'}</Note>
            </View>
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
            {mark?.stale ? ' (' + Math.floor(mark.age / 1000) + 's ago)' : ''}
          </Text>
          {edge(p.right)}
        </View>
        <View style={[s.track, { height: 4, backgroundColor: c.border }]}>
          {valid && (
            <>
              <View
                style={{
                  height: 4,
                  width: `${percent}%`,
                  backgroundColor: left === null ? c.border : p.long ? c.loss : c.gain,
                }}
              />
              <View
                style={{
                  height: 4,
                  flex: 1,
                  backgroundColor: right === null ? c.border : p.long ? c.gain : c.loss,
                }}
              />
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
          <View style={s.line}>
            <Note>{p.child ? 'Isolated account ' + p.child : 'Cross margin'}</Note>
            {p.quantity !== null && (
              <Text style={[s.label, { color: c.text }]}>
                {decimal(p.quantity < 0n ? -p.quantity : p.quantity)} {wrapSymbol(p.symbol)}
              </Text>
            )}
          </View>
          <Stats
            items={[
              ['Entry', usd(amount(p.entry), false, true)],
              ['Initial margin', usd(p.margin)],
              ['Est. liq.', usd(p.liq, false, true)],
            ]}
          />
          <View style={[s.row, { gap: 10 }]}>
            <Pressable
              accessibilityRole="button"
              disabled={!canEdit}
              accessibilityState={{ disabled: !canEdit }}
              onPress={edit}
              style={{
                flex: 1,
                minHeight: 44,
                justifyContent: 'center',
                alignItems: 'center',
                backgroundColor: c.bg,
                borderRadius: 12,
              }}
            >
              <Text style={{ fontWeight: '600', color: canEdit ? c.gold : c.muted }}>
                {p.left.price || p.right.price ? 'Edit TP/SL' : 'Add TP/SL'}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !canClose }}
              disabled={!canClose}
              onPress={() => listing && close(listing)}
              style={{
                flex: 1,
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
          {legacy ? (
            <Note>This editor doesn’t support legacy exits.</Note>
          ) : (
            (p.left.ambiguous || p.right.ambiguous) && (
              <Note>Check the existing exits in Open orders before editing.</Note>
            )
          )}
        </View>
      )}
    </View>
  );
}
