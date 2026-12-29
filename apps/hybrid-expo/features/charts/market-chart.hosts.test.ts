import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { act } from 'react-test-renderer';
import { tokens } from '@/theme/tokens';
import { Disk, key, record } from './market-chart.preference-fixture';
import { sessionFor } from './market-chart.preference-store';
import { compile, base, charts, clock, drainTimers, lifecycle, mount, mountPreview, preferences,
  PriceChartPlot, recognize, setReduced, tapDrawing, timers, type Mounted } from './price-chart.harness';

test('MC1520-08 installed AsyncStorage JS against a callback bridge handles null, strings and rejection', async () => {
  const local = createRequire(import.meta.url);
  const pkg = '@react-native-async-storage/async-storage';
  const root = pathToFileURL(local.resolve(pkg + '/package.json'));
  const bytes = new Map<string, string>();
  type Done = (errors?: { message: string }[], rows?: unknown[]) => void;
  let full = false;
  const modules: Record<string, unknown> = {
    './RCTAsyncStorage': { default: {
      multiGet(keys: string[], done: Done) { done(undefined, keys.map(key => [key, bytes.get(key) ?? null])); },
      multiSet([[key, value]]: string[][], done: Done) {
        if (full) return done([{ message: 'quota' }]);
        bytes.set(key, value);
        done();
      },
      multiRemove([key]: string[], done: Done) {
        if (full) return done([{ message: 'failed removal' }]);
        bytes.delete(key);
        done();
      },
    } },
  };
  function load(path: string) {
    const exports = {};
    runInNewContext(compile(path), { exports, setImmediate, require: (id: string) => modules[id] });
    return exports;
  }
  modules['./helpers'] = load(new URL('./src/helpers.ts', root).href);
  modules[pkg] = load(new URL('./src/AsyncStorage.native.ts', root).href);
  const { chartStorage } = load('./market-chart.preference-native.ts') as typeof import('./market-chart.preference-native');
  assert.equal(await chartStorage.getItem('a'), null);
  await chartStorage.setItem('a', 'value');
  assert.equal(await chartStorage.getItem('a'), 'value');
  full = true;
  await assert.rejects(chartStorage.setItem('a', 'lost'), /quota/);
  await assert.rejects(chartStorage.removeItem('a'), /failed removal/);
  full = false;
  await chartStorage.removeItem('a');
  assert.equal(await chartStorage.getItem('a'), null);
  const user = key('user', 'A');
  for (const raw of [null, '', '{', record({ mode: 'line' })]) {
    if (raw !== null) await chartStorage.setItem(user, raw);
    assert.equal(await chartStorage.getItem(user), raw);
    const slot = sessionFor(chartStorage, 'A').slot('user', user);
    let detach!: () => void;
    await new Promise<void>(resolve => {
      detach = slot.subscribe(() => { if (slot.snapshot.status !== 'hydrating') resolve(); });
    });
    if (raw === '' || raw === '{') {
      assert.equal(slot.snapshot.status, 'degraded');
      slot.commit(fields => ({ ...fields, mode: 'line' }));
      slot.flush();
      assert.equal(slot.writing, undefined);
      assert.equal(bytes.get(user), raw);
      await slot.reset();
      assert.equal(bytes.has(user), false);
      assert.equal(slot.snapshot.status, 'ready');
    } else {
      assert.equal(slot.snapshot.status, 'ready');
      assert.equal(slot.snapshot.fields.mode, raw === null ? undefined : 'line');
    }
    detach();
  }
});

const venue = key('venue', 'A', 'venue-02');
const pool = key('instrument', 'A', 'venue-02', 'pool-71');
const panels = (app: Mounted) => app.nodes('View').filter(n => n.props.accessibilityLabel === 'Resize lower panel');
const sizes = (app: Mounted) => panels(app).map(n => n.props.accessibilityValue.now);
const plots = (app: Mounted) => app.tree.root.findAllByType(PriceChartPlot);
async function liquidity(disk: Disk, enabled = true) {
  const app = await mountPreview(timers, null, disk);
  await app.press('Liquidity');
  if (enabled) await app.press('Save preferences');
  await app.layout(390);
  return app;
}
async function dragSplit(app: Mounted, disk: Disk) {
  const before = disk.count('set');
  const drag = recognize(app.events(3, 0), { x: 0, y: 0 });
  await act(async () => { drag.move(0, -30); });
  assert.deepEqual(drag.trace, ['begin', 'activate', 'update']);
  assert.equal(disk.count('set'), before);
  await act(async () => drag.finish({ translationY: -30 }));
  assert.equal(sizes(app)[0], 166);
}
async function trendline(app: Mounted, disk: Disk) {
  const before = disk.count('set');
  await app.press('Drawing');
  await app.press('Trendline');
  await tapDrawing(app, 55, 75);
  assert.equal(disk.count('set'), before);
  await tapDrawing(app, 145, 145);
  const result = app.plot().drawings!.find(d => d.kind === 'trendline')!;
  assert.equal(result.anchors.length, 2);
  const committed = disk.count('set');
  await app.press('Done');
  assert.equal(disk.count('set'), committed);
  return JSON.stringify(result);
}
async function change(app: Mounted, from: string, to: string) {
  await app.press('Interval ' + from);
  await app.press(to);
}

test('MC1520-01/09 disabled preview draws, resizes and backgrounds without any storage calls', async () => {
  const disk = new Disk();
  const app = await liquidity(disk, false);
  await dragSplit(app, disk);
  await app.press('Sample tools');
  await trendline(app, disk);
  await app.press('Auto interval');
  await act(async () => lifecycle.forEach(fn => fn('background')));
  await app.close();
  assert.deepEqual(disk.calls, []);
});

test('MC1520-03/08 Price pending account read, successful choice only, failed restoration and explicit retry', async () => {
  const disk = new Disk();
  const user = key('user', 'A');
  const price = key('venue', 'A', 'phoenix-test');
  disk.bytes.set(user, record({ auto: true }));
  const old = disk.delay('get', user);
  const app = await mountPreview(timers, null, disk);
  await app.press('Save preferences');
  await app.layout(390);
  await app.press('Show line');
  await app.press('Account A');
  await app.layout(390);
  assert.equal(app.plot().mode, 'candles');
  assert.equal(app.plot().autoIntervalIds, undefined);
  await app.press('Account B');
  await app.layout(390);
  await act(async () => old.release());
  assert.equal(app.plot().mode, 'line');
  assert.ok(app.plot().autoIntervalIds?.length);
  await app.press('Fail next');
  await change(app, '5m', '15m');
  await drainTimers();
  assert.equal(app.plot().activeIntervalId, '5m');
  assert.equal(disk.bytes.has(price), false);
  await app.press('Retry interval');
  await drainTimers();
  assert.equal(app.plot().activeIntervalId, '15m');
  assert.equal(disk.bytes.get(price), record({ interval: '15m' }));
  await app.press('Reset chart');
  await drainTimers();
  assert.equal(disk.count('set', price), 1);
  await app.close();

  const fresh = disk.restart();
  const read = fresh.delay('get', price);
  const restored = await mountPreview(timers, null, fresh);
  await restored.press('Save preferences');
  await restored.layout(390);
  await restored.press('Wrong series next');
  await act(async () => read.release());
  assert.equal(clock.size, 1);
  await drainTimers();
  assert.equal(restored.plot().activeIntervalId, '5m');
  assert.match(restored.plot().seriesKey, /:5m$/);
  await restored.press('Correct');
  await restored.press('Append');
  assert.equal(clock.size, 0);
  await restored.press('Retry interval');
  await drainTimers();
  assert.equal(restored.plot().activeIntervalId, '15m');
  assert.match(restored.plot().seriesKey, /:15m$/);
  assert.equal(fresh.count('set'), 0);
  await restored.close();
});

test('MC1520-04/09/10 Expo Liquidity drawing, pan, history, resize, interval, late A data and stale preference after A/B/A', async t => {
  const disk = new Disk();
  disk.bytes.set(pool, record({ drawings: [{ id: 'old', kind: 'trendline',
    anchors: [{ timeMs: 0, value: 0 }, { timeMs: 1, value: 100 }] }] }));
  disk.bytes.set(venue, record({ visibility: { 'range-high': false }, layouts: { panel: 154 } }));
  const old = disk.delay('get', pool);
  const app = await liquidity(disk);
  await app.press('Sample tools');
  const shape = await trendline(app, disk);
  assert.equal(disk.count('set'), 0);
  const before = app.summaries()[0];
  await act(async () => {
    const point = { x: 25, y: 240 };
    const hold = app.events(0, 0);
    hold.onBegin(point);
    const pan = recognize(app.events(0, 1), point);
    hold.onTouchesMove({ allTouches: [{ x: 67, y: 240 }] });
    const last = pan.move(42, 0);
    assert.deepEqual(pan.trace, ['begin', 'activate', 'update']);
    pan.finish(last);
    hold.onFinalize();
  });
  assert.notEqual(app.summaries()[0], before);
  await app.press('View history');
  await drainTimers();
  assert.ok(app.plot().series.data.length > 500);
  await app.layout(320);
  await app.layout(430);
  await change(app, '5m', '15m');
  await drainTimers();
  assert.equal(app.plot().activeIntervalId, '15m');
  await change(app, '15m', '30m');
  const late = [...clock.values()][0];
  await app.press('Pool B');
  await app.layout(390);
  await act(async () => late());
  await drainTimers();
  assert.equal(app.plot().marketKey, 'venue-02:pool-72');
  assert.equal(app.plot().drawings!.length, 0);
  assert.equal(app.plot().activeIntervalId, '15m');
  await app.press('Pool A');
  await app.layout(390);
  await act(async () => old.release());
  await drainTimers();
  assert.equal(app.plot().seriesKey, 'venue-02:pool-71:15m');
  assert.equal(JSON.stringify(app.plot().drawings![0]), shape);
  assert.equal(app.plot().levelVisibility!['range-high'], false);
  assert.deepEqual(sizes(app), [154]);
  assert.equal(disk.count('set', pool), 1);
  assert.equal(disk.bytes.get(pool), record({ drawings: [JSON.parse(shape)] }));
  assert.equal(disk.count('set', venue), 1);
  await app.close();
  const restart = disk.restart();
  const fresh = await liquidity(restart);
  await drainTimers();
  assert.equal(JSON.stringify(fresh.plot().drawings![0]), shape);
  assert.equal(fresh.plot().activeIntervalId, '15m');
  assert.equal(restart.count('set'), 0);
  t.diagnostic(JSON.stringify({ shape, series: fresh.plot().seriesKey, reads: disk.count('get'), writes: disk.count('set'),
    levels: fresh.plot().levelVisibility, split: sizes(fresh) }));
  await fresh.close();
});

test('MC1520-05/06/10 chart reset cancels only its own interval restoration on either side of the venue read', async () => {
  for (const [market, venueId] of [['Price', 'phoenix-test'], ['Liquidity', 'venue-02'], ['Prediction', 'venue-03']]) {
    for (const resetFirst of [true, false]) {
      const disk = new Disk();
      const venueKey = key('venue', 'A', venueId);
      const saved = record({ interval: '30m', layouts: { panel: 166 } });
      disk.bytes.set(venueKey, saved);
      const read = disk.delay('get', venueKey);
      const app = await mountPreview(timers, null, disk);
      await app.press(market);
      await app.press('Save preferences');
      await app.press('Two charts');
      await app.layout(390);
      await app.press('Zoom in');
      if (!resetFirst) await act(async () => read.release());
      await app.press('Reset chart');
      if (resetFirst) await act(async () => read.release());
      assert.equal(disk.count('get', venueKey), 1);
      assert.deepEqual(plots(app).map(p => p.props.pendingInterval?.targetId), [undefined, '30m']);
      await drainTimers();
      const intervals = () => plots(app).map(p => p.props.activeIntervalId);
      assert.deepEqual(intervals(), ['5m', '30m']);
      assert.deepEqual(sizes(app), [166, 166]);
      assert.equal(disk.count('set'), 0);
      assert.equal(disk.bytes.get(venueKey), saved);

      // A later explicit choice on the peer must still reach the reset chart.
      await change(app, '30m', '15m');
      await drainTimers();
      await drainTimers();
      assert.deepEqual(intervals(), ['15m', '15m']);
      assert.equal(disk.count('set', venueKey), 1);
      assert.equal(clock.size, 0);
      await app.close();
    }
  }
});

test('MC1520-05/10 offscreen venue reads wait for both focus and foreground without reviving reset work', async () => {
  for (const [market, venueId] of [['Price', 'phoenix-test'], ['Liquidity', 'venue-02'], ['Prediction', 'venue-03']]) {
    for (const order of ['blur', 'background', 'reset', 'read first']) {
      const disk = new Disk();
      const venueKey = key('venue', 'A', venueId);
      const saved = record({ interval: '30m', layouts: { panel: 166 } });
      disk.bytes.set(venueKey, saved);
      const read = disk.delay('get', venueKey);
      const listeners = new Map<string, Set<() => void>>();
      let focused = true;
      const app = await mountPreview(timers, {
        isFocused: () => focused,
        addListener(name, fn) {
          const handlers = listeners.get(name) ?? new Set();
          listeners.set(name, handlers);
          handlers.add(fn);
          return () => handlers.delete(fn);
        },
      }, disk);
      const focus = (value: boolean) => act(async () => {
        focused = value;
        listeners.get(value ? 'focus' : 'blur')!.forEach(fn => fn());
      });
      const foreground = (value: boolean) => act(async () => {
        lifecycle.forEach(fn => fn(value ? 'active' : 'background'));
      });
      await app.press(market);
      await app.press('Save preferences');
      await app.layout(390);
      if (order === 'reset') {
        await app.press('Zoom in');
        await app.press('Reset chart');
      }
      if (order === 'read first') {
        await act(async () => read.release());
        assert.equal(app.plot().pendingInterval?.targetId, '30m');
      }
      const [first, second] = order === 'background' ? [foreground, focus] : [focus, foreground];
      await first(false);
      if (order !== 'read first') await act(async () => read.release());
      assert.equal(app.plot().pendingInterval, null);
      assert.equal(clock.size, 0);
      assert.deepEqual(sizes(app), [166]);
      await second(false);
      await first(true);
      assert.equal(clock.size, 0);
      assert.equal(app.plot().activeIntervalId, '5m');
      await second(true);
      await drainTimers();
      const expected = order === 'reset' || order === 'read first' ? '5m' : '30m';
      assert.equal(app.plot().activeIntervalId, expected);
      assert.equal(disk.bytes.get(venueKey), saved);
      assert.equal(disk.count('set'), 0);
      await change(app, expected, '15m');
      await drainTimers();
      assert.equal(app.plot().activeIntervalId, '15m');
      assert.equal(disk.count('set', venueKey), 1);
      await app.close();
      assert.equal(listeners.get('focus')!.size + listeners.get('blur')!.size, 0);
    }
  }
});

test('MC1520-05/06 paired split restoration preserves viewport, children and newer study and height', async () => {
  for (const edit of [false, true]) {
    const disk = new Disk();
    disk.bytes.set(venue, record({ layouts: { panel: 188 }, studies: [], visibility: { 'range-low': false } }));
    const read = disk.delay('get', venue);
    const app = await liquidity(disk);
    await app.press('Two charts');
    await app.layout(390);
    await app.press('Zoom in');
    const first = plots(app)[0];
    const children = app.nodes('Scroll').filter(n => n.props.style?.backgroundColor === tokens.colors.ground);
    const summaries = app.summaries();
    assert.notEqual(summaries[0], summaries[1]);
    if (edit) {
      await dragSplit(app, disk);
      await app.press('Sample tools');
      await app.press('Indicators');
      await app.press('SMA');
      await app.press('Close');
    }
    await act(async () => read.release());
    const height = edit ? 166 : 188;
    assert.deepEqual(sizes(app), [height, height]);
    assert.equal(first, plots(app)[0]);
    assert.equal(children.length, 2);
    for (const child of children) assert.ok(app.nodes('Scroll').includes(child));
    assert.deepEqual(app.summaries(), summaries);
    for (const plot of plots(app)) {
      assert.equal(plot.props.levelVisibility['range-low'], false);
      assert.equal(plot.props.studies.some((s: { id: string }) => s.id === 'sma'), edit);
    }
    assert.equal(clock.size, 0);
    assert.equal(disk.count('get', venue), 1);
    assert.equal(disk.count('set', venue), edit ? 1 : 0);
    await app.close();
  }
});

test('MC1520-05/QA controlled split rejection, resize clamp, zero recovery and disabled handle', async () => {
  let mounts = 0;
  const commits: number[] = [];
  function Child() {
    React.useEffect(() => { mounts++; }, []);
    return null;
  }
  const render = (height: number, panelHeight: number, disabled = false) => React.createElement(charts.MarketChartSplit, {
    height, panelHeight, disabled, chart: () => React.createElement(Child), lower: React.createElement(Child),
    onCommit: value => commits.push(value),
  });
  const app = await mount(render(600, 150));
  await app.access(0, 'increment');
  assert.deepEqual(sizes(app), [150]);
  await app.update(render(0, 200));
  await app.update(render(400, 200));
  assert.deepEqual(sizes(app), [92]);
  await app.update(render(600, 200));
  assert.deepEqual(sizes(app), [200]);
  await app.update(render(600, 200, true));
  assert.deepEqual(sizes(app), []);
  assert.deepEqual(commits, [174]);
  assert.equal(mounts, 2);
  await app.close();
});

test('MC1520-07/08/QA recovery choices announce failure, reset and sign-out cleanup', async () => {
  const disk = new Disk();
  const user = key('user', 'A');
  const read = disk.delay('get', user);
  const app = await liquidity(disk);
  const retry = () => app.buttons('Retry user')[0].props;
  assert.equal(retry().accessibilityState.busy, true);
  assert.equal(retry().disabled, true);
  await act(async () => read.fail());
  assert.equal(retry().disabled, false);
  await app.press('Retry user');
  await app.press('Auto interval');
  await app.press('Reset user');
  assert.equal(disk.bytes.has(user), false);
  await app.press('Auto interval');
  const failed = disk.delay('remove', user);
  await app.press('Sign out');
  assert.equal(disk.count('remove', venue), 0);
  assert.equal(disk.count('remove', pool), 0);
  await act(async () => failed.fail());
  assert.equal(app.buttons('Retry sign-out').length, 1);
  await app.press('Retry sign-out');
  assert.equal(disk.bytes.size, 0);
  assert.equal(app.buttons('Retry sign-out').length, 0);
  await app.close();
});

test('MC1520-09/10/QA Price and Prediction, venue switch, local injected records, layout and recovery roles', async () => {
  setReduced(true);
  const disk = new Disk();
  const app = await mountPreview(timers, null, disk);
  await app.press('Save preferences');
  await app.layout(390);
  assert.equal(app.plot().levels?.length, 0);
  await app.press('Position levels');
  assert.equal(app.plot().levels?.map(l => l.label).join(','), 'Entry,TP,SL,Liquidation');
  await app.access(0, 'activate');
  await app.press('Correct');
  await app.access(0, 'clear');
  await app.press('Append');
  await app.press('View history');
  await drainTimers();
  await app.press('Reset chart');
  await app.press('Sample tools');
  for (const label of ['Sample marker', 'Sample reference']) {
    if (!app.buttons(label).length) await app.press('More chart actions');
    await app.press(label);
  }
  assert.equal(disk.count('set'), 0);
  await trendline(app, disk);
  await app.press('Indicators');
  await app.press('SMA');
  await app.press('Close');
  assert.doesNotMatch([...disk.bytes.values()].join(''), /marker|reference|Entry|Liquidation|position|quote|selected/);
  await app.press('Phoenix');
  assert.equal(app.plot().drawings!.length, 0);
  assert.equal(app.plot().studies!.length, 1);
  await app.press('Pacifica');
  await app.press('SOL-PERP');
  assert.equal(app.plot().drawings!.length, 0);
  assert.equal(app.plot().studies!.length, 2);
  await app.press('BTC-PERP');
  assert.equal(app.plot().drawings!.length, 1);
  await app.press('Prediction');
  await app.layout(390);
  await app.press('Sample tools');
  assert.equal(app.plot().levels![0].label, 'Even');
  assert.equal(app.plot().series.kind, 'points');
  await app.access(0, 'activate');
  assert.ok(app.nodes('Text').some(n => n.props.children === '100.0%'));
  await app.access(0, 'previous');
  assert.ok(app.nodes('Text').some(n => n.props.children === '0.0%'));
  await app.access(0, 'clear');
  await app.press('Indicators');
  for (const label of ['Volume', 'ATR', 'Supertrend', 'VWAP']) assert.equal(app.buttons(label).length, 0);
  await app.press('Close');
  const writes = disk.count('set');
  for (const label of ['Show panel', 'Bare plot']) {
    if (label === 'Bare plot') await app.press(label);
    for (const width of [320, 375, 390, 430, 780, 0, 390]) {
      await app.layout(width);
      if (width) assert.equal(app.summaries().length, 1);
    }
  }
  const buttons = app.nodes('Button').filter(n => /^(Retry|Reset) (user|instrument|venue)$/.test(n.props.accessibilityLabel));
  assert.deepEqual(buttons.map(n => n.props.accessibilityLabel), ['Retry user','Reset user','Retry venue','Reset venue','Retry instrument','Reset instrument']);
  for (const button of buttons) {
    assert.ok(button.props.style[0].minWidth >= 48 && button.props.style[0].minHeight >= 48);
    assert.equal(button.props.style[0].backgroundColor, tokens.colors.backgroundDark);
  }
  const reset = app.buttons('Reset venue')[0];
  await act(async () => reset.props.onFocus());
  assert.equal(reset.props.style[2].borderColor, tokens.colors.accent);
  assert.equal(disk.count('set'), writes);
  await app.close();
});

test('MC1520-OPS two subscribers across 15 synthetic venues share reads and fully detach', async t => {
  const disk = new Disk();
  const start = performance.now();
  const hydrated = new Map<string, number>();
  const initial = lifecycle.size;
  function Host({ venue }: { venue: string }) {
    const { values, status } = preferences.useMarketChartPreferences({ enabled: true, storage: disk, user: 'A', venue,
      instrument: 'SOL:USD', capabilities: { mode: true } });
    React.useEffect(() => {
      if (Object.values(status).every(value => value === 'ready')) hydrated.set(venue, performance.now());
    }, [status.user, status.venue, status.instrument, venue]);
    return React.createElement(charts.MarketChart, { ...base, preset: 'v2', mode: values.mode ?? 'candles' });
  }
  const pair = (venue: string) => React.createElement('Pair', null, ...[0, 1].map(i => React.createElement(Host, { key: i, venue })));
  const latency: number[] = [];
  for (let i = 0; i < 15; i++) {
    const began = performance.now();
    const app = await mount(pair('venue-' + i));
    assert.ok(hydrated.has('venue-' + i));
    latency.push(hydrated.get('venue-' + i)! - began);
    await app.layout(390);
    assert.equal(app.summaries().length, 2);
    await app.update(pair('venue-' + i));
    await app.close();
    assert.equal(sessionFor(disk, 'A').slots.size, 0);
    assert.equal(lifecycle.size, initial);
  }
  assert.equal(disk.count('get'), 46);
  assert.equal(disk.count('set') + disk.count('remove'), 0);
  t.diagnostic(JSON.stringify({ reads: disk.calls.length, writes: 0, subscribers: 0, mountToReadyMs: latency, totalMountAndHydrationMs: performance.now() - start }));
});

test('MC1520-05/06/07/10 peer interval supersession, reset, disable and explicit choice priority', async () => {
  for (const order of ['settled', 'old first', 'old last', 'return', 'reset', 'disable', 'explicit', 'explicit first'] as const) {
    const disk = new Disk();
    const app = await liquidity(disk);
    const intervals = app.plot().intervals;
    let peer!: ReturnType<typeof preferences.useMarketChartPreferences>;
    function Peer() {
      peer = preferences.useMarketChartPreferences({
        storage: disk, enabled: true, user: 'A', venue: 'venue-02',
        capabilities: { intervals },
      });
      return null;
    }
    const observer = await mount(React.createElement(Peer));
    const prefer = (interval: string) => act(async () => peer.commit({ interval }));
    if (order === 'explicit first') await change(app, '5m', '1h');
    await prefer('15m');
    assert.equal(clock.size, 1);
    const [first] = clock.values();
    if (order === 'settled') await act(async () => first());
    if (order === 'explicit') await change(app, '5m', '1h');
    if (order === 'reset') await act(async () => { await peer.reset('venue'); });
    else if (order === 'disable') await app.press('Save preferences');
    else await prefer(order === 'return' ? '5m' : '30m');
    const expected = order.startsWith('explicit') ? '1h' :
      ['return', 'reset', 'disable'].includes(order) ? '5m' : '30m';
    if (order !== 'old last' && order !== 'settled') await act(async () => first());
    await drainTimers();
    if (order === 'old last') await act(async () => first());
    assert.equal(app.plot().activeIntervalId, expected, order);
    assert.equal(app.plot().seriesKey, 'venue-02:pool-71:' + expected, order);
    const saved = order === 'disable' ? '15m' : order === 'reset' ? undefined : expected;
    assert.equal(peer.values.interval, saved, order);
    assert.equal(JSON.parse(disk.bytes.get(venue) ?? '{}').interval, saved, order);
    assert.equal(clock.size, 0);
    await observer.close();
    await app.close();
  }
});

test('MC1520-05/06/10 Price automatic pinch yields to newer peer preference across reply orders', async () => {
  for (const order of ['uninterrupted', 'old first', 'old last', 'return', 'cancel', 'reset', 'peer reset', 'explicit']) {
    const disk = new Disk();
    const app = await mountPreview(timers, null, disk);
    await app.press('Save preferences');
    await app.layout(390);
    await app.press('Auto interval');
    const intervals = app.plot().intervals;
    const venueKey = key('venue', 'A', 'phoenix-test');
    let peer!: ReturnType<typeof preferences.useMarketChartPreferences>;
    function Peer() {
      peer = preferences.useMarketChartPreferences({
        enabled: true, storage: disk, user: 'A', venue: 'phoenix-test', capabilities: { intervals },
      });
      return null;
    }
    const observer = await mount(React.createElement(Peer));
    const pinch = recognize(app.events(0, 2), { x: 130, y: 50 });
    await act(async () => { pinch.pinch(7, 130); pinch.finish({}); });
    assert.deepEqual(pinch.trace, ['begin', 'activate', 'update', 'end']);
    assert.equal(app.plot().pendingInterval?.targetId, '1m');
    assert.equal(clock.size, 1);
    const [late] = clock.values();
    if (order === 'uninterrupted') {
      await act(async () => late());
      assert.equal(app.plot().activeIntervalId, '1m');
      assert.equal(disk.count('set', venueKey), 0);
    }
    if (order === 'explicit') await change(app, '5m', '1h');
    const interval = order === 'return' ? '5m' : '30m';
    await act(async () => peer.commit({ interval }));
    if (order === 'cancel') await app.press('Cancel request');
    if (order === 'reset') await app.press('Reset chart');
    if (order === 'peer reset') await act(async () => { await peer.reset('venue'); });
    if (order !== 'old last' && order !== 'uninterrupted') await act(async () => late());
    await drainTimers();
    if (order === 'old last') await act(async () => late());
    const saved = order === 'explicit' ? '1h' : order === 'peer reset' ? undefined : interval;
    const accepted = ['cancel', 'reset', 'peer reset'].includes(order) ? '5m' : saved;
    assert.equal(app.plot().activeIntervalId, accepted, order);
    assert.equal(app.plot().seriesKey, app.plot().marketKey + ':' + accepted, order);
    assert.equal(peer.values.interval, saved, order);
    assert.equal(JSON.parse(disk.bytes.get(venueKey) ?? '{}').interval, saved, order);
    assert.equal(clock.size, 0);
    await observer.close();
    await app.close();
  }
});

test('MC1520-04/05/10 explicit interval settlement follows the venue across layout changes and unrelated resets', async () => {
  const price = key('venue', 'A', 'phoenix-test');
  for (const order of ['uninterrupted', 'reply first', 'layout first', 'round trip', 'Reset user', 'Reset instrument',
    'Reset venue', 'account', 'venue']) {
    const disk = new Disk();
    const app = await mountPreview(timers, null, disk);
    await app.press('Save preferences');
    await app.layout(390);
    await change(app, '5m', '15m');
    assert.equal(app.plot().pendingInterval?.targetId, '15m');
    assert.equal(clock.size, 1);
    const [reply] = clock.values();
    if (order === 'reply first') await act(async () => reply());
    if (['reply first', 'layout first', 'round trip'].includes(order)) await app.press('Bare plot');
    if (order === 'round trip') await app.press('Show panel');
    if (order.startsWith('Reset')) await app.press(order);
    if (order === 'account') await app.press('Account A');
    if (order === 'venue') await app.press('Phoenix');
    if (order !== 'reply first') await act(async () => reply());
    const stale = ['Reset venue', 'account', 'venue'].includes(order);
    const expected = stale ? '5m' : '15m';
    assert.equal(app.plot().activeIntervalId, expected, order);
    assert.equal(disk.count('set', price), stale ? 0 : 1, order);
    if (stale) assert.equal(disk.count('set'), 0);
    await app.close();

    const restart = disk.restart();
    const restored = await mountPreview(timers, null, restart);
    await restored.press('Save preferences');
    await restored.layout(390);
    await drainTimers();
    assert.equal(restored.plot().activeIntervalId, expected, order);
    assert.equal(restored.plot().seriesKey, 'venue-01:instrument-42:' + expected, order);
    assert.equal(restart.count('set'), 0);
    await restored.close();
  }
});

test('MC1520-04/05/09 a Trendline-only pool preserves a hidden Horizontal through placement, editing and deletion', async () => {
  const both = ['horizontal', 'trendline'] as const;
  async function open(storage: Disk, kinds: readonly (typeof both[number])[]) {
    function Pool() {
      const { values, commit } = preferences.useMarketChartPreferences({
        enabled: true, storage, user: 'A', venue: 'venue-02', instrument: 'pool-71',
        capabilities: { drawings: kinds },
      });
      return React.createElement(charts.MarketChartPanel, {
        ...base, preset: 'v2', marketKey: 'venue-02:pool-71', seriesKey: 'venue-02:pool-71:5m',
        allowedDrawingKinds: kinds, drawings: values.drawings, onDrawingsChange: drawings => commit({ drawings }),
      });
    }
    const app = await mount(React.createElement(Pool));
    await app.layout(390);
    return app;
  }

  let control: string | undefined;
  for (const [id, delayed] of [['drawing-2', false], ['drawing-1', false], ['drawing-1', true]] as const) {
    const original = { id, kind: 'horizontal', anchors: [{ timeMs: 480, value: 480 }] };
    const seed = new Disk();
    const initial = await open(seed, both);
    await act(async () => initial.plot().onDrawingsChange!([original]));
    assert.equal(seed.bytes.get(pool), record({ drawings: [original] }));
    await initial.close();

    const disk = seed.restart();
    const read = delayed && disk.delay('get', pool);
    const limited = await open(disk, ['trendline']);
    assert.equal(limited.plot().drawings!.length, 0);
    const placed = await trendline(limited, disk);
    if (read) {
      assert.equal(disk.count('set'), 0);
      await act(async () => read.release());
    }
    assert.equal(disk.count('set', pool), 1);
    assert.equal(JSON.stringify(limited.plot().drawings), '[' + placed + ']');
    if (control === undefined) control = placed;
    else assert.equal(placed, control);
    await limited.close();

    const editing = disk.restart();
    const full = await open(editing, both);
    const shapes = full.plot().drawings!;
    assert.equal(shapes.length, 2);
    const line = shapes.find(d => d.kind === 'trendline')!;
    assert.notEqual(line.id, original.id);
    assert.equal(JSON.stringify(line), placed);
    assert.deepEqual(shapes.find(d => d.id === original.id), original);
    await full.press('Drawing');
    const label = full.nodes('Button').map(n => n.props.accessibilityLabel)
      .find(text => text?.startsWith('Trendline ' + line.id + ','));
    assert.ok(label);
    await full.press(label);
    await full.press('Edit endpoint 1');
    await full.press('Increase value');
    await full.press('Confirm anchor');
    const edited = full.plot().drawings!.find(d => d.id === line.id)!;
    assert.ok(edited.anchors[0].value > line.anchors[0].value);
    assert.deepEqual(edited.anchors[1], line.anchors[1]);
    assert.deepEqual(full.plot().drawings!.find(d => d.id === original.id), original);
    await full.press('Delete');
    assert.equal(editing.count('set', pool), 2);
    assert.equal(editing.bytes.get(pool), record({ drawings: [original] }));
    await full.close();

    const restored = await open(editing.restart(), both);
    assert.deepEqual(restored.plot().drawings, [original]);
    await restored.close();
  }
});
