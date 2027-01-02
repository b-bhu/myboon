import * as traceModule from './feed-trace';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInThisContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { StorySummary } from './feed.types';
import * as mosaic from './feed-mosaic';
import * as cache from './story-chart-cache';
import * as markers from './story-markers';
import * as stories from './feed-stories';
import { dropStaleMarketPrices } from './feed-section-cache';
import { FEED_TOKENS } from './feed-tokens';
import { storyKey, useStoryDiscovery } from './use-story-discovery';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const h = React.createElement, stamp = Date.UTC(2026, 10, 12, 12);
function row(i: number, copy = `Factory ${i} reopened.`): StorySummary {
  return { entityId: `entity-${i}`, storySlug: `site-${i}`, name: `Site ${i}`, selectedItemId: `note+${i}`,
    latestDevelopment: copy, eventCount: 90 + i, updatedAt: new Date(stamp).toISOString(), score: .99 - i / 100,
    imageUrl: null, imageKind: null, imageAttribution: null, markets: [] };
}
function priced(i: number) {
  return { ...row(i), markets: [{ rank: 1 as const, symbol: `xyz:S${i}`, displaySymbol: `S${i}`,
    displayName: `Stock ${i}`, price: 42, change24hPct: 3.25, asOf: new Date(stamp).toISOString() }] };
}
const batch = (n: number) => Array.from({ length: n }, (_, i) => row(i));
function load(file: string, imports: Record<string, unknown>) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
  const out: any = {};
  runInThisContext(`(function(exports,require,React){${js}\n})`, { filename: file })(out, (id: string) => {
    assert.ok(Object.hasOwn(imports, id), `Unexpected dependency ${id}`); return imports[id];
  }, React);
  return out;
}
const flat = (s: any): any => Array.isArray(s) ? Object.assign({}, ...s.map(flat)) : s || {};
const style = (n: ReactTestInstance) => flat(typeof n.props.style === 'function' ? n.props.style({ pressed: false }) : n.props.style);
const text = (n: ReactTestInstance | string): string => typeof n === 'string' ? n : n.children.map(text).join('');
const words = (s: string) => s.trim().replace(/\s+/gu, ' ');
const host = (root: ReactTestInstance, type: string) => root.findAll(n => n.type === (type as any));
const event = (fn: Function) => act(async () => { fn(); });
type Page = { stories: StorySummary[]; nextCursor: string | null; editionId?: string };
type Request = { cursor: string | null; signal: AbortSignal; resolve(p: Page): void; reject(e: Error): void };
function rig(ranked = true, width = 390) {
  const requests: Request[] = [], pushes: string[] = [], reads: string[] = [], offsets: number[] = [];
  const focus: number[] = [], mounted = new Map<number, string>();
  const read = (o?: { signal?: AbortSignal; cursor?: string | null }) => new Promise<Page>((resolve, reject) =>
    requests.push({ cursor: o?.cursor ?? null, signal: o!.signal!, resolve, reject }));
  let state!: ReturnType<typeof useStoryDiscovery>, view!: ReactTestRenderer, serial = 0;
  const dimensions = { width, fontScale: 1, height: 740, scale: 2 };
  function Pressable({ ref, ...p }: any) {
    const [tag] = React.useState(() => ++serial);
    React.useLayoutEffect(() => { mounted.set(tag, p.accessibilityLabel); return () => { mounted.delete(tag); }; }, [tag, p.accessibilityLabel]);
    React.useImperativeHandle(ref, () => ({ tag, focus: () => focus.push(tag) }), [tag]);
    return h('Pressable', { ...p, nativeTag: tag });
  }
  const listRef = { scrollToOffset: (o: any) => offsets.push(o.offset), scrollToIndex: (o: any) => offsets.push(o.index) };
  function FlatList(p: any) {
    React.useImperativeHandle(p.ref, () => listRef, []);
    return h('List', { ...p, ref: undefined }, p.ListHeaderComponent,
      p.data.length ? p.data.map((item: any, index: number) => h('Cell', { key: p.keyExtractor(item, index) },
        p.renderItem({ item, index }))) : p.ListEmptyComponent, p.ListFooterComponent);
  }
  const native = { FlatList, Pressable, Text: 'Text', View: 'View', ScrollView: 'ScrollView', ActivityIndicator: 'Spinner',
    useWindowDimensions: () => dimensions, StyleSheet: { create: (s: any) => s, flatten: flat,
      absoluteFillObject: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 } },
    findNodeHandle: (node: any) => node?.tag ?? null, AccessibilityInfo: { setAccessibilityFocus: (tag: number) => focus.push(tag) },
    Platform: { OS: 'ios', select: (o: any) => o.ios ?? o.default } };
  const api = { fetchStoryMarketCandles: async (s: string) => { reads.push('candles ' + s); return []; },
    fetchStoryDetail: async (s: string) => { reads.push('detail ' + s); return {}; },
    fetchStoryItem: async (s: string) => { reads.push('item ' + s); return {}; } };
  const gesture = () => ({ maxDistance() { return this; }, onBegin() { return this; }, onFinalize() { return this; }, onEnd(fn: Function) { return { end: fn }; } });
  const design = { FEED_TOKENS, monoFontFamily: () => 'monospace' };
  const common = { react: React, './feed-trace': traceModule, '@/lib/token-catalog-schedule': { requestCatalog: () => {} }, '../feed-trace': traceModule, 'react-native': native, 'expo-router': { useRouter: () => ({ push: (s: string) => pushes.push(s) }) },
    '@/components/MarketCredit': { MarketCreditScope: ({ children }: any) => children, MarketCreditSummary: () => null, MarketCredit: () => null } };
  const topic = load('./components/TopicMosaic.tsx', { ...common, '../stories.api': api, '../story-chart-cache': cache,
    '../story-markers': markers, '../feed-design': design, '../feed-stories': stories, '../feed-mosaic': mosaic,
    '../feed-section-cache': { dropStaleMarketPrices }, '../use-reduced-motion': { useReducedMotion: () => true },
    'react-native-gesture-handler': { Gesture: { Tap: gesture }, GestureDetector: 'GestureDetector' },
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView' }, runOnJS: (fn: any) => fn,
      useSharedValue: (value: any) => React.useRef({ value }).current, useAnimatedStyle: (fn: any) => fn() },
    'react-native-svg': { __esModule: true, default: 'Svg', Svg: 'Svg', Path: 'Path', G: 'G', Rect: 'Rect',
      Circle: 'Circle', Line: 'Line', Polygon: 'Polygon', Defs: 'Defs', LinearGradient: 'LinearGradient', Stop: 'Stop' } });
  const screen = load('./AllStoriesScreen.tsx', { ...common, './components/TopicMosaic': topic,
    './components/feed-section-state': { FeedSectionState: 'SectionState' }, './feed-mosaic': mosaic,
    './feed-section-cache': { dropStaleMarketPrices }, './feed-design': design,
    './use-story-discovery': { storyKey, useStoryDiscovery: (active: boolean, options: any) => {
      state = useStoryDiscovery(active, { ...options, read }); return state;
    } }, './use-story-data-preference': { useStoryDataPreference: () => false },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: () => undefined },
    '@react-navigation/native': { useIsFocused: () => true }, 'react-native-safe-area-context': { useSafeAreaInsets: () => ({}) } });
  const render = (active = true) => act(async () => {
    const element = h(screen.StoryMosaicList, { ranked, active });
    if (view) view.update(element); else view = create(element);
  });
  const list = () => host(view.root, 'List')[0]!.props;
  const buttons = () => host(view.root, 'Cell').flatMap(cell => cell.findAll(n => typeof n.type === 'string' && n.props.accessibilityRole === 'button'));
  const answer = (rows: StorySummary[], cursor: string | null = null, edition = 'edition-a') => act(async () => {
    assert.ok(requests.length); requests.at(-1)!.resolve({ stories: rows, nextCursor: cursor, editionId: ranked ? edition : undefined });
  });
  const layout = (w = dimensions.width, height = 220) => event(() => list().onLayout({ nativeEvent: { layout: { width: w, height } } }));
  const measure = (height: number) => event(() => list().onContentSizeChange(dimensions.width, height));
  const scroll = (y: number) => event(() => list().onScroll({ nativeEvent: { contentOffset: { y } } }));
  return { requests, pushes, reads, offsets, focus, mounted, dimensions, render, answer, layout, measure, scroll, buttons, list,
    get root() { return view.root; }, get state() { return state; }, get bands(): mosaic.RankedBand[] { return list().data; },
    fail: () => act(async () => { requests.at(-1)!.reject(new Error('offline')); }), close: () => act(async () => { view.unmount(); }) };
}
type Rig = ReturnType<typeof rig>;
function ancestors(node: ReactTestInstance, stop: ReactTestInstance) {
  const result: ReactTestInstance[] = [];
  for (let p = node.parent; p && p !== stop; p = p.parent) if (typeof p.type === 'string') result.push(p);
  return result;
}
function enabled(f: Rig, tile: ReactTestInstance) {
  assert.ok(f.buttons().includes(tile)); assert.equal(tile.props.accessibilityRole, 'button');
  assert.equal(tile.props.accessible, true); assert.ok(tile.props.accessibilityLabel?.trim());
  assert.notEqual(tile.props.focusable, false); assert.notEqual(tile.props.pointerEvents, 'box-none');
  for (const n of [tile, ...ancestors(tile, f.root)]) {
    const p = n.props;
    assert.ok(!p.disabled && !p.accessibilityState?.disabled && !p['aria-disabled']);
    assert.ok(!p.accessibilityElementsHidden && !p['aria-hidden'] && p.importantForAccessibility !== 'no-hide-descendants');
    assert.notEqual(p.pointerEvents, 'none'); assert.notEqual(style(n).display, 'none');
    if (n !== tile) assert.notEqual(p.pointerEvents, 'box-only');
  }
  assert.notEqual(tile.props.importantForAccessibility, 'no');
}
async function activate(f: Rig, tile: ReactTestInstance, accessibility = false) {
  enabled(f, tile);
  const callback = accessibility ? tile.props.onAccessibilityTap ?? tile.props.onPress : tile.props.onPress;
  assert.equal(typeof callback, 'function'); await event(callback);
}
function geometry(f: Rig) {
  const boxes: { x: number; y: number; w: number; h: number; id: string }[] = [];
  const cells = host(f.root, 'Cell'), width = f.dimensions.width - 2 * flat(f.list().contentContainerStyle).paddingHorizontal;
  assert.equal(cells.length, f.bands.length); let y = 0;
  for (const [index, cell] of cells.entries()) {
    const band = f.bands[index]!, tiles = host(cell, 'Pressable'), frame = host(cell, 'View')[0]!;
    const height = style(frame).height;
    assert.ok(height > 0); assert.equal(band.start, boxes.length); assert.equal(band.offset, y); assert.equal(band.length, height);
    assert.deepEqual(f.list().getItemLayout(f.bands, index), { index, length: height, offset: y });
    assert.equal(tiles.length, band.items.length); assert.equal(tiles.length, band.placements.length);
    for (const [i, tile] of tiles.entries()) {
      const wrapper = [tile, ...ancestors(tile, cell)].find(n => style(n).position === 'absolute');
      assert.ok(wrapper, 'tile needs a positioned native frame');
      const { left: x, top, width: w, height: h } = style(wrapper), slot = band.placements[i]!;
      assert.equal(slot.index, i); assert.deepEqual([x, top, w, h], [slot.left, slot.top, slot.width, slot.height]);
      assert.ok(w > 0 && h > 0 && x >= 0 && top >= 0 && x + w <= width + .01 && top + h <= height + .01);
      assert.ok(tile.props.accessibilityLabel.includes(band.items[i]!.name));
      const b = { x, y: y + top, w, h, id: storyKey(band.items[i]!) };
      for (const a of boxes) assert.ok(a.x + a.w <= b.x + .01 || b.x + b.w <= a.x + .01 || a.y + a.h <= b.y + .01 || b.y + b.h <= a.y + .01);
      boxes.push(b);
    }
    y += height;
  }
  return boxes;
}
function readable(tile: ReactTestInstance, box: { w: number; h: number }, scale: number) {
  const s = style(tile), pad = (axis: string) => 2 * ((s['padding' + axis] ?? s.padding ?? 0) + (s.borderWidth ?? 0));
  const width = box.w - pad('Horizontal'), height = box.h - pad('Vertical');
  assert.ok(width > 0 && height > 0); assert.ok(s.flex === 1 || s.flexGrow === 1 || s.height === '100%' || s.height === box.h);
  const lines = host(tile, 'Text').filter(n => !ancestors(n, tile).some(a => a.type === ('Text' as any)));
  let minimum = Math.max(0, lines.length - 1) * (s.rowGap ?? s.gap ?? 0);
  for (const line of lines) {
    const p = line.props, t = style(line), size = (t.fontSize ?? 14) * scale;
    assert.ok(!p.numberOfLines && p.allowFontScaling !== false && !p.adjustsFontSizeToFit && !(p.maxFontSizeMultiplier > 0 && p.maxFontSizeMultiplier < scale));
    assert.ok(t.height == null && t.maxHeight == null && t.position !== 'absolute');
    const available = Math.min(width, typeof t.width === 'number' ? t.width : width) - (t.marginLeft ?? 0) - (t.marginRight ?? 0);
    assert.ok(available >= size * 2); const content = words(text(line));
    const lowerBound = Math.max(1, Math.ceil(content.length * size * .32 / available));
    minimum += lowerBound * Math.max(size, (t.lineHeight ?? t.fontSize ?? 14) * scale) + (t.marginTop ?? 0) + (t.marginBottom ?? 0);
  }
  assert.ok(minimum <= height + 1, `insufficient text space ${height} for at least ${minimum}`);
}

test('Phone rows render a single decorative lead and follow caption weight on both sides', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: stamp });
  for (const width of [320, 390]) {
    const f = rig(true, width);
    try {
      const long = 'The regulator suspended all regional distribution permits pending an independent safety inspection.';
      const rows = [row(0), row(1, 'Orders fell.'), row(2, long), row(3, 'Sales rose.'), row(4, 'Costs fell.'), row(5)];
      await f.render(); await f.answer(rows, 'continue'); await f.layout();
      await event(f.list().onEndReached); await f.answer([row(6), row(7, long), row(8, 'Rates rose.')]);
      assert.equal(host(f.root, 'List').length, 1); assert.equal(host(f.root, 'ScrollView').length, 0);
      assert.ok(!f.list().horizontal && !f.list().ListHeaderComponent);
      const b = geometry(f); assert.deepEqual(b.map(a => a.id), batch(9).map(storyKey));
      for (const i of [0, 5, 6]) { assert.equal(b[i]!.x, 0); assert.ok(Math.abs(b[i]!.w - width + 32) < .1); }
      for (const i of [1, 3, 7]) { assert.equal(b[i]!.y, b[i + 1]!.y); assert.ok(b[i]!.x < b[i + 1]!.x); }
      assert.ok(b[2]!.w > b[1]!.w && b[7]!.w > b[8]!.w); assert.ok(Math.abs(b[3]!.w - b[4]!.w) <= 2);
      const fans = f.root.findAll(n => typeof n.type === 'string' && n.props.testID === 'story-paper-fan');
      assert.equal(fans.length, 1); assert.equal(fans[0]!.props.pointerEvents, 'none');
      assert.equal(fans[0]!.props.accessible, false); assert.ok(!fans[0]!.props.onPress);
      assert.ok(ancestors(fans[0]!, f.root).includes(f.buttons()[0]!));
    } finally { await f.close(); }
  }
});

test('Readable scaled frames preserve word boundaries and qualified amounts without borrowed copy', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: stamp }); const f = rig(true, 320);
  try {
    const first = 'U.S. lenders did not approve the $12.75 million loan.';
    const rows = [{ ...row(0, first + ' Negotiations resume tomorrow.'), name: 'Northern Cross Regional Infrastructure Financing Cooperative' },
      row(1, 'Dr. Lin raised the limit to 3.25 tonnes. A vote follows.'), row(2, '   '), priced(3)];
    await f.render(); await f.answer(rows); await f.layout(); const original = geometry(f);
    f.dimensions.fontScale = 2; await f.render(); const enlarged = geometry(f);
    assert.ok(enlarged[0]!.h > original[0]!.h);
    const expected = [first, 'Dr. Lin raised the limit to 3.25 tonnes.', '', rows[3]!.latestDevelopment];
    assert.equal(f.buttons().length, rows.length);
    for (const [i, button] of f.buttons().entries()) {
      const s = rows[i]!, blocks = host(button, 'Text').filter(n => !ancestors(n, button).some(a => a.type === ('Text' as any)));
      assert.deepEqual(blocks.map(n => words(text(n))).filter(Boolean), [s.name, expected[i]].filter(Boolean));
      assert.ok(button.props.accessibilityLabel.includes(s.name)); assert.ok(button.props.accessibilityLabel.includes(s.latestDevelopment.trim()));
      readable(button, enlarged[i]!, 2);
    }
    await event(f.list().onRefresh); await f.answer([row(0, 'Loans fell.'), ...rows.slice(1)], null, 'edition-b');
    const short = geometry(f); assert.ok(enlarged[0]!.h > short[0]!.h); assert.ok(enlarged[1]!.y > short[1]!.y);
  } finally { await f.close(); }
});

test('Scrolling stays local and a renamed companion regains its mounted focus target', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: stamp }); const f = rig();
  try {
    const rows = batch(16); rows[2] = { ...priced(2), storySlug: 'east wing', latestDevelopment: 'Sales rose. Guidance held.' };
    rows[1] = { ...row(1), selectedItemId: undefined };
    await f.render(); await f.answer(rows); await f.layout(390, 120); await f.measure(10000);
    const before = geometry(f); assert.equal(f.buttons().length, rows.length);
    const button = f.buttons()[2]!; enabled(f, button); assert.ok(button.props.accessibilityLabel.includes('Sales rose. Guidance held.'));
    await event(f.list().onScrollBeginDrag); await f.scroll(before[2]!.y + 11);
    assert.deepEqual(f.pushes, []); assert.ok(!f.state.opened.current);
    await activate(f, f.buttons()[2]!); assert.deepEqual(f.pushes, ['/story/east%20wing?market=xyz%3AS2&itemId=note%2B2']);
    assert.equal(f.state.opened.current, 'entity-2'); const prior = f.offsets.length;
    await f.render(false); await f.render(true); assert.equal(f.requests.length, 2);
    const reordered = rows.slice(); reordered[2] = rows[7]!; reordered[7] = { ...rows[2]!, storySlug: 'new-east' };
    await f.answer(reordered, null, 'edition-b'); await f.measure(10000); await f.measure(10001);
    const after = geometry(f); assert.equal(after[7]!.id, 'entity-2'); assert.deepEqual(f.offsets.slice(prior), [after[7]!.y + 11]);
    const target = f.buttons()[7]!; enabled(f, target); assert.deepEqual(f.focus, [target.props.nativeTag]);
    assert.equal(f.mounted.get(f.focus[0]!), target.props.accessibilityLabel);
    assert.ok(target.props.accessibilityLabel.includes(rows[2]!.name)); assert.ok(target.props.accessibilityLabel.includes(rows[2]!.latestDevelopment));
    await activate(f, f.buttons()[1]!, true);
    assert.deepEqual(f.pushes, ['/story/east%20wing?market=xyz%3AS2&itemId=note%2B2', '/story/site-1']);
    assert.equal(f.state.opened.current, 'entity-1');
  } finally { await f.close(); }
});

test('Failed continuation leaves live tiles and refresh restores the anchor before rotation', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: stamp }); const f = rig();
  try {
    const rows = batch(14), cursor = 'a+b/=';
    await f.render(); await f.answer(rows.slice(0, 6), cursor); await f.layout(390, 100);
    const frozen = geometry(f); await event(f.list().onEndReached); await f.fail();
    await activate(f, f.buttons()[4]!); assert.deepEqual(f.pushes, ['/story/site-4?itemId=note%2B4']);
    assert.equal(f.state.opened.current, 'entity-4');
    for (let i = 0; i < 2; i++) {
      assert.deepEqual(geometry(f), frozen); assert.equal(f.state.failed, 'tail'); assert.equal(f.buttons().length, 6);
      for (const tile of f.buttons()) enabled(f, tile);
      const retry = host(f.root, 'SectionState').find(n => n.props.title === 'More stories unavailable');
      assert.ok(retry); assert.equal(typeof retry.props.onRetry, 'function'); await event(retry.props.onRetry); if (i === 0) await f.fail();
    }
    assert.deepEqual(f.requests.map(r => r.cursor), [null, cursor, cursor, cursor]);
    await f.answer([{ ...rows[5]!, storySlug: 'alias' }, ...rows.slice(6)], 'last');
    const appended = geometry(f); assert.deepEqual(appended.slice(0, 6), frozen);
    assert.deepEqual(appended.map(b => b.id), rows.map(storyKey)); assert.deepEqual(f.state.pageEnds, [6, 14]);
    await f.measure(10000); await event(f.list().onScrollBeginDrag); await f.scroll(appended[3]!.y + 9);
    await event(f.list().onEndReached); const stale = f.requests.at(-1)!; await event(f.list().onRefresh);
    assert.equal(stale.signal.aborted, true); await f.fail(); assert.deepEqual(geometry(f), appended);
    const retry = host(f.root, 'SectionState').find(n => n.props.title === 'Stories unavailable'); assert.ok(retry);
    await event(retry.props.onRetry); const fresh = [row(30), row(31), ...rows], prior = f.offsets.length;
    await f.answer(fresh, null, 'edition-b'); await f.measure(10000);
    const refreshed = geometry(f), restored = refreshed.find(b => b.id === 'entity-3')!.y + 9;
    assert.deepEqual(f.offsets.slice(prior), [restored]); assert.deepEqual(refreshed.map(b => b.id), fresh.map(storyKey));
    await act(async () => { stale.resolve({ stories: [row(99)], nextCursor: null, editionId: 'edition-a' }); });
    assert.deepEqual(geometry(f), refreshed); assert.deepEqual(f.offsets.slice(prior), [restored]);
    const count = f.offsets.length; f.dimensions.width = 560; await f.render(); await f.layout(560, 100); await f.measure(10000);
    const rotated = geometry(f); assert.deepEqual(rotated.map(b => b.id), fresh.map(storyKey));
    const required = rotated.find(b => b.id === 'entity-3')!.y + 9;
    assert.deepEqual(f.offsets.slice(count), required === restored && f.offsets.length === count ? [] : [required]);
    assert.ok(Math.abs(frozen[5]!.w - 358) < .1);
  } finally { await f.close(); }
});

test('Ranked exposure performs no tile reads while legacy leads retain their market behavior', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: stamp }); const current = rig(), legacy = rig(false);
  try {
    const rows = Array.from({ length: 10 }, (_, i) => priced(i));
    await current.render(); await current.answer(rows); await current.layout(390, 600); await current.scroll(40);
    await current.render(false); await current.render(true); await current.layout(390, 600);
    await legacy.render(); await legacy.answer(rows);
    assert.deepEqual(legacy.reads.slice().sort(), ['candles xyz:S0', 'candles xyz:S1']);
    assert.equal(legacy.buttons().length, 10); assert.match(legacy.buttons()[0]!.props.accessibilityLabel, /Related market/);
    await activate(legacy, legacy.buttons()[0]!, true); assert.deepEqual(legacy.pushes, ['/story/site-0?market=xyz%3AS0']);
    assert.deepEqual(current.reads, []); assert.equal(current.requests.length, 1);
    for (const tile of current.buttons()) assert.doesNotMatch(text(tile), /24h|3\.25%|updates/);
  } finally { await current.close(); await legacy.close(); }
  assert.equal(current.mounted.size, 0); assert.equal(legacy.mounted.size, 0);
});

test('a prior append failure does not consume focus before a detail return refresh finishes', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: stamp });
  const f = rig();
  try {
    const rows = batch(10);
    await f.render();
    await f.answer(rows, 'next-page');
    await f.layout(390, 120);
    await f.measure(10000);
    await event(f.list().onEndReached);
    await f.fail();
    assert.equal(f.state.failed, 'tail');
    await f.scroll(geometry(f)[2]!.y + 8);
    await activate(f, f.buttons()[2]!);
    await f.render(false);
    await f.render(true);
    assert.deepEqual(f.focus, []);
    assert.equal(f.requests.at(-1)?.cursor, null);
    const reordered = rows.slice();
    reordered[2] = rows[7]!;
    reordered[7] = rows[2]!;
    await f.answer(reordered, null, 'edition-b');
    assert.equal(f.offsets.at(-1), geometry(f)[7]!.y + 8);
    assert.deepEqual(f.focus, [f.buttons()[7]!.props.nativeTag]);
  } finally { await f.close(); }
});
