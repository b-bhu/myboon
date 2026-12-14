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
function loadEvent(): EventView {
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
  const components = {} as { StoryChartEvent: EventView };
  runInNewContext(code, { React, exports: components, require: (name: string) => mocks[name] });
  return components.StoryChartEvent;
}

test('chart annotation opens newest, separates group navigation from swipes, and resolves timeline links', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const Event = loadEvent();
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
