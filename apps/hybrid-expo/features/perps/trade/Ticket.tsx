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
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import StretchSlider from '@/components/ui/StretchSlider';
import HoldToConfirm from '@/components/ui/HoldToConfirm';
import { AmountKeypad } from '@/components/ui/AmountInput';
import { PhoenixPriceChart, type ChartContext } from '../PhoenixPriceChart';
import { price } from '../discovery/model';
import {
  decimal,
  grid,
  initial,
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

type Field = 'amount' | 'limit' | 'leverage' | Leg;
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
  const router = useRouter();
  const scroll = useRef<ScrollView>(null);
  const heading = useRef<View>(null);
  const [details, setDetails] = useState(false);
  const changes = useRef<View>(null);
  const previousPad = useRef<Field | null>(null);
  const positions = useRef<Record<string, number>>({});
  const [sheet, setSheet] = useState(428);
  const [fold, expand] = useState<'price' | 'exit' | null>(null);
  const [pad, focus] = useState<Field | null>(null);
  const [sliding, slide] = useState(false);
  const [active, setActive] = useState(AppState.currentState !== 'background');
  const [, render] = useReducer((v: number) => v + 1, 0);
  useLayoutEffect(() => session.start(render), [session]);
  const st = session.state;
  const { draft: d, quote, final, stage } = st;
  const busy = stage === 'building' || stage === 'signing';
  const locked = busy || !!final;
  const editing = !!fold || !!pad || sliding;
  const eligible = active && !editing && (stage === 'quoted' || (stage === 'final' && !!final?.changed));
  const limit = d.orderType === 'limit',
    isolated = d.marginMode === 'isolated',
    long = d.side === 'long';
  const side = long ? 'Long' : 'Short';
  const tick = grid(m)?.tick ?? 1n;
  const entry = limit ? d[d.side] : (final?.review.reference ?? st.reference ?? '');
  const amount = d[d.marginMode];
  const stacked = fontScale > 1.25 || amount.length > 9 || money(decimal(target(d))).length > 11;
  const padText =
    pad === 'amount'
      ? (isolated ? 'Margin ' : 'Notional ') + amount
      : pad === 'limit'
        ? 'Limit ' + entry
        : pad === 'leverage'
          ? 'Leverage ' + d.leverage
          : pad
            ? (pad === 'takeProfit' ? 'TP ' : 'SL ') + d[pad].value + d[pad].unit
            : '';
  const priceOf = (k: Leg) => (final ? (quote?.intent[k] ?? '') : trigger(d, k, entry, tick));
  const summary = legs
    .filter((k) => d[k].value)
    .map((k) => (k === 'takeProfit' ? 'TP ' : 'SL ') + (priceOf(k) ? money(priceOf(k)) : 'check'))
    .join(' · ');
  const top = long ? m.bestBid : m.bestAsk;
  const source = !limit
    ? 'Market · reference'
    : top && Number(entry) === top
      ? long
        ? 'Limit · best bid'
        : 'Limit · best ask'
      : !top && entry === initial(session.market)[d.side]
        ? 'Limit · indicative'
        : 'Limit price';
  const terms = final?.review ?? quote?.review;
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
    const field = pad === 'amount' ? now.marginMode : pad === 'limit' ? now.side : pad;
    const raw = now[field],
      text = typeof raw === 'string' ? raw : raw.value;
    if (key === 'decimal' && (text.includes('.') || field === 'leverage')) return;
    const next =
      key === 'backspace' ? text.slice(0, -1) : key === 'decimal' ? (text || '0') + '.' : text + key;
    if (next.length > 40 && key !== 'backspace') return;
    if (field === 'takeProfit' || field === 'stopLoss') exit(field, next);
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

  useEffect(() => {
    if (!final || stage !== 'final' || final.changed || !active) return;
    let second = 0;
    const frame = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => session.presented(final));
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(second);
    };
  }, [active, final, session, stage]);
  const chartHeight = Math.max(
    fontScale > 1.25 || levels.some((l) => money(l.value).length > 12) ? 224 : 124,
    height - insets.top - 108 - sheet,
  );
  const priceOpen = fold === 'price' && !pad;
  const large = fontScale > 1.3;
  const pairMode = (key: 'side' | 'orderType' | 'marginMode') => (value: string) => {
    focus(null);
    edit({ [key]: value });
  };
  const toggle = (name: 'exit' | 'price') => {
    expand(fold === name ? null : name);
    focus(null);
  };
  const start = (key: Field) => {
    focus(key);
    if (key === 'amount' || key === 'leverage') expand(null);
  };
  const hint = busy
    ? 'Preparing order…'
    : editing
      ? 'Finish editing'
      : stage === 'loading'
        ? 'Checking account…'
        : stage === 'pricing'
          ? 'Checking terms…'
          : st.error
            ? 'Review above'
            : !amount
              ? isolated
                ? 'Enter margin in USDC'
                : 'Enter notional in USD'
              : limit
                ? 'Limit ' + money(entry)
                : 'Market · 50 bps';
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
        <SheetHeading title="Trade" close={close} />
        <View style={[s.row, { minHeight: 18, flexWrap: 'wrap' }]}>
          <View
            ref={heading}
            accessible
            accessibilityRole="header"
            accessibilityLabel={'Trade ' + m.venueSymbol}
          >
            <Text style={s.bold}>{m.venueSymbol} / USDC</Text>
          </View>
          <Text style={s.small}>
            {st.available == null
              ? 'Margin unavailable'
              : isolated
                ? st.available + ' USDC usable'
                : money(String(st.available)) + ' shared'}
          </Text>
        </View>
        {!locked && (
          <>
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
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: priceOpen }}
                onPress={() => toggle('price')}
                style={[s.row, { minHeight: 59 }]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[s.small, { fontWeight: '600' }]}>{source}</Text>
                  <Text style={[s.bold, { fontSize: 26 }]}>
                    {pad === 'limit' ? entry || '—' : money(entry)}
                  </Text>
                </View>
                <Text style={s.action}>{priceOpen ? 'Done' : limit ? 'Edit ↗' : 'Inspect ↗'}</Text>
              </Pressable>
              {priceOpen && (
                <>
                  <Ruler value={entry} tick={tick} set={limit ? setPrice : undefined} mark={m.markPrice} />
                  {limit ? (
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
                        style={[
                          s.center,
                          { flex: 1, backgroundColor: ground, borderRadius: 12, minHeight: 40 },
                        ]}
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
                  ) : (
                    <Text style={s.small}>{terms?.rows.Price ?? 'Enter size for a bounded quote'}</Text>
                  )}
                </>
              )}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={(isolated ? 'Margin USDC ' : 'Notional USD ') + amount}
              onPress={() => start('amount')}
              onLayout={(e) =>
                (positions.current.amount = positions.current.leverage = e.nativeEvent.layout.y)
              }
              style={[
                s.panel,
                s.row,
                { minHeight: 55 },
                stacked && { flexDirection: 'column', alignItems: 'stretch', paddingVertical: 5 },
                pad === 'amount' && s.focus,
              ]}
            >
              <View style={stacked ? undefined : { flex: 1 }}>
                <Text style={s.small}>{isolated ? 'Margin · USDC' : 'Notional · USD'}</Text>
                <Text style={s.value}>{amount || ' '}</Text>
              </View>
              <View style={stacked ? undefined : { flex: 1, alignItems: 'flex-end' }}>
                <Text style={s.small}>Target size</Text>
                <Text style={[s.value, { textAlign: 'right' }]}>
                  {target(d) ? money(decimal(target(d))) : '—'}
                </Text>
              </View>
            </Pressable>
            {isolated ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={'Enter leverage ' + d.leverage + ' times'}
                  hitSlop={4}
                  style={[s.row, { minHeight: 16 }, pad === 'leverage' && s.focus]}
                  onPress={() => start('leverage')}
                >
                  <Text style={s.small}>Leverage {pad === 'leverage' ? d.leverage + '×' : '✎'}</Text>
                  <Text style={s.small}>Isolated margin</Text>
                </Pressable>
                <StretchSlider
                  compactLabel="Leverage"
                  min={1}
                  max={Math.floor(m.maxLeverage ?? 1)}
                  step={1}
                  value={Number(d.leverage) || 1}
                  formatLabel={(v) => v + '×'}
                  onStart={() => slide(true)}
                  onEnd={() => slide(false)}
                  onCancel={() => slide(false)}
                  onChange={(v) => edit({ leverage: String(v) })}
                />
              </>
            ) : (
              <Text style={s.small}>Shared cross collateral · no isolated allocation</Text>
            )}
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
                  <Text style={s.small}>From entry {money(entry)}</Text>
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
          </>
        )}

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
            {!!st.notice && (
              <Text accessibilityLiveRegion="polite" style={s.small}>
                {st.notice}
              </Text>
            )}
            {!locked && st.result && (
              <View style={[s.panel, s.detail]} accessibilityLiveRegion="polite">
                {st.signatures
                  ?.filter((sig) => sig !== st.selected)
                  .map((sig) => (
                    <Pressable
                      key={sig}
                      accessibilityRole="button"
                      onPress={() => void session.refresh(undefined, sig)}
                    >
                      <Text style={s.action}>Refresh transaction {sig}</Text>
                    </Pressable>
                  ))}
                {st.result.map((line, i) => (
                  <Text key={i} selectable style={s.small}>
                    {line}
                  </Text>
                ))}
              </View>
            )}
            {!!st.error && (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
                style={[s.small, { color: pink }]}
              >
                {st.error}
              </Text>
            )}
            {!locked && (st.error || st.result || st.notice) && (
              <Pressable
                accessibilityRole="button"
                onPress={() => void session.refresh()}
                style={[s.center, { minHeight: 36 }]}
              >
                <Text style={s.action}>Refresh account and quote</Text>
              </Pressable>
            )}
            {stage === 'blocked' && (
              <Pressable
                accessibilityRole="button"
                style={[s.center, { minHeight: 40 }]}
                onPress={() => {
                  close();
                  router.navigate({ pathname: '/', params: { openApp: 'phoenix' } });
                }}
              >
                <Text style={s.action}>Open Phoenix in Wallet</Text>
              </Pressable>
            )}
            {terms && (
              <View style={[s.panel, s.detail]}>
                <Text accessibilityRole="header" style={s.bold}>
                  {final ? 'Final terms' : 'Review'} · {terms.rows.Entry}
                </Text>
                {Object.entries(terms.rows)
                  .filter(([k]) => !['Entry', 'Flight collector', 'Payer', 'Projected risk'].includes(k))
                  .map(([k, v]) => (
                    <Text key={k} style={[s.small, { color: ink }]}>
                      {['TP', 'SL', 'Entry estimate', 'Collection'].includes(k) ? k + ' · ' : ''}
                      {v}
                    </Text>
                  ))}
                <Text style={s.small}>Network and setup charges extra · amount unavailable</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: details }}
                  onPress={() => setDetails(!details)}
                >
                  <Text style={s.action}>
                    {details ? 'Hide' : 'Show'} projected risk, payer and Flight routing
                  </Text>
                </Pressable>
                {details &&
                  ['Projected risk', 'Payer', 'Flight collector'].map((key) => (
                    <Text key={key} selectable style={s.small}>
                      {key} · {terms.rows[key]}
                    </Text>
                  ))}

                {final && <Text style={s.action}>Expires at block {final.build.expiry}</Text>}
              </View>
            )}
            {final && stage === 'final' && (
              <Pressable
                accessibilityRole="button"
                onPress={() => void session.refresh('Review canceled. Check pending status.')}
                style={[s.center, { minHeight: 40 }]}
              >
                <Text style={s.action}>Cancel review</Text>
              </Pressable>
            )}
            {final?.changed && quote && (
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
            {busy ? (
              <Text accessibilityLiveRegion="polite" accessibilityState={{ busy: true }} style={s.action}>
                {stage === 'building' ? 'Building final order…' : 'Waiting for wallet…'}
              </Text>
            ) : (
              stage !== 'blocked' && (
                <HoldToConfirm
                  label={final?.changed ? 'Hold to accept revised ' + side : 'Hold to ' + side}
                  secondaryText={
                    terms && eligible
                      ? side + ' ' + m.venueSymbol + ' · ' + terms.lots + ' lots · ' + hint
                      : hint
                  }
                  actionColor={long ? mint : pink}
                  intentKey={JSON.stringify([st.revision, stage, editing, active])}
                  eligible={eligible}
                  alternativeLabel={
                    (final?.changed ? 'Accept revised ' : 'Confirm ') + side + ' without holding'
                  }
                  onConfirm={() => {
                    if (eligible) void session.hold();
                  }}
                />
              )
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
  detail: { paddingVertical: 9, gap: 4 },
  small: { fontSize: 12, color: dim, fontVariant: ['tabular-nums'] },
  bold: { fontSize: 14, color: ink, fontWeight: '700', fontVariant: ['tabular-nums'] },
  value: { fontSize: 20, color: ink, fontWeight: '700', fontVariant: ['tabular-nums'] },
  action: { fontSize: 12, color: gold, fontWeight: '700' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  center: { alignItems: 'center', justifyContent: 'center' },
  focus: { borderWidth: 1, borderColor: gold },
});
