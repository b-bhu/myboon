import { SheetHeading } from '../SheetHeading';
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  AppState,
  Platform,
  findNodeHandle,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import StretchSlider from '@/components/ui/StretchSlider';
import HoldToConfirm from '@/components/ui/HoldToConfirm';
import { AmountKeypad } from '@/components/ui/AmountInput';
import { PhoenixPriceChart, type ChartContext } from '../PhoenixPriceChart';
import { price } from '../discovery/model';
import {
  decimal,
  baseSize,
  marginForSize,
  indicative,
  grid,
  legs,
  percent,
  step,
  target,
  trigger,
  units,
  type Draft,
  type Leg,
  type Market,
} from './draft';
import { Levels, Ruler, dark, dim, gold, ground, ink, mint, money, pink, raised, type Level } from './Levels';
import type { Session } from './session';

type Field = 'limit' | 'size' | Leg;
type Props = {
  market: Market;
  context: React.RefObject<ChartContext | null>;
  fx: boolean;
  back: React.RefObject<() => void>;
  close: () => void;
  session: Session;
};
function Pair({
  values,
  selected,
  choose,
  direction,
  disabled,
}: {
  values: string[];
  selected: string;
  choose: (v: string) => void;
  direction?: boolean;
  disabled?: string;
}) {
  const { fontScale } = useWindowDimensions();
  return (
    <View
      style={[
        s.row,
        {
          backgroundColor: dark,
          borderRadius: 25,
          padding: 2,
          minHeight: direction ? 35 : 33,
          alignItems: 'stretch',
          flexGrow: 1,
          flexBasis: fontScale > 1.3 ? 'auto' : 0,
        },
      ]}
    >
      {values.map((v, i) => {
        const active = v.toLowerCase() === selected;
        return (
          <Pressable
            key={v}
            accessibilityRole="button"
            accessibilityLabel={v}
            accessibilityState={{ selected: active, disabled: v === disabled }}
            disabled={v === disabled}
            onPress={() => choose(v.toLowerCase())}
            style={[
              s.center,
              {
                flex: 1,
                borderRadius: 24,
                backgroundColor: active ? (direction ? (i === 0 ? mint : pink) : raised) : dark,
              },
            ]}
          >
            <Text
              style={[
                s.small,
                {
                  flexShrink: 1,
                  textAlign: 'center',
                  fontSize: direction ? 15 : 12,
                  color: active ? (direction ? dark : gold) : dim,
                  fontWeight: '700',
                },
              ]}
            >
              {direction ? (i === 0 ? '↗ ' : '↘ ') : ''}
              {v}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
export function Ticket({ market: m, context, fx, back, close, session }: Props) {
  const { height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollView>(null);
  const heading = useRef<Text>(null);
  const changes = useRef<View>(null);
  const previousPad = useRef<Field | null>(null);
  const positions = useRef<Record<string, number>>({});
  const [sheet, setSheet] = useState(428);
  const [fold, expand] = useState<'price' | 'exit' | null>(null);
  const [pad, focus] = useState<Field | null>(null);
  const [sliding, slide] = useState(false);
  const [active, setActive] = useState(AppState.currentState !== 'background');
  const [, render] = useReducer((v: number) => v + 1, 0);
  useLayoutEffect(() => session.start(render, true), [session]);
  const st = session.state;
  const { draft: d, quote, final, stage } = st;
  const busy = stage === 'pricing' || stage === 'building' || stage === 'signing';
  const locked = busy || !!final || !!st.outcome || stage === 'blocked';
  const pending = stage === 'blocked' && /pending Phoenix|REFRESH PENDING/i.test(st.error ?? '');
  const progress =
    st.outcome === 'sending'
      ? 'Sending order…'
      : st.outcome === 'confirming'
        ? 'Confirming order…'
        : stage === 'pricing'
          ? 'Getting price…'
          : stage === 'building'
            ? 'Preparing order…'
            : stage === 'signing'
              ? 'Waiting for signature…'
              : null;
  const result =
    st.outcome === 'placed'
      ? 'Order placed'
      : st.outcome === 'failed'
        ? 'Order failed'
        : st.outcome === 'unknown'
          ? 'Order status unknown'
          : st.outcome === 'expired'
            ? 'Order expired'
            : pending
              ? 'Previous request pending'
              : null;
  const editing = !!fold || !!pad || sliding;
  const eligible = active && !editing && (stage === 'ready' || (stage === 'final' && !!final?.changed));
  const limit = d.orderType === 'limit',
    long = d.side === 'long';
  const side = long ? 'Long' : 'Short';
  const tick = grid(m)?.tick ?? 1n;
  const entry = limit
    ? d[d.side]
    : (final?.review.reference ?? st.reference ?? indicative(m.markPrice, tick));
  const amount = d[d.marginMode];
  const [inBase, setInBase] = useState(false);
  const replaceNumber = useRef(false);
  const [sizeInput, setSizeInput] = useState('');
  const unit = inBase ? m.venueSymbol : 'USDC';
  const conversion = entry;
  const size =
    pad === 'size'
      ? sizeInput
      : inBase
        ? baseSize(target(d), conversion)
        : target(d)
          ? decimal(target(d))
          : '';
  const marginLabel =
    st.available == null
      ? '—'
      : st.available > 0 && st.available < 0.01
        ? '<$0.01'
        : '$' + st.available.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const padText =
    pad === 'size'
      ? 'Size · ' + unit + ' ' + sizeInput
      : pad === 'limit'
        ? 'Limit ' + entry
        : pad
          ? (pad === 'takeProfit' ? 'TP ' : 'SL ') + d[pad].value + d[pad].unit
          : '';
  const priceOf = (k: Leg) => (final ? (quote?.intent[k] ?? '') : trigger(d, k, entry, tick));
  const summary = legs
    .filter((k) => d[k].value)
    .map((k) => (k === 'takeProfit' ? 'TP ' : 'SL ') + (priceOf(k) ? money(priceOf(k)) : 'check'))
    .join(' · ');
  function edit(patch: Partial<Draft>) {
    session.edit({ ...session.state.draft, ...patch });
  }
  function setPrice(v: string) {
    edit({ [d.side]: v });
  }
  function exit(k: Leg, value: string, unit = d[k].unit) {
    edit({ [k]: { unit, value } });
  }
  const levels: Level[] = [];
  if (limit && units(entry) > 0n)
    levels.push({ name: 'Limit', value: entry, color: gold, set: locked ? undefined : setPrice });
  for (const k of legs) {
    const value = priceOf(k);
    if (units(value) > 0n)
      levels.push({
        name: k === 'takeProfit' ? 'TP' : 'SL',
        value,
        color: k === 'takeProfit' ? mint : '#EF476F',
        set: locked ? undefined : (v) => exit(k, v, '$'),
      });
  }
  function keypad(key: string) {
    if (!pad) return;
    const now = session.state.draft;
    const field = pad === 'limit' ? now.side : pad;
    const raw = field === 'size' ? sizeInput : now[field],
      text =
        replaceNumber.current && key !== 'backspace' && pad === 'size'
          ? ''
          : typeof raw === 'string'
            ? raw
            : raw.value;
    replaceNumber.current = false;
    if (key === 'decimal' && text.includes('.')) return;
    const next =
      key === 'backspace' ? text.slice(0, -1) : key === 'decimal' ? (text || '0') + '.' : text + key;
    if (next.length > 40 && key !== 'backspace') return;
    if (field === 'size') {
      if ((next.split('.')[1]?.length ?? 0) > (inBase ? 12 : 6)) return;
      setSizeInput(next);
      edit({
        useBalance: false,
        [now.marginMode]: marginForSize(next, now.leverage, inBase ? conversion : undefined),
      });
    } else if (field === 'takeProfit' || field === 'stopLoss') exit(field, next);
    else edit({ [field]: next });
  }
  back.current = () => (pad ? focus(null) : close());
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const tag = Platform.OS === 'web' ? null : findNodeHandle(heading.current);
      if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
    });
    const sub = AppState.addEventListener('change', (v) => {
      setActive(v === 'active');
      if (v !== 'active') session.interrupt();
    });
    return () => {
      cancelAnimationFrame(id);
      sub.remove();
    };
  }, [session]);
  useEffect(() => {
    const prior = previousPad.current;
    previousPad.current = pad;
    requestAnimationFrame(() => {
      if (final?.changed) {
        const node = changes.current;
        if (Platform.OS === 'web') node?.focus();
        else {
          const tag = findNodeHandle(node);
          if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
        }
        scroll.current?.scrollToEnd({ animated: false });
      } else if (pad || final || stage === 'blocked' || (st.notice && stage === 'editing' && !amount))
        scroll.current?.scrollToEnd({ animated: false });
      else if (prior)
        scroll.current?.scrollTo({
          y: Math.max(0, (positions.current[prior] ?? 0) + (positions.current.sheet ?? 0) - height * 0.43),
          animated: false,
        });
    });
  }, [pad, final, stage, st.notice, amount, height]);

  const chartHeight = Math.max(
    fontScale > 1.25 || levels.some((l) => money(l.value).length > 12) ? 224 : 124,
    height - insets.top - 108 - sheet,
  );
  const priceOpen = fold === 'price' && !pad;
  const large = fontScale > 1.3;
  const pairMode = (key: 'side' | 'orderType' | 'marginMode') => (value: string) => {
    focus(null);
    if (key === 'orderType' && fold === 'price') expand(null);
    edit({ [key]: value, ...(key === 'marginMode' && value !== d.marginMode ? { useBalance: true } : {}) });
  };
  const toggle = (name: 'exit' | 'price') => {
    expand(fold === name ? null : name);
    focus(null);
  };
  const start = (key: Field) => {
    replaceNumber.current = key === 'size';
    focus(key);
    if (key === 'size') expand(null);
    if (key === 'size') setSizeInput(size);
  };
  const hint = busy
    ? 'Preparing order…'
    : editing
      ? 'Finish editing'
      : stage === 'loading'
        ? 'Checking account…'
        : stage === 'editing' && st.error
          ? 'Check order details'
          : !amount
            ? 'Enter size'
            : limit
              ? 'Limit ' + money(entry)
              : 'Market · 0.5% max slippage';
  return (
    <ScrollView
      ref={scroll}
      style={{ flex: 1 }}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <PhoenixPriceChart
        context={context}
        symbol={m.venueSymbol}
        height={chartHeight}
        fx={fx}
        quote={<Text style={[s.bold, { fontSize: 21, flex: 1 }]}>{price(m.markPrice, fx)}</Text>}
        onScrub={() => {}}
        onLiveMarketStats={() => {}}
        trading={{
          includePrices: levels.map((l) => Number(l.value)),
          overlay: (g) => <Levels levels={levels} tick={tick} geometry={g} />,
        }}
      />
      <View
        onLayout={(e) => {
          positions.current.sheet = e.nativeEvent.layout.y;
          setSheet(e.nativeEvent.layout.height);
        }}
        style={[s.sheet, { paddingBottom: Math.max(14, insets.bottom) }]}
      >
        <SheetHeading
          title={'Margin ' + marginLabel}
          titleRef={heading}
          closeLabel="Close trade"
          close={close}
        />
        <View
          pointerEvents={locked ? 'none' : 'auto'}
          accessibilityElementsHidden={locked}
          importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
          style={{ gap: 7 }}
        >
          <View style={{ minHeight: 35 }}>
            <Pair values={['Long', 'Short']} selected={d.side} choose={pairMode('side')} direction />
          </View>
          <View
            style={[
              s.row,
              { gap: 6, alignItems: 'stretch', minHeight: 33, flexDirection: large ? 'column' : 'row' },
            ]}
          >
            <Pair values={['Limit', 'Market']} selected={d.orderType} choose={pairMode('orderType')} />
            <Pair
              values={['Isolated', 'Cross']}
              selected={d.marginMode}
              choose={pairMode('marginMode')}
              disabled={m.metadata.isolatedOnly === false ? undefined : 'Cross'}
            />
          </View>
          {m.metadata.isolatedOnly !== false && (
            <Text style={s.small}>
              {m.metadata.isolatedOnly ? 'Isolated only' : 'Cross availability unknown'}
            </Text>
          )}
          <View
            onLayout={(e) => (positions.current.limit = e.nativeEvent.layout.y)}
            style={[s.panel, { borderRadius: 18 }, pad === 'limit' && s.focus]}
          >
            {limit ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={'Limit price ' + money(entry)}
                accessibilityState={{ expanded: priceOpen }}
                onPress={() => toggle('price')}
                style={[s.row, { minHeight: 59 }]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={s.small}>Limit price</Text>
                  <Text style={[s.bold, { fontSize: 26 }]}>
                    {pad === 'limit' ? entry || '—' : money(entry)}
                  </Text>
                </View>
                <Text style={s.action}>{priceOpen ? 'Done' : 'Edit ↗'}</Text>
              </Pressable>
            ) : (
              <View style={{ minHeight: 59, justifyContent: 'center' }}>
                <Text style={s.small}>Mark price</Text>
                <Text style={[s.bold, { fontSize: 26 }]}>{price(m.markPrice, fx)}</Text>
              </View>
            )}
            {limit && priceOpen && (
              <>
                <Ruler value={entry} tick={tick} set={setPrice} mark={m.markPrice} />
                <View style={[s.row, { gap: 6, paddingVertical: 12 }]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Decrease one tick"
                    onPress={() => setPrice(step(entry, tick, -1))}
                    style={[
                      s.center,
                      { width: 38, minHeight: 40, backgroundColor: raised, borderRadius: 22 },
                    ]}
                  >
                    <Text style={s.action}>−</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={'Exact limit USD ' + entry}
                    style={[s.center, { flex: 1, backgroundColor: ground, borderRadius: 12, minHeight: 40 }]}
                    onPress={() => start('limit')}
                  >
                    <Text style={[s.action, { fontSize: 18 }]}>{entry || 'Enter price'}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Increase one tick"
                    onPress={() => setPrice(step(entry, tick, 1))}
                    style={[
                      s.center,
                      { width: 38, minHeight: 40, backgroundColor: raised, borderRadius: 22 },
                    ]}
                  >
                    <Text style={s.action}>+</Text>
                  </Pressable>
                </View>
              </>
            )}
          </View>

          <View
            onLayout={(e) => (positions.current.size = e.nativeEvent.layout.y)}
            style={[s.panel, s.row, { minHeight: 58, gap: 8 }, pad === 'size' && s.focus]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={'Size ' + unit + ' ' + size}
              onPress={() => start('size')}
              style={{ flex: 1, minHeight: 50, justifyContent: 'center' }}
            >
              <Text style={[s.small, pad === 'size' && { color: gold }]}>Size</Text>
              <Text style={s.value}>{size || (inBase && target(d) ? '—' : '0')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={'Switch size to ' + (inBase ? 'USDC' : m.venueSymbol)}
              onPress={() => {
                focus(null);
                setInBase(!inBase);
              }}
              style={[s.center, { minHeight: 44 }]}
            >
              <Text style={[s.action, { borderRadius: 10, backgroundColor: raised, padding: 7 }]}>
                {unit} ⇄
              </Text>
            </Pressable>
          </View>
          <Text style={s.small}>Leverage</Text>
          <StretchSlider
            compactLabel="Leverage"
            min={1}
            max={Math.floor(m.maxLeverage ?? 1)}
            step={1}
            value={Number(d.leverage) || 1}
            formatLabel={(v) => v + '×'}
            onStart={() => {
              focus(null);
              slide(true);
            }}
            onEnd={() => slide(false)}
            onCancel={() => slide(false)}
            onChange={(v) => edit({ useBalance: true, leverage: String(v) })}
          />

          <View
            onLayout={(e) =>
              (positions.current.takeProfit = positions.current.stopLoss = e.nativeEvent.layout.y)
            }
            style={s.panel}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: fold === 'exit' }}
              style={[s.row, { minHeight: 33, gap: 6 }]}
              onPress={() => toggle('exit')}
            >
              <Text style={s.bold}>TP / SL</Text>
              <Text style={[s.action, { flexShrink: 1 }]}>
                {fold === 'exit' ? 'Done' : summary || 'Add +'}
              </Text>
            </Pressable>
            {fold === 'exit' && (
              <>
                <Text style={s.small}>
                  {limit ? 'From entry' : 'At mark'} {money(entry)}
                </Text>
                <View style={{ flexDirection: large ? 'column' : 'row', gap: 8, paddingVertical: 6 }}>
                  {legs.map((k) => {
                    const name = k === 'takeProfit' ? 'Take profit' : 'Stop loss';
                    const { unit, value } = d[k];
                    const absolute = priceOf(k);
                    const pct = percent(absolute, entry);
                    const valid =
                      !value ||
                      (units(absolute) > 0n &&
                        units(entry) > 0n &&
                        units(absolute) !== units(entry) &&
                        units(absolute) > units(entry) === ((k === 'takeProfit') === long));
                    return (
                      <View key={k} style={{ flexGrow: 1, flexBasis: large ? 'auto' : 0, gap: 3 }}>
                        <Text style={s.small}>{name}</Text>
                        <View
                          style={[
                            s.row,
                            { backgroundColor: ground, borderRadius: 10, padding: 2 },
                            pad === k && s.focus,
                          ]}
                        >
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={name + ' ' + value + ' ' + unit}
                            style={{ flex: 1, padding: 5, minHeight: 32 }}
                            onPress={() => start(k)}
                          >
                            <Text style={s.bold}>{value || ' '}</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            disabled={!valid}
                            accessibilityLabel={name + ' unit ' + unit}
                            style={[
                              s.center,
                              { backgroundColor: raised, width: 32, minHeight: 30, borderRadius: 8 },
                            ]}
                            onPress={() => (unit === '%' ? exit(k, absolute, '$') : exit(k, pct, '%'))}
                          >
                            <Text style={s.action}>{unit}</Text>
                          </Pressable>
                        </View>
                        <Text style={[s.small, { color: k === 'takeProfit' ? mint : pink }]}>
                          {!valid
                            ? 'Check trigger'
                            : unit === '%'
                              ? money(absolute)
                              : pct
                                ? (pct.length > 10 ? '≈ ' + Number(pct).toPrecision(6) : pct) + '%'
                                : '—'}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </>
            )}
          </View>
        </View>

        {pad ? (
          <>
            <View style={s.row}>
              <Text numberOfLines={1} ellipsizeMode="middle" style={[s.small, { flex: 1, minWidth: 0 }]}>
                {padText}
              </Text>
              <Pressable
                accessibilityLabel="Dismiss keypad"
                accessibilityRole="button"
                onPress={() => focus(null)}
                style={{ padding: 6 }}
              >
                <Text style={s.action}>Done ⌄</Text>
              </Pressable>
            </View>
            <AmountKeypad key={pad} walletHeight={height} disabled={false} onKey={keypad} />
          </>
        ) : (
          <>
            {!progress && !result && !!st.notice && (
              <Text accessibilityLiveRegion="polite" style={s.small}>
                {st.notice}
              </Text>
            )}
            {!progress && !result && !!st.error && (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
                style={[s.small, { color: pink }]}
              >
                {st.error}
              </Text>
            )}
            {final?.changed && stage === 'final' && (
              <Pressable
                accessibilityRole="button"
                onPress={() => void session.refresh('Order canceled.')}
                style={[s.center, { minHeight: 40 }]}
              >
                <Text style={s.action}>Cancel order</Text>
              </Pressable>
            )}
            {stage === 'final' && final?.changed && quote && (
              <View
                ref={changes}
                accessible
                focusable
                accessibilityLiveRegion="assertive"
                style={[s.panel, { paddingVertical: 8 }]}
              >
                <Text accessibilityRole="header" style={s.action}>
                  Final terms changed · review again
                </Text>
                {Object.entries(final.review.rows)
                  .filter(([k, v]) => quote.review.rows[k] !== v)
                  .map(([k, v]) => (
                    <Text key={k} style={[s.small, { color: ink }]}>
                      {k} · was {quote.review.rows[k]}
                      {'\n'}Now {v}
                    </Text>
                  ))}
              </View>
            )}
            {result ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLiveRegion="polite"
                onPress={close}
                style={[
                  s.center,
                  {
                    minHeight: 60,
                    borderRadius: 30,
                    backgroundColor: st.outcome === 'placed' ? mint : raised,
                    paddingHorizontal: 12,
                  },
                ]}
              >
                <Text style={[s.bold, { fontSize: 16, color: st.outcome === 'placed' ? dark : ink }]}>
                  {result}
                </Text>
                <Text style={[s.small, { textAlign: 'center', color: st.outcome === 'placed' ? dark : ink }]}>
                  {st.checkExits
                    ? 'TP/SL unverified · Check positions'
                    : st.outcome === 'unknown' || pending
                      ? 'Check activity before trying again'
                      : 'Tap to close'}
                </Text>
              </Pressable>
            ) : (
              <HoldToConfirm
                label={
                  progress ??
                  (stage === 'blocked'
                    ? 'Trading unavailable'
                    : final?.changed
                      ? 'Hold to accept revised ' + side
                      : 'Hold to ' + side)
                }
                busy={!!progress}
                secondaryText={progress || stage === 'blocked' ? undefined : hint}
                holdOnly
                actionColor={long ? mint : pink}
                intentKey={JSON.stringify([st.revision, stage, editing, active])}
                eligible={eligible}
                onConfirm={() => {
                  if (eligible) void session.hold();
                }}
              />
            )}
          </>
        )}
      </View>
    </ScrollView>
  );
}
const s = StyleSheet.create({
  sheet: {
    paddingTop: 2,
    paddingHorizontal: 16,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: '#185A70',
    backgroundColor: ground,
    gap: 7,
  },
  panel: { backgroundColor: dark, borderRadius: 15, paddingHorizontal: 12 },
  small: { fontSize: 12, color: dim, fontVariant: ['tabular-nums'] },
  bold: { fontSize: 14, color: ink, fontWeight: '700', fontVariant: ['tabular-nums'] },
  value: { fontSize: 20, color: ink, fontWeight: '700', fontVariant: ['tabular-nums'] },
  action: { fontSize: 12, color: gold, fontWeight: '700' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  center: { alignItems: 'center', justifyContent: 'center' },
  focus: { borderWidth: 1, borderColor: gold },
});
