import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useReducedMotion } from 'react-native-reanimated';
import { Circle, G, Line, Rect, Text as Label } from 'react-native-svg';
import { anchorAnnouncement } from './market-chart.accessibility';
import { tokens } from '@/theme/tokens';
import type { ChartProjection, MarketChartAction, MarketDrawingKind, MarketPoint, PriceChartProps } from './market-chart.types';
import type { DrawingInput } from './price-chart.input';
import { bounds, cleanDrawings, drawingNames, duplicate, equalPoint, hitDrawing, inside, measureText,
  project, shift, single, validDrawing, type Shape } from './market-chart.drawings';

const c = tokens.colors;
type Cursor = { point: MarketPoint; kind: MarketDrawingKind; first?: MarketPoint; source?: Shape; index?: number };
type Drag = { origin: MarketPoint; plot: ChartProjection; source?: Shape; index?: number };
function replacePoint(shape: Shape, index: number, point: MarketPoint): Shape {
  return { ...shape, anchors: shape.anchors.map((p, i) => i === index ? point : p) };
}

export function useDrawings(props: PriceChartProps, plot: ChartProjection | null) {
  const kinds = useMemo(() => (Object.keys(drawingNames) as MarketDrawingKind[])
    .filter(k => props.allowedDrawingKinds?.includes(k)), [props.allowedDrawingKinds]);
  const records = useMemo(() => cleanDrawings(props.drawings ?? []), [props.drawings]);
  const shapes = useMemo(() => records.filter(validDrawing).filter(d => kinds.includes(d.kind)), [records, kinds]);
  const writable = !!props.onDrawingsChange;
  const [id, select] = useState<string>();
  const selected = shapes.find(d => d.id === id);
  const [cursor, setCursor] = useState<Cursor>();
  const [draft, preview] = useState<Shape>();
  const drag = useRef<Drag | null>(null);
  const serial = useRef(0);
  const reduced = useReducedMotion();
  const [animation, animate] = useState<{ id: string; target: Shape; from: Shape; progress: number }>();
  const frame = useRef<number | undefined>(undefined);
  function stop() {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    animate(undefined);
  }
  function clearDraft() {
    drag.current = null;
    preview(undefined);
  }
  function done() {
    clearDraft();
    stop();
    select(undefined);
    setCursor(undefined);
  }
  const revision = JSON.stringify([props.activeIntervalId, kinds, writable, shapes.map(s => [s.id, s.kind, s.anchors])]);
  const scope = JSON.stringify([props.activeIntervalId, kinds, writable]);
  useLayoutEffect(() => {
    done();
    return () => { if (frame.current !== undefined) cancelAnimationFrame(frame.current); };
  }, [scope]);
  useLayoutEffect(() => {
    clearDraft();
    if (id && !selected) done();
    if (cursor?.source && JSON.stringify(cursor.source) !== JSON.stringify(selected)) setCursor(undefined);
    if (animation && (reduced || JSON.stringify(selected) !== JSON.stringify(animation.target))) stop();
  }, [revision, id, reduced]);
  function nextId(kind: MarketDrawingKind) {
    // Other tools may have saved shapes that this host cannot see.
    let next: string;
    do { next = 'drawing-' + kind + '-' + ++serial.current; } while (records.some(d => d.id === next));
    return next;
  }
  function commit(shape: Shape, source?: Shape) {
    if (!validDrawing(shape)) return;
    clearDraft();
    setCursor(undefined);
    select(shape.id);
    if (source && source.anchors.every((p, i) => equalPoint(p, shape.anchors[i]))) return;
    props.onDrawingsChange?.(source ? records.map(d => d === source || d.id === source.id ? shape : d) : [...records, shape]);
  }
  const raw = (x: number, y: number) => ({ timeMs: plot!.timeForX(x), value: plot!.valueForY(y) });
  function place(p: MarketPoint) {
    if (!cursor) return;
    if (cursor.source) commit(replacePoint(cursor.source, cursor.index!, p), cursor.source);
    else if (!cursor.first && !single(cursor.kind)) setCursor({ ...cursor, first: p, point: p });
    else commit({ id: nextId(cursor.kind), kind: cursor.kind, anchors: cursor.first ? [cursor.first, p] : [p] });
  }
  const regions = useMemo(() => plot ? shapes.map(s => project(s, plot)) : [], [plot, shapes]);
  function target(x: number, y: number) {
    if (!plot || cursor?.source) return;
    const hit = hitDrawing(regions, selected?.id, bounds(plot), x, y);
    const source = shapes.find(d => d.id === hit?.id);
    return source && hit ? { source, index: hit.index } : undefined;
  }
  const input: DrawingInput | undefined = plot && kinds.length && writable ? {
    revision, regions, armed: !!cursor, selected: selected?.id, box: bounds(plot),
    cancel() { clearDraft(); setCursor(undefined); },
    tap(x, y) {
      if (!inside(bounds(plot), x, y)) return;
      const hit = target(x, y);
      if (hit) { done(); select(hit.source.id); }
      else if (cursor) place(raw(x, y));
      else done();
    },
    drag(x, y, phase) {
      if (phase === 'start') {
        stop();
        drag.current = { origin: raw(x, y), plot, ...target(x, y) };
        return;
      }
      if (!drag.current) return;
      // Keep zero displacement a no-op even if live data rescales the plot mid-drag.
      const { source, origin, index, plot: initial } = drag.current;
      const p = { timeMs: initial.timeForX(x), value: initial.valueForY(y) };
      let next: Shape;
      if (source) {
        const dt = p.timeMs - origin.timeMs, dv = p.value - origin.value;
        const moved = shift(source, dt, dv);
        next = index === -1 ? moved : replacePoint(source, index!, moved.anchors[index!]);
      } else if (cursor?.source) next = replacePoint(cursor.source, cursor.index!, p);
      else if (cursor) next = { id: '', kind: cursor.kind, anchors: single(cursor.kind) ? [p] : [cursor.first ?? origin, p] };
      else return;
      if (phase === 'move') preview(next);
      else {
        clearDraft();
        commit(next.id ? next : { ...next, id: nextId(next.kind) }, source ?? cursor?.source);
      }
    },
  } : undefined;

  const choices = kinds.map(kind => ({
    kind, label: drawingNames[kind], press: plot && writable ? () => {
      done();
      setCursor({ kind, point: raw(plot.geometry.plotRight / 2, plot.geometry.priceBottom / 2) });
    } : undefined,
  }));
  function announce(p: MarketPoint) {
    return anchorAnnouncement(p, props.formatPrice, props.formatTime);
  }
  const list = shapes.map(s => ({
    id: s.id, label: drawingNames[s.kind] + ' ' + s.id + ', ' + s.anchors.map(announce).join(' to '),
    press: writable ? () => { done(); select(s.id); } : undefined,
  }));
  const actions: MarketChartAction[] = [];
  function action(label: string, onPress: () => void, icon?: string, disabled = false) {
    actions.push({ id: label, label, onPress, icon, disabled });
  }
  if (cursor && plot) {
    const p = cursor.point;
    const move = (dx: number, dy: number) => {
      const g = plot.geometry;
      setCursor({ ...cursor, point: { timeMs: dx ? plot.timeForX(plot.xForTime(p.timeMs) + dx * plot.pitch) : p.timeMs,
        value: p.value + dy * (g.maximumPrice - g.minimumPrice) / 100 } });
    };
    action('Cancel', done, '×');
    action('Confirm anchor', () => place(p), '✓', !!cursor.first && equalPoint(cursor.first, p));
    action('Earlier time', () => move(-1, 0), '←');
    action('Later time', () => move(1, 0), '→');
    action('Increase value', () => move(0, 1), '↑');
    action('Decrease value', () => move(0, -1), '↓');
  } else if (selected && plot && writable) {
    action('Duplicate', () => {
      const copy = duplicate(selected, nextId(selected.kind), plot);
      stop();
      commit(copy);
      if (reduced) return;
      let start: number | undefined;
      const tick = (time: number) => {
        start ??= time;
        const t = Math.min(1, (time - start) / 245);
        const progress = 1 + (t - 1) ** 2 * (2.5 * (t - 1) + 1.5);
        animate(t === 1 ? undefined : { id: copy.id, target: copy, from: selected, progress });
        frame.current = t < 1 ? requestAnimationFrame(tick) : undefined;
      };
      animate({ id: copy.id, target: copy, from: selected, progress: 0 });
      frame.current = requestAnimationFrame(tick);
    }, '⧉');
    action('Delete', () => {
      done();
      props.onDrawingsChange?.(records.filter(d => d.id !== selected.id));
    }, '⌫');
    action('Done', done);
    selected.anchors.forEach((point, index) => action('Edit endpoint ' + (index + 1), () => {
      stop();
      setCursor({ kind: selected.kind, point, index, source: selected });
    }, String(index + 1)));
  }
  let pending = draft;
  if (!pending && cursor) pending = cursor.source ? replacePoint(cursor.source, cursor.index!, cursor.point)
    : { id: '', kind: cursor.kind, anchors: cursor.first ? [cursor.first, cursor.point] : [cursor.point] };
  const display = shapes.map(shape => {
    if (pending?.id === shape.id) return pending;
    if (animation?.id !== shape.id) return shape;
    const a = animation.from.anchors[0], b = shape.anchors[0];
    return shift(shape, (a.timeMs - b.timeMs) * (1 - animation.progress), (a.value - b.value) * (1 - animation.progress));
  });
  if (pending && !pending.id) display.push(pending);
  const hint = cursor && drawingNames[cursor.kind] + ' · Anchor ' + ((cursor.index ?? (cursor.first ? 1 : 0)) + 1) + ' · ' + announce(cursor.point);
  const content = plot && display.map((d, index) => {
    const { anchors, segments, fill } = d === shapes[index] ? regions[index] : project(d, plot);
    const active = selected?.id === d.id || pending === d;
    return <G key={d.id} testID={'drawing-' + d.id}>
      {fill && <Rect x={fill.left} y={fill.top} width={fill.right - fill.left} height={fill.bottom - fill.top}
        fill={c.accent} opacity={22 / 255} />}
      {segments.map(({ a, b, ratio }, i) => <G key={i}>
        <Line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={c.accent} strokeWidth={2} />
        {ratio && Math.abs(anchors[0].y - anchors[1].y) > 96 && <Label x={Math.min(a.x, b.x) + 2} y={a.y - 2} fill={c.accent}>{ratio}</Label>}
      </G>)}
      {d.kind === 'measure' && d.anchors.length === 2 && segments.map(({ a, b }, i) =>
        <Label key={'delta' + i} x={Math.min(plot.geometry.plotRight - 55, Math.max(55, (a.x + b.x) / 2))} y={Math.max(14, (a.y + b.y) / 2 - 12)} textAnchor="middle" fill={c.accent}>
          {measureText(d.anchors, props.formatPrice, props.formatMeasureDelta)}</Label>)}
      {active && anchors.map(({ x, y }, i) => <Circle key={i} testID={'handle-' + i}
        cx={x} cy={y} r={6} fill={c.walletCore} stroke={c.accent} strokeWidth={2} />)}
    </G>;
  });
  return { choices, list, hint, input, actions, done, content };
}
