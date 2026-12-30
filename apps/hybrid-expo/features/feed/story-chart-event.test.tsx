import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import type { StoryMarker } from '@myboon/shared/stories';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as markers from './story-markers';
import { FEED_TOKENS } from './feed-tokens';

type EventView = typeof import('./components/StoryChartEvent').StoryChartEvent;
type ReportView = typeof import('./components/StoryChartEvent').ReportChartEvent;
function loadEvents() {
  const file = new URL('./components/StoryChartEvent.tsx', import.meta.url);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React,
  } }).outputText;
  const mocks: Record<string, unknown> = {
    '../story-markers': markers,
    '../feed-design': { FEED_TOKENS },
    'react-native': {
      Pressable: 'Button', Text: 'Text', View: 'View',
      StyleSheet: { create: (styles: unknown) => styles },
      PanResponder: { create: (panHandlers: unknown) => ({ panHandlers }) },
    },
  };
  const components = {} as { StoryChartEvent: EventView; ReportChartEvent: ReportView };
  runInNewContext(code, { React, exports: components, require: (name: string) => mocks[name] });
  return components;
}

test('V5 groups simultaneous updates by ID and keeps the source clock separate from the later close', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { ReportChartEvent } = loadEvents();
  const timeMs = Date.parse('2026-12-22T23:00:00Z');
  const step = 3_600_000;
  const bars = [timeMs, timeMs + step].map(timeMs => ({
    timeMs, open: 10, high: 14, low: 9, close: 12, volume: null,
  }));
  const a: StoryMarker = { id: 'development:a', developmentId: 'a', kind: 'development',
    text: 'First', occurredAt: '2026-12-23T01:45:07+02:00' };
  const b = { ...a, id: 'development:b', developmentId: 'b', text: 'Second', occurredAt: '2026-12-22T23:45:07Z' };
  const c = { ...a, id: 'development:c', developmentId: 'c', text: 'Third', occurredAt: '2026-12-22T23:58:00Z' };
  const groups = markers.clusterMarkers([c, b, a], bars, step, 300);
  assert.deepEqual(groups, [{ at: 0, items: [a, b, c] }]);
  const source = Date.parse(a.occurredAt);
  const close = markers.firstLaterClose(bars, source, step)!;
  assert.deepEqual(close, { observedAt: timeMs + step, price: 12 });
  assert.equal(markers.firstLaterClose(bars, timeMs - 1, step), undefined);
  assert.equal(markers.firstLaterClose(bars, timeMs + 2 * step, step), undefined);
  assert.equal(markers.firstLaterClose(bars, timeMs + step, step)?.observedAt, timeMs + 2 * step);
  const clicked: string[] = [];
  const props = { choices: groups[0]!.items, selected: a, missing: false, choose: (m: StoryMarker) => clicked.push(m.id),
    dismiss: () => clicked.push('dismiss') };
  let view!: ReactTestRenderer;
  await act(async () => { view = create(React.createElement(ReportChartEvent, props)); });
  const rows = view.root.findAll(node => typeof node.props.accessibilityState?.selected === 'boolean');
  assert.deepEqual(rows.map(row => row.props.accessibilityState.selected), [true, false, false]);
  rows[1]!.props.onPress();
  assert.deepEqual(clicked, [b.id]);
  await act(async () => { view.update(React.createElement(ReportChartEvent, { ...props, choices: [], selected: b,
    observed: { observedAt: close.observedAt, price: '$12' } })); });
  const text = JSON.stringify(view.toJSON());
  assert.match(text, /Update at .*2026-12-22 23:45:07 UTC/);
  assert.match(text, /First later close .*2026-12-23 00:00:00 UTC/);
  assert.deepEqual(clicked, [b.id]);
  await act(async () => view.unmount());
});

test('chart annotation opens newest, separates group navigation from swipes, and resolves timeline links', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const Event = loadEvents().StoryChartEvent;
  const first: StoryMarker = { id: '1', kind: 'development', text: 'First', occurredAt: '2026-12-10T11:00:00Z' };
  const middle = { ...first, id: '2', text: 'Middle', occurredAt: '2026-12-11T18:00:00Z' };
  const newest = { ...first, id: '3', developmentId: 'linked', updateId: 'post', text: 'Full text', occurredAt: '2026-12-11T18:12:00Z' };
  const groups = [{ at: 1, items: [first] }, { at: 4, items: [middle, newest] }];
  const selections: (StoryMarker | null)[] = [];
  const posts: string[] = [];
  const render = (selected: StoryMarker | null, visible = groups) => React.createElement(Event, {
    groups: visible, width: 280, selected, select: item => selections.push(item), openPost: id => posts.push(id),
    formatDate: ms => new Date(ms).toISOString() + ' UTC',
  });
  let view!: ReactTestRenderer;
  await act(async () => { view = create(render(null)); });
  const label = (accessibilityLabel: string) => view.root.findByProps({ accessibilityLabel });
  label('3 updates on chart').props.onPress();
  assert.deepEqual(selections, [newest]);
  await act(async () => { view.update(render({ ...first, id: 'timeline', developmentId: 'linked' })); });
  assert.ok(view.root.findByProps({ children: '2026-12-11T18:12:00.000Z UTC' }));
  assert.ok(view.root.findByProps({ children: newest.text }));
  assert.ok(label('Next update').props.accessibilityState.disabled);
  assert.ok(label('Next group').props.disabled);
  view.root.findByProps({ accessibilityRole: 'link' }).props.onPress();
  assert.deepEqual(posts, ['post']);
  label('Previous group').props.onPress();
  label('Previous update').props.onPress();
  const swipe = view.root.find(node => !!node.props.onPanResponderRelease).props;
  swipe.onPanResponderRelease(null, { dx: 80, dy: 1 });
  swipe.onPanResponderRelease(null, { dx: -80, dy: 1 });
  assert.equal(swipe.onMoveShouldSetPanResponder(null, { dx: 14, dy: 56 }), false);
  assert.deepEqual(selections, [newest, first, middle, middle]);
  await act(async () => { view.update(render(newest, [
    { at: 1, items: [{ ...first, developmentId: newest.developmentId }] }, groups[1]!,
  ])); });
  assert.ok(view.root.findByProps({ children: newest.text }));
  assert.ok(label('Group 2 of 2'));
  await act(async () => { view.update(render({ ...first, id: 'missing' }, [])); });
  assert.ok(view.root.findByProps({ children: 'This entry is outside the available market coverage.' }));
  label('Close chart update').props.onPress();
  assert.equal(selections.at(-1), null);
  await act(async () => { view.unmount(); });
});
