import { Component, memo, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Circle, G, Line, Path } from 'react-native-svg';
import { semantic, tokens } from '@/theme';
import { Control, Rail, s } from './CivicFeed';
import { countryByCode } from './catalog/civic';
import { worldGeography } from './catalog/worldGeography';
import { home, location, markers, move, panTo, regions, reveal, shape,
  type atlas, type Camera, type Point } from './catalog/worldMap';
import type { WorldView } from './catalog/worldStories';

type Props = {
  model: ReturnType<typeof atlas>;
  view: WorldView;
  change: (patch: WorldView) => void;
  partial: boolean;
  stale: boolean;
  loading: boolean;
};

class MapBoundary extends Component<{ children: ReactNode; fail: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.fail(); }
  render() { return this.state.failed ? null : this.props.children; }
}

const earth = Object.values(worldGeography ?? {}).join('');
const Land = memo(function Land({ active, selected }: { active: string; selected?: string }) {
  if (!earth) throw Error('No map data');
  const edges = { stroke: tokens.colors.ground, strokeWidth: .55, vectorEffect: 'non-scaling-stroke' as const };
  return <>
    <Path d={earth} fill={tokens.colors.lift} {...edges} />
    {!!active && <Path d={active} fill={tokens.colors.primary} {...edges} />}
    {selected && !!shape(selected) && <Path d={shape(selected)} fill={tokens.colors.accent} {...edges} />}
  </>;
});

function Canvas({ model, view, change, select }: Pick<Props, 'model' | 'view' | 'change'> & {
  select: (code: string) => void;
}) {
  const { width } = useWindowDimensions();
  const [size, resize] = useState({ x: Math.max(1, width - 32), y: 236 });
  const [preview, setPreview] = useState<Camera>();
  const latest = useRef({ model, view, change, size });
  latest.current = { model, view, change, size };
  // Keep frame-by-frame transforms local. Publish the resting viewport once
  // to the session so Back can restore it without rebuilding the feed mid-pan.
  const gestures = useMemo(() => {
    let drag: Camera | undefined;
    let pinch: { camera: Camera; focal: Point } | undefined;
    let next: Camera | undefined;
    const point = (x: number, y: number) => ({ x: x / latest.current.size.x, y: y / latest.current.size.y });
    const draw = (camera: Camera) => { next = camera; setPreview(camera); };
    const finish = () => {
      if (next) latest.current.change(panTo(next, latest.current.view.country));
      next = undefined;
      setPreview(undefined);
    };
    const pan = Gesture.Pan().runOnJS(true).minDistance(5).maxPointers(1)
      .onStart(() => { if (!pinch) drag = latest.current.model.camera; })
      .onUpdate(e => {
        if (drag && !pinch && e.numberOfPointers === 1) {
          draw(move(drag, 1, { x: 0, y: 0 }, point(e.translationX, e.translationY)));
        }
      })
      .onFinalize(() => { if (drag && !pinch) finish(); drag = undefined; });
    const zoom = Gesture.Pinch().runOnJS(true)
      .onStart(e => {
        drag = undefined;
        pinch = { camera: next ?? latest.current.model.camera, focal: point(e.focalX, e.focalY) };
      })
      .onUpdate(e => {
        if (pinch && e.numberOfPointers >= 2) draw(move(pinch.camera, e.scale, pinch.focal, point(e.focalX, e.focalY)));
      })
      .onFinalize(() => { if (pinch) finish(); pinch = undefined; });
    return Gesture.Simultaneous(pan, zoom);
  }, []);
  const camera = preview ?? model.camera;
  const { x: w, y: h } = size;
  const { lng, lat, zoom } = camera;
  const sx = w * zoom / 7200;
  const sy = h * zoom / 3600;
  const dx = w / 2 - (lng + 180) * 20 * sx;
  const dy = h / 2 - (90 - lat) * 20 * sy;
  const active = useMemo(() => model.countries.map(c => shape(c.country.code)).join(''), [model.countries]);
  const pins = markers(model.countries, camera, size, view.country);
  const copies = dx > 0 ? [-1, 0] : dx + w * zoom < w ? [0, 1] : [0];
  return <GestureDetector gesture={gestures}>
    <View collapsable={false} style={styles.field} onLayout={({ nativeEvent: { layout } }) => {
      if (layout.width > 0 && layout.height > 0) resize({ x: layout.width, y: layout.height });
    }}>
      <Svg width={w} height={h} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {copies.map(i => <G key={i} transform={'translate(' + (dx + i * w * zoom) + ' ' + dy + ') scale(' + sx + ' ' + sy + ')'}>
          <Land active={active} selected={view.country} />
        </G>)}
        {pins.map(({ x, y, country, label }) => <G key={country.code}>
          {label && <Line x1={x} y1={y} x2={label.x} y2={label.y} stroke={tokens.colors.accent} />}
          <Circle cx={x} cy={y} r={3} fill={tokens.colors.accent} stroke={tokens.colors.walletCore} />
        </G>)}
      </Svg>
      {pins.map(({ country, count, label }) => label && <Pressable key={country.code}
        accessibilityRole="button" accessibilityLabel={'Map pin ' + country.name}
        accessibilityState={{ selected: view.country === country.code }}
        accessibilityValue={{ text: countLabel(count) }} onPress={() => select(country.code)}
        style={[styles.hit, { left: label.x - 22, top: label.y - 22 }]}>
        <Text maxFontSizeMultiplier={1.15} style={[styles.pin, country.code === view.country && styles.selected]}>
          {country.code} {count}
        </Text>
      </Pressable>)}
    </View>
  </GestureDetector>;
}

const countLabel = (count: number) => count + (count === 1 ? ' loaded story' : ' loaded stories');

export function WorldMap({ model, view, change, partial, stale, loading }: Props) {
  const { camera, list, visible } = model;
  const selected = view.country && countryByCode(view.country);
  const select = (code: string) => change({ country: code, map: reveal(camera, code), query: undefined });
  const reset = () => change({ ...panTo(home(view.region), view.country), query: undefined });
  const step = (scale: number) => change(panTo(move(camera, scale), view.country));
  return <>
    <Rail label="Map regions" items={['All regions', ...regions]} selected={view.region ?? 'All regions'}
      choose={name => change({ region: regions.find(r => r === name), country: undefined, map: undefined,
        query: list ? '' : undefined })} />
    <View style={s.block}>
      <View style={s.row}>
        <Text style={[s.title, s.flex]} accessibilityRole="header">{selected ? selected.name : view.region ?? 'World'}</Text>
        {selected && <Control label="Clear country" press={() => change({ country: undefined })} />}
        {view.mapFailed ? <Control label="Retry map" press={() => change({ mapFailed: false, query: undefined })} />
          : <Control label={list ? 'Show map' : 'Find country'} press={() =>
            change(list ? { query: undefined } : { query: '', country: undefined })} />}
      </View>
      {(partial || stale) && <Text style={s.meta} accessibilityLiveRegion="polite">
        {stale ? 'Last available counts. Refresh World for current stories.' : 'Counts include loaded stories only.'}
      </Text>}
      {view.mapFailed && <Text style={s.meta} accessibilityLiveRegion="polite">Map unavailable. Browse countries below.</Text>}
      {list ? !selected && <>
        <TextInput accessibilityLabel="Search countries" value={view.query ?? ''} placeholder="Country name or code"
          placeholderTextColor={semantic.text.dim} autoCorrect={false} style={styles.search}
          onChangeText={query => change({ query, country: undefined })} />
        {!loading && !visible.length && <Text style={s.meta}>No matching countries on these pages.</Text>}
        {visible.map(({ country, stories }) => <Pressable key={country.code} accessibilityRole="button"
          accessibilityLabel={country.name} accessibilityValue={{ text: countLabel(stories.size) }}
          accessibilityState={{ selected: country.code === view.country }} onPress={() => select(country.code)}
          style={[s.row, s.control]}>
          <Text style={[s.action, s.flex]}>{country.name}</Text>
          <Text style={s.meta}>{countLabel(stories.size)}</Text>
        </Pressable>)}
      </> : <>
        <MapBoundary fail={() => change({ mapFailed: true })}>
          <Canvas model={model} view={view} change={change} select={select} />
        </MapBoundary>
        <View style={s.row}>
          {([['Zoom out', 1 / 1.55, camera.zoom <= 1], ['Zoom in', 1.55, camera.zoom >= 10]] as const)
            .map(([name, scale, disabled]) => <Pressable accessibilityRole="button" accessibilityLabel={name}
              key={name} style={s.control} disabled={disabled} accessibilityState={{ disabled }} onPress={() => step(scale)}>
              <Text style={disabled ? s.meta : s.action}>{name}</Text>
            </Pressable>)}
          <Text style={s.meta} accessibilityLiveRegion="polite">{camera.zoom.toFixed(1)}×</Text>
          <Control label="Reset map" press={reset} />
        </View>
        <Text style={s.meta}>Drag or pinch to explore. Made with Natural Earth.</Text>
      </>}
      {selected && !location(selected.code) && <Text style={s.meta}>No map location for {selected.name}. Stories shown below.</Text>}
    </View>
  </>;
}

const styles = StyleSheet.create({
  field: { height: 236, backgroundColor: tokens.colors.walletCore, overflow: 'hidden', borderRadius: tokens.radius.md },
  hit: { position: 'absolute', width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pin: { color: semantic.text.primary, backgroundColor: semantic.background.surfaceRaised, padding: 4,
    fontSize: tokens.fontSize.sm, borderRadius: tokens.radius.sm, fontWeight: '700' },
  selected: { backgroundColor: tokens.colors.accent, color: tokens.colors.walletCore },
  search: { minHeight: 46, paddingHorizontal: tokens.spacing.sm, color: semantic.text.primary,
    backgroundColor: semantic.background.lift, borderRadius: tokens.radius.md, fontSize: tokens.fontSize.md },
});
