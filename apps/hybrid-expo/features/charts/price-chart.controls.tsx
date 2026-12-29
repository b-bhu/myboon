import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, findNodeHandle, Modal, Pressable, ScrollView, StyleSheet, Text, View,
  useWindowDimensions, type View as NativeView } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { type Studies, StudyPreview } from './price-chart.studies';
import type { useDrawings } from './price-chart.drawings';
import { tokens } from '@/theme/tokens';
import type { MarketChartAction, MarketInterval, MarketLevel, PriceChartProps } from './market-chart.types';
import type { PriceControls } from './price-chart';

const { colors } = tokens;

export function levelColor(level: MarketLevel) {
  return level.tone === 'positive' ? colors.viridian : level.tone === 'negative' ? colors.vermillion
    : level.tone === 'neutral' ? colors.textDim : colors.accent;
}

function focus(view: NativeView | null) {
  view?.focus?.();
  const tag = view && findNodeHandle(view);
  if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
}

export function ChartSheet({ title, close, children }: {
  title: string; close: () => void; children: ReactNode;
}) {
  const heading = useRef<NativeView>(null);
  return (
    <Modal transparent animationType="none" visible onRequestClose={close} onShow={() => focus(heading.current)}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }} accessibilityViewIsModal>
        <Pressable accessible={false} onPress={close} style={{ ...StyleSheet.absoluteFillObject, backgroundColor: colors.walletCore, opacity: 0.65 }} />
        <View style={styles.sheet}>
          <View style={styles.top}>
            <View accessible ref={heading} accessibilityRole="header" accessibilityLabel={title} style={{ flex: 1 }}>
              <Text style={styles.title}>{title}</Text>
            </View>
            <Action label="Close" text="×" press={close} />
          </View>
          <ScrollView>{children}</ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function Action({ label, text, press, selected, full, anchor }: {
  label: string; text: ReactNode; press?: () => void; selected?: boolean; full?: boolean;
  anchor?: (node: NativeView | null) => void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable ref={anchor} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: !press, selected }} disabled={!press} onPress={press}
      accessibilityActions={press ? [{ name: 'activate' }] : undefined}
      onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'activate') press?.(); }}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      style={({ pressed }) => [styles.button, focused && styles.focus, full && styles.full, (pressed || selected) && styles.pressed]}>
      {typeof text === 'string' ? <Text style={{
        color: !press ? colors.textDim : selected ? colors.accent : colors.bone,
        fontSize: text.length === 1 && !full ? 20 : 14, fontWeight: '600',
      }} numberOfLines={full ? undefined : 1} allowFontScaling={full || text.length > 1}>{text}</Text> : text}
    </Pressable>
  );
}

function LevelRow({ level, value, checked, toggle }: {
  level: MarketLevel; value: string; checked: boolean; toggle?: () => void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable accessibilityLabel={level.accessibilityLabel + ', ' + value} accessibilityRole="switch"
      disabled={!toggle} accessibilityState={{ checked, disabled: !toggle }} onPress={toggle} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      style={({ pressed }) => [styles.button, styles.level, focused && styles.focus, pressed && styles.pressed]}>
      <Text style={{ color: colors.bone, flexShrink: 1 }}>{level.label}</Text>
      <Text style={{ color: levelColor(level), backgroundColor: colors.walletCore, flexShrink: 1 }}>{value}</Text>
      <View style={[styles.track, { backgroundColor: checked ? colors.accent : colors.borderMuted }]}>
        <View style={[styles.thumb, { backgroundColor: checked ? colors.walletCore : colors.bone, alignSelf: checked ? 'flex-end' : 'flex-start' }]} />
      </View>
    </Pressable>
  );
}

type Tool = Omit<MarketChartAction, 'onPress'> & { onPress?: () => void } & { short?: ReactNode; width?: number; priority: number };
export function toolbarLayout(tools: readonly Tool[], width: number) {
  const remaining = [...tools];
  let used = remaining.reduce((sum, t) => sum + (t.width ?? 48), 0);
  const hidden = new Set<Tool>();
  for (const tool of [...tools].sort((a, b) => a.priority - b.priority)) {
    if (used + (hidden.size ? 48 : 0) <= width) break;
    hidden.add(tool);
    used -= tool.width ?? 48;
  }
  return { row: remaining.filter(t => !hidden.has(t)), more: remaining.filter(t => hidden.has(t)) };
}

const icons = {
  trendline: 'M4 19L20 5M3 17h4v4H3zM17 3h4v4h-4z', horizontal: 'M2 12h20M10 10h4v4h-4z',
  vertical: 'M12 2v20M10 10h4v4h-4z', ray: 'M4 19L21 4M14 4h7v7',
  rectangle: 'M3 5h18v14H3z', fibonacci: 'M3 4h18M3 9h13M3 13h10M3 20h18', measure: 'M4 19L19 4M11 4h8v8M4 11v8h8',
};

export function Tile({ label, press, color, children, selected, detail }: {
  label: string; press?: () => void; color: string; children: ReactNode; selected?: boolean; detail?: string;
}) {
  const [focused, focus] = useState(false);
  return <Pressable accessibilityLabel={label} accessibilityRole="button" disabled={!press}
    accessibilityValue={detail ? { text: detail } : undefined}
    accessibilityActions={press ? [{ name: 'activate' }] : undefined}
    onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'activate') press?.(); }}
    accessibilityState={{ disabled: !press, selected }} onPress={press}
    onFocus={() => focus(true)} onBlur={() => focus(false)}
    style={({ pressed }) => [styles.tile, (selected || pressed) && styles.pressed,
      { borderColor: focused ? colors.accent : selected ? color : colors.borderMuted }]}>
    {!detail && children}
    <View style={{ flex: 1 }}>
      {detail && children}
      <Text style={{ color: press ? colors.bone : colors.textDim, fontWeight: '600' }}>{label}</Text>
      {detail && <Text style={{ color: colors.textDim, fontSize: 12 }}>{detail}</Text>}
    </View>
    {selected !== undefined && <Text style={{ color: selected ? colors.accent : colors.textDim }}>{selected ? '✓' : '+'}</Text>}
  </Pressable>;
}

export function PriceToolbar({ chart, controls, intervals, levels, capture, studies, drawings, bare }: {
  studies?: Studies;
  drawings?: ReturnType<typeof useDrawings>; bare?: boolean;
  capture: (key: string, held: boolean, clear?: boolean) => void;
  chart: PriceChartProps; controls: PriceControls; intervals: readonly MarketInterval[]; levels: readonly MarketLevel[];
}) {
  const [sheet, setSheet] = useState<'levels' | 'interval' | 'overflow' | 'draw' | 'indicators' | null>(null);
  const [width, setWidth] = useState(0);
  const [measured, measure] = useState<Record<string, number>>({});
  const { fontScale } = useWindowDimensions();
  const buttons = useRef(new Map<string, NativeView>());
  const origin = useRef('');
  const tools: Tool[] = [];
  const available = width || 390;
  function textWidth(text: string) {
    return Math.max(48, (measured[fontScale + text] ?? text.length * fontScale * 10) + 12);
  }
  const active = intervals.find(i => i.id === chart.activeIntervalId);
  const close = () => setSheet(null);
  function open(id: NonNullable<typeof sheet>) {
    if (!sheet) origin.current = id;
    setSheet(id);
  }
  if (!bare && !chart.editingActions && active && intervals.length > 1 && controls.interval) {
    tools.push({ id: 'interval', label: 'Interval ' + active.label, short: active.label + ' ▾',
      width: Math.max(48, Math.min(available - 96, Math.max(62, textWidth(active.label + ' ▾')))),
      priority: 8, onPress: () => open('interval') });
  }
  const columns = available >= 360 && fontScale <= 1.15;
  if (!chart.editingActions && drawings?.choices.length) tools.push({
    id: 'draw', label: 'Drawing', priority: 7, onPress: () => open('draw'),
    short: <Svg width={24} height={24}><Path stroke={colors.accent} strokeWidth={1.6} fill="none"
      d="M22.5 12a10.5 10.5 0 1 1-21 0 10.5 10.5 0 1 1 21 0ZM12 4.5v2M11.3 8 7 19m5.7-11L17 19M9 15q3 1.5 6 0" /></Svg>,
  });
  if (!chart.editingActions && studies?.choices.length) tools.push({
    id: 'indicators', label: 'Indicators', short: 'ƒ', priority: 6, selected: !!studies.active.length, onPress: () => open('indicators'),
  });
  const actions = chart.editingActions ?? (bare ? [] : chart.actions) ?? [];
  const seen = new Set(['interval', 'levels', 'mode', 'out', 'in', 'reset', 'overflow']);
  for (const action of actions) {
    if (!action.id.trim() || seen.has(action.id) || !action.label.trim() || typeof action.onPress !== 'function') continue;
    seen.add(action.id);
    tools.push({ ...action, id: 'action:' + action.id,
      priority: action.id === 'drawing' ? 5 : 4,
      short: action.icon ?? action.label, width: action.icon ? 48 : textWidth(action.label) });
  }
  if (!bare && !chart.editingActions && levels.length) {
    tools.push({ id: 'levels', label: 'Levels', short: '☷', selected: levels.some(l => chart.levelVisibility?.[l.id] !== false),
      priority: 3, onPress: () => open('levels') });
  }
  if (!bare && !chart.editingActions && chart.onModeChange && chart.series.kind === 'candles') {
    tools.push({ id: 'mode', label: chart.mode === 'line' ? 'Show candles' : 'Show line', short: chart.mode === 'line' ? '▥' : '∿',
      priority: 1, onPress: () => chart.onModeChange?.(chart.mode === 'line' ? 'candles' : 'line') });
  }
  if (!bare && !chart.editingActions && chart.showZoom !== false) {
    tools.push({ id: 'out', label: 'Zoom out', short: '−', priority: 2, disabled: !controls.zoomOut, onPress: controls.zoomOut },
      { id: 'in', label: 'Zoom in', short: '+', priority: 2, disabled: !controls.zoomIn, onPress: controls.zoomIn });
  }
  if (!bare && !chart.editingActions && chart.showReset !== false) tools.push({ id: 'reset', label: 'Reset chart', short: '↺', priority: 9, onPress: controls.reset });
  const { row, more } = toolbarLayout(tools, available);
  if (more.length) row.push({ id: 'overflow', label: 'More chart actions', short: '…', priority: 10, onPress: () => open('overflow') });
  const family = JSON.stringify([chart.allowedDrawingKinds, chart.allowedStudyIds, chart.activeIntervalId]);
  useLayoutEffect(() => { close(); }, [family]);
  const visible = sheet && (sheet === 'overflow' ? more.length > 0 : tools.some(t => t.id === sheet));
  useLayoutEffect(() => {
    if (!visible) return;
    capture('sheet', true, false);
    return () => capture('sheet', false);
  }, [capture, visible]);
  useLayoutEffect(() => {
    if (sheet && !visible) close();
    if (!sheet && origin.current) {
      focus(buttons.current.get(origin.current) ?? buttons.current.get('overflow') ?? buttons.current.get('reset') ?? buttons.current.values().next().value ?? null);
      origin.current = '';
    }
  }, [sheet, visible]);
  if (!tools.length) return null;
  return (
    <View style={styles.toolbar} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      {tools.map(t => typeof t.short === 'string' && t.width !== undefined && (
        <Text key={'measure-' + t.id} accessible={false} pointerEvents="none" numberOfLines={1}
          style={{ position: 'absolute', opacity: 0, fontSize: 14, fontWeight: '600' }}
          onLayout={event => {
            const key = fontScale + String(t.short);
            const size = Math.ceil(event.nativeEvent.layout.width);
            if (size > 0) measure(old => old[key] === size ? old : { ...old, [key]: size });
          }}>{t.short}</Text>
      ))}
      {row.map(t => <View key={t.id} style={{ width: t.width ?? 48 }}>
        <Action label={t.label} text={t.short} press={t.disabled ? undefined : t.onPress} selected={t.selected}
          anchor={node => { if (node) buttons.current.set(t.id, node); else buttons.current.delete(t.id); }} />
      </View>)}
      {visible && <ChartSheet title={sheet === 'draw' ? 'Drawing' : sheet === 'indicators' ? 'Indicators' : sheet === 'interval' ? 'Interval' : sheet === 'levels' ? chart.levelsTitle ?? 'Levels' : 'Chart actions'} close={close}>
        {sheet === 'indicators' && <View style={styles.grid}>
          {studies?.choices.map(t => <View key={t.result.id} style={{ width: columns ? '48%' : '100%' }}>
            <Tile label={t.label} selected={t.selected} detail={t.detail} color={t.color} press={t.press}>
              <StudyPreview result={t.result} />
            </Tile>
          </View>)}
        </View>}
        {sheet === 'draw' && <>
          <View style={styles.grid}>{drawings?.choices.map(t => <View key={t.kind} style={{ width: columns ? '48%' : '100%' }}>
            <Tile label={t.label} color={colors.accent} press={t.press && (() => { close(); t.press?.(); })}>
              <Svg width={24} height={24}><Path d={icons[t.kind]} fill="none" stroke={colors.accent} strokeWidth={1.6} /></Svg>
            </Tile>
          </View>)}</View>
          {drawings?.list.map(t => <Action full key={t.id} text={t.label} label={t.label}
            press={t.press && (() => { close(); t.press?.(); })} />)}
        </>}
        {sheet === 'interval' && intervals.map(i => <Action full key={i.id} label={i.label} text={i.label}
          selected={i.id === active?.id} press={() => { close(); controls.interval?.(i.id); }} />)}
        {sheet === 'levels' && levels.map(level => {
          const checked = chart.levelVisibility?.[level.id] !== false;
          return <LevelRow key={level.id} level={level} checked={checked} value={chart.formatPrice(level.value)}
            toggle={!chart.onLevelVisibilityChange ? undefined : () => chart.onLevelVisibilityChange?.(Object.fromEntries(levels.map(l =>
              [l.id, l === level ? !checked : chart.levelVisibility?.[l.id] !== false])))} />;
        })}
        {sheet === 'overflow' && more.map(t => <Action full key={t.id} label={t.label} text={t.label}
          selected={t.selected} press={t.disabled ? undefined : () => { close(); t.onPress?.(); }} />)}
      </ChartSheet>}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10,
    borderRadius: 10, borderWidth: 1, backgroundColor: colors.ground },
  toolbar: { flexDirection: 'row', justifyContent: 'space-evenly', backgroundColor: colors.ground,
    borderTopWidth: 1, borderColor: colors.borderMuted },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '78%', padding: 16,
    paddingBottom: 36, backgroundColor: colors.walletCore },
  top: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  title: { color: colors.bone, fontSize: 18, fontWeight: '600' },
  button: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center',
    borderRadius: 8, borderColor: colors.ground, borderWidth: 2 },
  full: { backgroundColor: colors.ground, paddingHorizontal: 10, alignItems: 'flex-start' },
  level: { backgroundColor: colors.ground, flexDirection: 'row', gap: 12, justifyContent: 'space-between', paddingHorizontal: 10, paddingVertical: 8 },
  track: { width: 40, height: 24, padding: 3, borderRadius: 14 },
  thumb: { width: 18, height: 18, borderRadius: 9 },
  focus: { borderColor: colors.accent },
  pressed: { backgroundColor: colors.lift },
});
