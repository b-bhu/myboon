import { NavigationContext } from '@react-navigation/native';
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, ScrollView, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { tokens } from '@/theme/tokens';
import { clamp } from './market-chart.viewport';

const handle = 48;
export interface MarketChartSplitProps {
  readonly chart: (height: number) => ReactNode;
  readonly lower: ReactNode;
  readonly height?: number;
  readonly minChart?: number;
  readonly minPanel?: number;
  readonly initialPanel?: number;
  readonly panelHeight?: number;
  readonly disabled?: boolean;
  readonly onCommit?: (panelHeight: number) => void;
}

export const SplitCapture = createContext<{
  active: boolean;
  listeners: Set<(active: boolean) => void>;
  release: () => void;
} | null>(null);

export function splitSize(height: number, minChart: number, minPanel: number, requested: number) {
  const available = height - handle;
  const maximum = Math.max(minPanel, available - minChart);
  const panel = clamp(requested, minPanel, maximum);
  return { panel, chart: Math.max(minChart, available - panel), maximum, scroll: available < minPanel + minChart };
}

/** Keep one child tree through all layout changes, including impossible minima. */
export function MarketChartSplit({ chart, lower, minChart = 260, minPanel = 78, initialPanel = 136,
  onCommit, height, panelHeight, disabled }: MarketChartSplitProps) {
  const [measured, measure] = useState(0);
  const [committed, setCommitted] = useState(initialPanel);
  const [preview, setPreview] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const origin = useRef<number | null>(null);
  const navigation = useContext(NavigationContext);
  const capture = useMemo(() => ({
    active: false,
    listeners: new Set<(active: boolean) => void>(),
    release() {
      origin.current = null;
      capture.active = false;
      capture.listeners.forEach(listener => listener(false));
      setPreview(null);
    },
  }), []);
  const total = height ?? measured;
  const accepted = panelHeight !== undefined && Number.isFinite(panelHeight) ? panelHeight : committed;
  const available = disabled ? total + handle : total;
  const sizes = splitSize(available, minChart, minPanel, preview ?? accepted);
  const current = splitSize(available, minChart, minPanel, accepted).panel;

  function commit(value: number) {
    const panel = clamp(value, minPanel, sizes.maximum);
    setPreview(null);
    if (panel !== current) {
      if (panelHeight === undefined) setCommitted(panel);
      onCommit?.(panel);
    }
  }
  const latest = useRef({ current, commit, initialPanel });
  useLayoutEffect(() => { latest.current = { current, commit, initialPanel }; });
  const enabled = useRef(false);
  useLayoutEffect(() => {
    let foreground = !AppState.currentState || AppState.currentState === 'active';
    let focused = navigation?.isFocused() ?? true;
    function sync() {
      enabled.current = !disabled && foreground && focused && total > 0;
      capture.release();
    }
    sync();
    const blur = navigation?.addListener('blur', () => { focused = false; sync(); });
    const focus = navigation?.addListener('focus', () => { focused = true; sync(); });
    const sub = AppState.addEventListener('change', state => { foreground = state === 'active'; sync(); });
    return () => {
      enabled.current = false;
      origin.current = null;
      blur?.();
      focus?.();
      sub.remove();
    };
  }, [total, minChart, minPanel, navigation, capture, disabled]);
  const gestures = useMemo(() => {
    const pan = Gesture.Pan().runOnJS(true).maxPointers(1).minDistance(3);
    pan.onBegin(() => {
      if (!enabled.current) return;
      capture.active = true;
      capture.listeners.forEach(listener => listener(true));
      origin.current = latest.current.current;
    }).onUpdate(e => {
      if (origin.current !== null) setPreview(origin.current - e.translationY);
    }).onEnd((e, success) => {
      if (success && origin.current !== null) {
        latest.current.commit(origin.current - e.translationY);
        origin.current = null;
      }
    }).onFinalize(() => capture.release());
    const reset = Gesture.Tap().runOnJS(true).numberOfTaps(2).maxDistance(5);
    reset.onEnd((_, success) => { if (enabled.current && success) latest.current.commit(latest.current.initialPanel); });
    return Gesture.Simultaneous(pan, reset);
  }, [capture]);
  const { colors } = tokens;
  return (
    <View style={height === undefined ? { flex: 1 } : { height }} onLayout={e => measure(e.nativeEvent.layout.height)}>
      <ScrollView scrollEnabled={sizes.scroll} nestedScrollEnabled>
        <SplitCapture.Provider value={capture}>
          <View style={{ height: sizes.chart }}>{chart(total > 0 ? sizes.chart : 0)}</View>
        </SplitCapture.Provider>
        {!disabled && <GestureDetector gesture={gestures}>
          <View accessible focusable accessibilityRole="adjustable" accessibilityLabel="Resize lower panel"
            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
            accessibilityValue={{ min: minPanel, now: Math.round(sizes.panel), max: Math.round(sizes.maximum) }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate', label: 'Reset divider' }]}
            onAccessibilityAction={({ nativeEvent: { actionName } }) => {
              if (!enabled.current) return;
              capture.listeners.forEach(listener => listener(true));
              capture.release();
              commit(actionName === 'activate' ? initialPanel : current + (actionName === 'increment' ? 24 : -24));
            }}
            style={{ height: handle, alignItems: 'center', justifyContent: 'center',
              borderWidth: 2, borderColor: focused ? colors.accent : colors.walletCore }}>
            <View style={{ width: 48, height: 5, borderRadius: 4, backgroundColor: preview !== null || focused ? colors.accent : colors.textFaint }} />
          </View>
        </GestureDetector>}
        <View style={{ height: sizes.panel }}>{lower}</View>
      </ScrollView>
    </View>
  );
}
