import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { useStoryDiscovery } from './use-story-discovery';
import { feedTabKey } from './feed-home';
import { storyActionContext } from './story-action';
import type { MarketAction } from '@myboon/shared/market-data';
import type { StorySummary } from './feed.types';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const require = createRequire(import.meta.url);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(testDir, '../..');

type StyleValue = Record<string, unknown>;
type PropsTable = Record<string, unknown>;

type FeedTokensType = {
  colors: Record<string, string>;
  type: Record<string, number>;
  space: Record<string, number>;
  radius: Record<string, number>;
};

type FeedMocksType = {
  isFeedMocksEnabled: (value: string | undefined) => boolean;
  FEED_MOCKS: boolean;
  withMock: <T>(value: T, enabled?: boolean) => T | null;
};

type FeedFixturesType = {
  FEED_FIXTURES: {
    storyCatchUp: string[];
    storyKeyNumbers: { label: string; value: unknown }[];
    eventLastTime: { asset: string; move: number }[];
    walletStats: { address: string; pnl7d: number; winRate: number; rank: number }[];
    tokenSparklines: Record<string, number[]>;
  };
};

const TOKEN_COLORS: Record<string, string> = {
  screen: '#031F2C',
  card: '#073B4C',
  ground: '#063343',
  lift: '#0A4A60',
  border: '#185A70',
  text: '#F5FAFC',
  textDim: '#9CB8C2',
  textFaint: '#6B95A1',
  accent: '#FFD166',
  up: '#06D6A0',
  down: '#EF476F',
  backdrop: '#021821',
};

function flatStyle(style: unknown): StyleValue {
  if (typeof style === 'function') {
    return flatStyle((style as (state: unknown) => unknown)({ pressed: false }));
  }
  if (Array.isArray(style)) {
    return style.reduce<StyleValue>((merged, entry) => Object.assign(merged, flatStyle(entry)), {});
  }
  if (style && typeof style === 'object') return { ...(style as StyleValue) };
  return {};
}

function styleOfNode(node: unknown): StyleValue {
  const props = (node as { props?: { style?: unknown } }).props;
  return flatStyle(props?.style);
}

function textFromJson(node: unknown): string[] {
  const found: string[] = [];
  const visit = (value: unknown) => {
    if (typeof value === 'string') {
      found.push(value);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const children = (value as { children?: unknown }).children;
    if (Array.isArray(children)) children.forEach(visit);
    else visit(children);
  };
  visit(node);
  return found;
}

function textNodes(renderer: ReactTestRenderer): string[] {
  return textFromJson(renderer.toJSON());
}

function host(name: string) {
  return React.forwardRef(function Host(
    props: { children?: React.ReactNode; [key: string]: unknown },
    _ref: React.Ref<unknown>,
  ) {
    return React.createElement(name, props, props.children);
  });
}

function jsxRuntimeMock() {
  const render = (type: unknown, props: PropsTable | null, key?: unknown) => {
    const withKey: PropsTable = { ...(props ?? {}) };
    if (key !== undefined) withKey.key = key;
    return React.createElement(type as never, withKey as never);
  };
  return { Fragment: React.Fragment, jsx: render, jsxs: render, jsxDEV: render };
}

class MockAnimatedValue {
  private current: number;

  constructor(initial = 0) {
    this.current = typeof initial === 'number' ? initial : 0;
  }

  setValue(next: number) {
    this.current = next;
    return this;
  }

  getValue() {
    return this.current;
  }

  interpolate() {
    return this;
  }

  addListener() {
    return { remove: () => undefined };
  }

  removeListeners() {
    /* noop */
  }

  stopAnimation(callback?: (result: { finished: boolean }) => void) {
    callback?.({ finished: true });
  }

  flattenOffset() {
    return this;
  }

  extractOffset() {
    return this;
  }
}

function makeReactNativeMocks() {
  const animation = (
    value?: { setValue?: (next: number) => void },
    config?: { toValue?: number },
  ) => ({
    start: (callback?: (result: { finished: boolean }) => void) => {
      if (value && config && typeof config.toValue === 'number') value.setValue?.(config.toValue);
      callback?.({ finished: true });
    },
  });
  return {
    View: host('View'),
    Text: host('Text'),
    Pressable: host('Pressable'),
    Modal: host('Modal'),
    ScrollView: host('ScrollView'),
    StyleSheet: {
      create: (styles: Record<string, unknown>) => styles,
      compose: (...styles: unknown[]) => styles.filter((entry) => entry),
      flatten: (style: unknown) => flatStyle(style),
      hairlineWidth: 1,
    },
    PanResponder: {
      create: (_config: unknown) => ({ panHandlers: {} }),
    },
    Animated: {
      Value: MockAnimatedValue,
      ScrollView: host('AnimatedScroll'),
      event: () => () => {},
      View: host('View'),
      Image: host('Image'),
      createAnimatedComponent: (Component: unknown) => Component,
      timing: animation,
      spring: animation,
    },
    Platform: {
      OS: 'ios',
      select: (options: Record<string, unknown>) => options.ios ?? options.default,
    },
    Dimensions: { get: (_name?: string) => ({ width: 390, height: 844, scale: 1, fontScale: 1 }) },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
  };
}

const SIBLING_PATHS: Record<string, string> = {
  'StoryDay': './components/StoryDay.tsx',
  'story-assets': './components/story-assets.tsx',
  'story-reports': './components/story-reports.tsx',
  'feed-design': './feed-design.ts',
  MarketCredit: '../../components/MarketCredit.tsx',
  'feed-mocks': './feed-mocks.ts',
  'feed-fixtures': './feed-fixtures.ts',
  'update-header': './components/update-header.tsx',
  'update-detail': './components/update-detail.tsx',
  useFocusedAppStateInterval: '../../hooks/useFocusedAppStateInterval.ts',
  FeedBox: './components/ui/FeedBox.tsx',
  SectionHeader: './components/ui/SectionHeader.tsx',
  SegmentedTabs: './components/ui/SegmentedTabs.tsx',
  FeedSheet: './components/ui/FeedSheet.tsx',
  SampleDataLabel: './components/ui/SampleDataLabel.tsx',
};

type LoadOptions = { feedMocksEnv?: string | undefined; mocks?: PropsTable };

function loadFeedModule(relativePath: string, options: LoadOptions = {}): Record<string, unknown> {
  const filePath = fileURLToPath(new URL(relativePath, import.meta.url).href);
  const transpiled = ts.transpileModule(readFileSync(filePath, 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const moduleDir = path.dirname(filePath);
  const loadingBasename = path.basename(filePath).replace(/\.tsx?$/, '');
  const exportsTable: Record<string, unknown> = {};
  const siblings: Record<string, unknown> = {};

  const sandboxEnv: Record<string, string | undefined> = { ...process.env };
  if (options.feedMocksEnv === undefined) {
    delete sandboxEnv.EXPO_PUBLIC_FEED_MOCKS;
  } else {
    sandboxEnv.EXPO_PUBLIC_FEED_MOCKS = options.feedMocksEnv;
  }

  const mockMap: Record<string, unknown> = {
    react: React,
    react_jsx_runtime: jsxRuntimeMock(),
    react_jsx_dev_runtime: jsxRuntimeMock(),
    'react-native': makeReactNativeMocks(),
    '@/components/TokenIcon': { TokenIcon: 'TokenIcon' },
    '@/lib/token-identity': { ...require('../../lib/token-identity.core'), useTokenIdentities: () => new Map() },
    './components/story-action-footer': { StoryActionFooter: 'PinnedStoryActions' },
    ...options.mocks,
  };

  const sandboxRequire = (specifier: string) => {
    if (specifier === 'react/jsx-runtime') return mockMap.react_jsx_runtime;
    if (specifier === 'react/jsx-dev-runtime') return mockMap.react_jsx_dev_runtime;
    if (specifier in mockMap) return mockMap[specifier];
    const base = specifier.slice(specifier.lastIndexOf('/') + 1).replace(/\.tsx?$/, '');
    if (base in SIBLING_PATHS && base !== loadingBasename) {
      if (!(base in siblings)) siblings[base] = loadFeedModule(SIBLING_PATHS[base], options);
      return siblings[base];
    }
    return require(
      specifier.startsWith('@/') ? path.join(appRoot, specifier.slice(2))
      : specifier.startsWith('.') ? path.resolve(moduleDir, specifier)
      : specifier,
    );
  };

  runInNewContext(
    transpiled,
    {
      exports: exportsTable,
      React,
      AbortController,
      Date,
      require: sandboxRequire,
      console,
      process: { env: sandboxEnv, platform: process.platform, version: process.version },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    },
    { filename: path.relative(appRoot, filePath) },
  );
  return exportsTable;
}

function loadFeedDesign() {
  return loadFeedModule('./feed-design.ts') as unknown as { FEED_TOKENS: FeedTokensType };
}

function loadFeedMocksModule(options: LoadOptions = {}) {
  return loadFeedModule('./feed-mocks.ts', options) as unknown as FeedMocksType;
}

function loadFeedFixtures() {
  return loadFeedModule('./feed-fixtures.ts') as unknown as FeedFixturesType;
}

function loadFeedComponent(relativePath: string, options: LoadOptions = {}) {
  return loadFeedModule(relativePath, options);
}

function componentOf(uiExports: Record<string, unknown>, name: string) {
  const value = uiExports[name];
  assert.equal(typeof value, 'function', `${name} must be an exported React component`);
  return value as unknown as React.ComponentType<PropsTable>;
}

async function mount(
  component: React.ComponentType<PropsTable>,
  props: PropsTable = {},
  ...children: React.ReactNode[]
) {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(React.createElement(component, props, ...children));
  });
  return renderer;
}

async function pressNode(node: unknown, label: string) {
  const props = (node as { props?: PropsTable }).props;
  assert.ok(props, `${label} node has props`);
  assert.equal(typeof props.onPress, 'function', `${label} exposes an onPress handler`);
  await act(async () => {
    (props.onPress as () => void)();
  });
}

const TYPE_KEYS = ['big', 'title', 'section', 'cardTitle', 'body', 'secondary', 'caption', 'label'];
const TYPE_SIZES = new Set([34, 28, 20, 18, 15, 14, 12, 11]);
const SPACE_KEYS = ['xs', 'sm', 'md', 'lg', 'xl', 'xxl'];
const SPACE_VALUES = new Set([4, 8, 12, 16, 24, 32]);

test('feed-design exports FEED_TOKENS with the prototype palette, type scale, spacing and radii', () => {
  const design = loadFeedDesign();
  const tokens = design.FEED_TOKENS;
  assert.ok(tokens && typeof tokens === 'object', 'FEED_TOKENS exported');
  assert.deepEqual(tokens.colors, TOKEN_COLORS);

  for (const key of TYPE_KEYS) {
    assert.ok(key in tokens.type, `type.${key} exists`);
  }
  for (const [key, size] of Object.entries(tokens.type)) {
    assert.ok(TYPE_SIZES.has(size), `type.${key}: ${size} is in the prototype type scale`);
  }

  for (const key of SPACE_KEYS) {
    assert.ok(key in tokens.space, `space.${key} exists`);
  }
  for (const [key, value] of Object.entries(tokens.space)) {
    assert.ok(SPACE_VALUES.has(value), `space.${key}: ${value} is an expected spacing step`);
  }

  assert.deepEqual(
    Object.keys(tokens.radius).filter((key) => ['chip', 'button', 'card', 'sheet'].includes(key)).sort(),
    ['button', 'card', 'chip', 'sheet'],
  );
  assert.deepEqual(tokens.radius, { chip: 4, button: 6, card: 8, sheet: 12 });
});

test('feed-mocks: isFeedMocksEnabled accepts only 1/true/on and exposes the module flag from the env', () => {
  const unset = loadFeedMocksModule();
  assert.equal(unset.FEED_MOCKS, false);
  assert.equal(unset.isFeedMocksEnabled(undefined), false);
  assert.equal(unset.isFeedMocksEnabled(''), false);
  assert.equal(unset.isFeedMocksEnabled('0'), false);
  assert.equal(unset.isFeedMocksEnabled('false'), false);
  assert.equal(unset.isFeedMocksEnabled('2'), false);
  assert.equal(unset.isFeedMocksEnabled('yes'), false);
  assert.equal(unset.isFeedMocksEnabled('Off'), false);

  assert.equal(unset.isFeedMocksEnabled('1'), true);
  assert.equal(unset.isFeedMocksEnabled(' true '), true);
  assert.equal(unset.isFeedMocksEnabled('ON'), true);
  assert.equal(unset.isFeedMocksEnabled('On'), true);

  const enabled = loadFeedMocksModule({ feedMocksEnv: '1' });
  assert.equal(enabled.FEED_MOCKS, true);
});

test('feed-mocks: no longer exports a story age cutoff', () => {
  const mocks = loadFeedMocksModule() as FeedMocksType & Record<string, unknown>;
  assert.equal('STORY_ACTIVE_DAYS' in mocks, false);
  assert.equal('isStoryActive' in mocks, false);
});

test('feed-mocks: withMock keeps values only when mocks are enabled', () => {
  const disabled = loadFeedMocksModule();
  assert.equal(disabled.withMock('gone'), null);
  assert.equal(disabled.withMock('kept', true), 'kept');

  const enabled = loadFeedMocksModule({ feedMocksEnv: 'true' });
  assert.equal(enabled.withMock('kept'), 'kept');
  assert.equal(enabled.withMock('gone', false), null);
  assert.equal(enabled.withMock(0), 0);
  assert.equal(enabled.withMock(true), true);
});

const assertFixtureShapes = (fixtures: FeedFixturesType) => {
  const FEED_FIXTURES = fixtures.FEED_FIXTURES;
  assert.ok(FEED_FIXTURES && typeof FEED_FIXTURES === 'object', 'FEED_FIXTURES exported');
  assert.ok(Array.isArray(FEED_FIXTURES.storyCatchUp), 'storyCatchUp is an array');
  assert.ok(FEED_FIXTURES.storyCatchUp.length >= 3, 'storyCatchUp has at least 3 points');
  assert.ok(
    FEED_FIXTURES.storyCatchUp.every((point) => typeof point === 'string' && point.trim().length > 0),
    'storyCatchUp points are non-empty strings',
  );

  assert.ok(Array.isArray(FEED_FIXTURES.storyKeyNumbers), 'storyKeyNumbers is an array');
  assert.equal(FEED_FIXTURES.storyKeyNumbers.length, 3);
  assert.ok(
    FEED_FIXTURES.storyKeyNumbers.every((row) =>
      typeof row.label === 'string' && row.label.trim().length > 0
      && (typeof row.value === 'number' || typeof row.value === 'string'),
    ),
    'storyKeyNumbers rows carry a label and a value',
  );

  assert.ok(Array.isArray(FEED_FIXTURES.eventLastTime), 'eventLastTime is an array');
  assert.ok(FEED_FIXTURES.eventLastTime.length >= 1, 'eventLastTime has rows');
  assert.ok(
    FEED_FIXTURES.eventLastTime.every((row) => typeof row.asset === 'string' && typeof row.move === 'number'),
    'eventLastTime rows carry an asset and a numeric move',
  );

  assert.ok(Array.isArray(FEED_FIXTURES.walletStats), 'walletStats is an array');
  assert.ok(FEED_FIXTURES.walletStats.length >= 1, 'walletStats has rows');
  assert.ok(
    FEED_FIXTURES.walletStats.every((row) =>
      typeof row.address === 'string' && row.address.trim().length > 0
      && typeof row.pnl7d === 'number'
      && typeof row.winRate === 'number' && row.winRate >= 0 && row.winRate <= 1
      && typeof row.rank === 'number',
    ),
    'walletStats rows carry address, pnl7d, winRate in [0,1] and rank',
  );

  const sparklines = FEED_FIXTURES.tokenSparklines;
  assert.ok(sparklines && typeof sparklines === 'object', 'tokenSparklines is a record');
  const sparklineEntries = Object.entries(sparklines);
  assert.ok(sparklineEntries.length >= 1, 'tokenSparklines covers at least one token');
  for (const [token, points] of sparklineEntries) {
    assert.ok(Array.isArray(points), `tokenSparklines[${token}] is an array`);
    assert.ok(points.length >= 8, `tokenSparklines[${token}] has at least 8 points`);
    assert.ok(
      points.every((point) => typeof point === 'number' && Number.isFinite(point)),
      `tokenSparklines[${token}] points are finite numbers`,
    );
  }
};

test('feed-fixtures: FEED_FIXTURES shapes cover every shared mock dataset', () => {
  assertFixtureShapes(loadFeedFixtures());
});

test('FeedBox: bordered container with tone backgrounds, custom style merge and testID', async () => {
  const { FEED_TOKENS: tokens } = loadFeedDesign();
  const FeedBox = componentOf(loadFeedComponent('./components/ui/FeedBox.tsx'), 'FeedBox');

  let renderer = await mount(FeedBox, {}, React.createElement('Text', null, 'Balance'));
  assert.equal(renderer.root.findAllByType('Pressable' as never).length, 0, 'without onPress renders a plain View');
  const boxStyle = styleOfNode(renderer.root.findByType('View' as never));
  assert.equal(boxStyle.borderWidth, 1);
  assert.equal(boxStyle.borderColor, tokens.colors.border);
  assert.equal(boxStyle.borderRadius, 8);
  assert.equal(boxStyle.padding, 12);
  assert.equal(boxStyle.backgroundColor, tokens.colors.ground);
  assert.ok(textNodes(renderer).includes('Balance'));

  renderer = await mount(FeedBox, { tone: 'card', style: { margin: 4 } }, React.createElement('Text'));
  const cardStyle = styleOfNode(renderer.root.findByType('View' as never));
  assert.equal(cardStyle.backgroundColor, tokens.colors.card);
  assert.equal(cardStyle.margin, 4, 'explicit style merges in');
  assert.equal(cardStyle.padding, 12, 'explicit style keeps the base chrome');

  renderer = await mount(FeedBox, { tone: 'lift' });
  assert.equal(styleOfNode(renderer.root.findByType('View' as never)).backgroundColor, tokens.colors.lift);
});

test('FeedBox: pressing the pressable variant calls onPress', async () => {
  const { FEED_TOKENS: tokens } = loadFeedDesign();
  const FeedBox = componentOf(loadFeedComponent('./components/ui/FeedBox.tsx'), 'FeedBox');

  let pressCount = 0;
  const renderer = await mount(
    FeedBox,
    { onPress: () => { pressCount += 1; }, testID: 'wallet-box' },
    React.createElement('Text', null, 'Net worth'),
  );
  const pressable = renderer.root.findByType('Pressable' as never);
  const pressableStyle = styleOfNode(pressable);
  assert.equal(pressableStyle.borderWidth, 1);
  assert.equal(pressableStyle.borderColor, tokens.colors.border);
  assert.equal(pressableStyle.borderRadius, 8);
  assert.equal(pressableStyle.padding, 12);
  assert.equal(pressableStyle.backgroundColor, tokens.colors.ground);
  assert.equal(renderer.root.findAllByProps({ testID: 'wallet-box' }).length, 1);
  assert.ok(textNodes(renderer).includes('Net worth'));

  await pressNode(pressable, 'FeedBox');
  assert.equal(pressCount, 1);
});

test('SectionHeader: 700 title and gated accent link that reports presses', async () => {
  const { FEED_TOKENS: tokens } = loadFeedDesign();
  const SectionHeader = componentOf(loadFeedComponent('./components/ui/SectionHeader.tsx'), 'SectionHeader');

  let linkPressCount = 0;
  let renderer = await mount(
    SectionHeader,
    { title: 'Upcoming', linkLabel: 'All updates →', onLinkPress: () => { linkPressCount += 1; } },
  );
  const title = renderer.root.findAllByType('Text' as never).find((node) => node.props.children === 'Upcoming');
  assert.ok(title, 'title text rendered');
  const titleStyle = styleOfNode(title);
  assert.equal(titleStyle.fontSize, 20);
  assert.equal(titleStyle.fontWeight, '700');
  assert.equal(titleStyle.color, tokens.colors.text);

  const link = renderer.root.findAllByType('Text' as never).find((node) => node.props.children === 'All updates →');
  assert.ok(link, 'link label rendered as-is');
  const linkStyle = styleOfNode(link);
  assert.equal(linkStyle.color, tokens.colors.accent);
  assert.equal(linkStyle.fontSize, 11);

  await pressNode(link, 'SectionHeader link');
  assert.equal(linkPressCount, 1);

  renderer = await mount(SectionHeader, { title: 'Upcoming' });
  const texts = textNodes(renderer);
  assert.ok(texts.includes('Upcoming'));
  assert.equal(texts.includes('All updates →'), false, 'no link label renders without linkLabel');
  const hasAccentText = renderer.root.findAllByType('Text' as never)
    .some((node) => styleOfNode(node).color === tokens.colors.accent);
  assert.equal(hasAccentText, false, 'no accent text renders without linkLabel');
});

test('SegmentedTabs: active/inactive states and presses report the option key', async () => {
  const { FEED_TOKENS: tokens } = loadFeedDesign();
  const SegmentedTabs = componentOf(loadFeedComponent('./components/ui/SegmentedTabs.tsx'), 'SegmentedTabs');

  const options = [
    { key: 'reports', label: 'Reports' },
    { key: 'updates', label: 'Updates' },
    { key: 'events', label: 'Events' },
  ];
  const value = 'reports';
  const pressedKeys: string[] = [];
  const renderer = await mount(
    SegmentedTabs,
    { options, value, onChange: (key: string) => { pressedKeys.push(key); } },
  );

  const segments = renderer.root.findAllByProps({ accessibilityRole: 'tab' });
  assert.equal(segments.length, options.length, 'every option renders as a tab segment');

  const textFromInstance = (node: { children: readonly unknown[] } | string): string =>
    typeof node === 'string' ? node : node.children.map((c) => textFromInstance(c as { children: readonly unknown[] } | string)).join('');
  const segmentByLabel = (label: string) => segments.find((node) => textFromInstance(node).includes(label));
  for (const option of options) {
    const segment = segmentByLabel(option.label);
    assert.ok(segment, `segment for ${option.label} rendered`);
    assert.equal(
      (segment.props.accessibilityState as { selected?: boolean } | undefined)?.selected,
      option.key === value,
      `${option.label} accessibilityState.selected`,
    );
  }

  const active = segmentByLabel('Reports');
  assert.equal(styleOfNode(active).backgroundColor, tokens.colors.lift, 'active segment has the lifted background');
  for (const label of ['Updates', 'Events']) {
    const segment = segmentByLabel(label);
    const segmentStyle = styleOfNode(segment);
    assert.equal(segmentStyle.backgroundColor ?? null, null, `${label} segment has no background`);
  }

  const labelColors: Record<string, string | undefined> = {};
  for (const option of options) {
    const labelNode = renderer.root.findAllByType('Text' as never).find((node) => node.props.children === option.label);
    assert.ok(labelNode, `label for ${option.label} rendered`);
    labelColors[option.key] = styleOfNode(labelNode).color as string | undefined;
  }
  assert.equal(labelColors.reports, tokens.colors.text);
  assert.equal(labelColors.updates, tokens.colors.textDim);
  assert.equal(labelColors.events, tokens.colors.textDim);

  const outer = renderer.root.findAllByType('View' as never).find((node) => {
    const style = styleOfNode(node);
    return style.borderWidth === 1 && style.borderRadius === 6 && style.padding === 2;
  });
  assert.ok(outer, 'outer segmented box carries the shared chrome');

  const eventsSegment = segmentByLabel('Events');
  await pressNode(eventsSegment, 'inactive segment');
  assert.deepEqual(pressedKeys, ['events']);
  await act(() => renderer.update(React.createElement(SegmentedTabs, { options, value: 'events', connected: true })));
  const connected = renderer.root.findAllByType('Pressable' as never);
  assert.deepEqual(connected.map(tab => tab.props['aria-selected']), [false, false, true]);
  assert.deepEqual(connected.map(tab => tab.props.accessibilityState.selected), [false, false, true]);
  await act(() => renderer.unmount());
});

test('FeedSheet: modal shell with backdrop close, grabber and no Close label; hidden when not visible', async () => {
  const { FEED_TOKENS: tokens } = loadFeedDesign();
  const FeedSheet = componentOf(loadFeedComponent('./components/ui/FeedSheet.tsx'), 'FeedSheet');

  let closeCount = 0;
  const renderer = await mount(
    FeedSheet,
    { visible: true, onClose: () => { closeCount += 1; } },
    React.createElement('Text', null, 'Story'),
  );

  const modal = renderer.root.findByType('Modal' as never);
  assert.equal(modal.props.visible, true);
  assert.equal(modal.props.transparent, true);
  assert.equal(modal.props.animationType, 'slide');

  const backdrops = renderer.root.findAllByProps({ testID: 'feed-sheet-backdrop' });
  assert.equal(backdrops.length, 1);
  assert.equal(styleOfNode(backdrops[0]).backgroundColor, tokens.colors.backdrop);

  const grabbers = renderer.root.findAllByProps({ testID: 'feed-sheet-grabber' });
  assert.equal(grabbers.length, 1);
  const grabberStyle = styleOfNode(grabbers[0]);
  assert.equal(grabberStyle.width, 36);
  assert.equal(grabberStyle.height, 4);

  const sheet = renderer.root.findAllByType('View' as never).find((node) => {
    const style = styleOfNode(node);
    return style.height === '90%' && style.backgroundColor === tokens.colors.ground;
  });
  assert.ok(sheet, 'sheet body rendered');
  const sheetStyle = styleOfNode(sheet);
  assert.equal(sheetStyle.borderTopLeftRadius, 12);
  assert.equal(sheetStyle.borderTopRightRadius, 12);
  assert.equal(sheetStyle.borderWidth, 1);
  assert.equal(sheetStyle.borderColor, tokens.colors.border);

  await pressNode(backdrops[0], 'backdrop');
  assert.equal(closeCount, 1);
  await act(async () => { (modal.props.onRequestClose as () => void)(); });
  assert.equal(closeCount, 2);

  const texts = textNodes(renderer);
  assert.ok(texts.includes('Story'));
  assert.ok(!texts.includes('Close'), 'sheet does not render a Close label');

  const hidden = await mount(FeedSheet, { visible: false, onClose: () => {} });
  assert.equal(hidden.root.findByType('Modal' as never).props.visible, false);
});

test('FeedSheet keeps one native animation per opening when reduced motion resolves or changes', async () => {
  const FeedSheet = componentOf(loadFeedComponent('./components/ui/FeedSheet.tsx'), 'FeedSheet');
  const onClose = () => {};
  // An early tap uses the safe default until the list receives the OS preference.
  const renderer = await mount(FeedSheet, { visible: true, reducedMotion: true, onClose });
  const modal = renderer.root.findByType('Modal' as never);
  const render = async (visible: boolean, reducedMotion: boolean) => {
    await act(async () => {
      renderer.update(React.createElement(FeedSheet, { visible, reducedMotion, onClose }));
    });
    assert.equal(renderer.root.findByType('Modal' as never), modal);
    return modal.props.animationType;
  };
  assert.equal(modal.props.animationType, 'none');
  assert.equal(await render(true, false), 'none');
  await render(false, false);
  assert.equal(await render(true, false), 'slide');
  assert.equal(await render(true, true), 'slide');
  await render(false, true);
  assert.equal(await render(true, true), 'none');
});

test('Story opens original updates in place and closing cancels pending lookups', async () => {
  const marker = { id: 'event', updateId: 'sol', text: 'Event'.repeat(80), occurredAt: '2026-12-14' };
  const post = { id: 'sol', entityName: 'Solana', headline: 'SOL', publishedAt: '2026-12-14', body: 'Original body' };
  const story = { name: 'Solana', storySlug: 'solana', markets: [
    {symbol: 'coin:solana', displaySymbol: 'SOL', displayName: 'Solana', rank: 1},
    {symbol: 'coin:bitcoin', displaySymbol: 'BTC', displayName: 'Bitcoin', rank: 2},
    {symbol: 'xyz:MSTR', displaySymbol: 'MSTR', displayName: 'Strategy', rank: 3},
  ] };
  const requests: { signal: AbortSignal; id: string; resolve: (value: { updates: unknown[] }) => void }[] = [];
  const writes: string[] = [];
  const hooks = loadFeedModule('./use-timeline.ts', { mocks: {
    './use-replay': {},
    '@/hooks/useFocusedAppStateInterval': {}, '@/hooks/useWallet': { useWallet: () => ({ connected: true, address: 'wallet' }) },
    './use-reader-id': { useReaderId: () => 'reader' },
    '@react-native-async-storage/async-storage': {
      getItem: async () => null, setItem: async (key: string) => { writes.push(key); },
    },
    './timeline': {
      readPosition: () => ({ saved: [] }),
      timeline: (signal: AbortSignal, _: unknown, [id]: string[]) =>
        new Promise<{ updates: unknown[] }>(resolve => requests.push({ signal, id, resolve })),
    },
  } });
  const Story = componentOf(loadFeedComponent('./StoryScreen.tsx', { mocks: {
    'react-native': { ...makeReactNativeMocks(), RefreshControl: 'RefreshControl',
      PanResponder: { create: (panHandlers: unknown) => ({ panHandlers }) } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    'expo-router': { useRouter: () => ({}), useLocalSearchParams: () => ({ slug: 'solana' }) },
    '@react-navigation/native': { useIsFocused: () => true }, '@myboon/shared/latest-updates': { editorialIdentities: [] },
    './components/feed-notifications': { AlertSettings: () => null },
    './components/StoryMarketsSection': { StoryMarketsSection: 'Chart' },
    './components/latest-destinations': { StoryDestinations: 'StoryActions' },
    './use-story-detail': { useStoryDetail: () => ({ detail: { story, events: [], pagination: {} } }) },
    './feed-stories': { storyAge: () => '', storyCountLabel: () => '' },
    './use-timeline': hooks, './use-reduced-motion': { useReducedMotion: () => false },
    '@expo/vector-icons/MaterialIcons': 'Icon', 'expo-image': {},
    '../use-replay': { useReplay: () => ({ assets: [], lines: [] }) },
    './latest-destinations': { LatestDestinations: 'Destinations' },
    '../inline-replay': { comparable: () => [] }, '../takeAction.routes': { resolveActions: () => [] },
    '../timeline': { sampleTimeline: true }, '../feed-stories': {}, './inline-chart': {},
    './feed-section-state': { FeedSectionState: 'State' }, './components/feed-section-state': { FeedSectionState: 'State' },
  } }), 'default');
  const renderer = await mount(Story);
  const chart = renderer.root.findByType('Chart' as never);
  const scroll = renderer.root.findByType('ScrollView' as never);
  const actions = () => renderer.root.findByType('StoryActions' as never).props;
  assert.equal(actions().asset.assetKey, 'solana');
  await act(async () => { chart.props.onMarketChange('xyz:MSTR'); });
  assert.equal(actions().asset, undefined);
  await act(async () => { chart.props.onMarketChange('coin:bitcoin'); });
  assert.equal(actions().asset.assetKey, 'bitcoin');
  assert.equal(actions().slug, 'solana');
  assert.deepEqual([...actions().asset.actions], ['perps']);
  await act(async () => { chart.props.publish([marker]); chart.props.select(marker); });
  await pressNode(renderer.root.find(node => node.props.accessibilityState?.expanded === false), 'Expand');
  await act(async () => { chart.props.openPost('first'); });
  assert.equal(actions().active, false);
  assert.equal(renderer.root.findByProps({ accessibilityLabel: 'Loading update' }).props.accessibilityState.busy, true);
  await act(async () => { renderer.root.findByType('Modal' as never).props.onRequestClose(); });
  assert.equal(requests[0]?.signal.aborted, true);
  assert.equal(renderer.root.findAllByType('Modal' as never).length, 0);
  await pressNode(renderer.root.findByProps({ accessibilityRole: 'link' }), 'Timeline update');
  assert.deepEqual(requests.map(row => row.id), ['first', 'sol']);
  await act(async () => { requests[0]!.resolve({ updates: [post] }); });
  assert.ok(renderer.root.findByProps({ accessibilityLabel: 'Loading update' }));
  await act(async () => { requests[1]!.resolve({ updates: [] }); });
  await act(async () => { renderer.root.findByProps({ title: 'This update is unavailable' }).props.onRetry(); });
  await act(async () => { requests[2]!.resolve({ updates: [post] }); });
  assert.ok(renderer.root.findByProps({ children: post.body }));
  assert.equal(renderer.root.findByType('Destinations' as never).props.returnStorySlug,'solana');
  await pressNode(renderer.root.findByProps({ accessibilityLabel: 'Save update' }), 'Bookmark');
  assert.deepEqual(writes, ['feed.visit.v1:live:wallet:reader']);
  await pressNode(renderer.root.findByProps({ accessibilityLabel: 'Close update' }), 'Close');
  for (const dismiss of ['back', 'swipe']) {
    await act(async () => { chart.props.openPost(marker.updateId); });
    await act(async () => { requests.at(-1)!.resolve({ updates: [post] }); });
    assert.ok(renderer.root.findByProps({ children: post.body }));
    await act(async () => {
      if (dismiss === 'back') renderer.root.findByType('Modal' as never).props.onRequestClose();
      else renderer.root.find(node => !!node.props.onPanResponderRelease).props.onPanResponderRelease(null, { dy: 100, vy: 0 });
    });
    assert.equal(renderer.root.findAllByType('Modal' as never).length, 0);
  }
  assert.equal(renderer.root.findByType('ScrollView' as never), scroll);
  assert.equal(renderer.root.findByType('Chart' as never), chart);
  assert.equal(chart.props.selected, marker);
  assert.equal(chart.props.market.symbol,'coin:bitcoin');
  assert.equal(actions().active, true);
  assert.ok(renderer.root.findByProps({ children: 'Show less' }));
  await act(async () => renderer.unmount());
});

test('Story links a measured timeline row to the chart and back, preserving the reader on navigation', async () => {
  const offsets: number[] = [];
  const routes: string[] = [];
  const Scroll = React.forwardRef(function ReaderScroll(props: PropsTable, ref) {
    React.useImperativeHandle(ref, () => ({ scrollTo: ({ y }: { y: number }) => offsets.push(y) }));
    return React.createElement('ScrollView', props);
  });
  let focused = true;
  let hasStack = true;
  let market = 'coin:solana';
  let failed = false;
  const story = { name: 'Google', storySlug: 'google', markets: [
    {symbol: 'xyz:GOOGL', displaySymbol: 'GOOGL', displayName: 'Alphabet', rank: 1},
    {symbol: 'coin:solana', displaySymbol: 'SOL', displayName: 'Solana', rank: 2},
  ] };
  const events = Array.from({length: 23}, (_, index) => ({
    id: String(index), eventAt: new Date(Date.UTC(2026,11,14,12,-index)).toISOString(), text: 'Event ' + index,
  }));
  const Story = componentOf(loadFeedComponent('./StoryScreen.tsx', { mocks: {
    'react-native': { ...makeReactNativeMocks(), RefreshControl: 'RefreshControl', ScrollView: Scroll },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    'expo-router': { useRouter: () => ({ canGoBack: () => hasStack, back: () => routes.push('back'),
      replace: (route: { params: { tab: string } }) => routes.push(route.params.tab) }),
      useLocalSearchParams: () => ({ slug: 'google', market }) },
    '@react-navigation/native': { useIsFocused: () => focused },
    './components/feed-notifications': { AlertSettings: () => null },
    './components/StoryMarketsSection': { StoryMarketsSection: 'Chart' },
    './components/latest-destinations': { StoryDestinations: 'StoryActions' },
    './components/update-detail': { UpdateDetail: 'Update' },
    './use-story-detail': { useStoryDetail: () => ({ detail: { story, events, pagination: {hasMore:false} }, refreshError: failed }) },
    './feed-stories': { storyAge: () => '', storyCountLabel: () => '' },
    './use-timeline': { useReadingKey: () => 'reader' }, './use-reduced-motion': {},
    './components/feed-section-state': { FeedSectionState: 'State' }, './feed-section-state': { FeedSectionState: 'State' },
  } }), 'default');
  const view = await mount(Story);
  const rerender = () => act(async () => { view.update(React.createElement(Story)); });
  const chart = view.root.findByType('Chart' as never);
  const actions = () => view.root.findByType('StoryActions' as never).props;
  assert.equal(actions().slug, 'google');
  assert.equal(actions().asset.assetKey, 'solana');
  assert.equal(chart.props.market.symbol, market);
  const layout = (y: number) => ({nativeEvent: {layout: {y}}});
  await act(async () => { chart.parent!.props.onLayout(layout(92)); });
  const entry = () => view.root.findAll(node => typeof node.props.onPosition === 'function')[2]!;
  entry().parent!.props.onLayout(layout(800));
  entry().props.onPosition(180);
  await pressNode(entry().findByProps({accessibilityHint:'Show on chart'}), 'Go to chart');
  assert.equal(chart.props.selected.developmentId, '2');
  assert.deepEqual(offsets,[92]);
  const jump = () => pressNode(view.root.findByProps({accessibilityLabel:'View selected update in timeline'}), 'Return to row');
  await jump();
  assert.deepEqual(offsets,[92,968]);
  await pressNode(view.root.findByProps({accessibilityLabel:'Load earlier developments'}), 'Older');
  assert.equal(entry().props.item.developmentId,'22');
  await jump();
  assert.equal(entry().props.item.developmentId,'2');
  entry().parent!.props.onLayout(layout(820));
  entry().props.onPosition(210);
  assert.equal(offsets.at(-1),1018);
  focused = false;
  await rerender();
  assert.equal(actions().active,false);
  focused = true;
  failed = true;
  await rerender();
  assert.equal(view.root.findByType('Chart' as never),chart);
  assert.equal(chart.props.selected.developmentId,'2');
  assert.equal(view.root.findByType('State' as never).props.title,'Couldn’t refresh this story');
  await pressNode(view.root.findByProps({accessibilityLabel:'Back to Feed'}),'Back');
  hasStack = false;
  market = 'coin:unlinked';
  await rerender();
  assert.equal(actions().asset,undefined);
  assert.equal(view.root.findByType('Chart' as never).props.market.symbol,'xyz:GOOGL');
  await pressNode(view.root.findByProps({accessibilityLabel:'Back to Feed'}),'Feed');
  assert.deepEqual(routes,['back','Stories']);
  await act(async () => { view.unmount(); });
});

test('Story tabs expire without a refresh, keep the primary visible and reset a displaced choice only on account change', async t => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const primary = { role: 'primary', name: 'Orchard', symbol: 'ORC', type: 'stock',
    assetId: '11111111-1111-4111-8111-111111111111',
    instrument: { provider: 'hyperliquid', market: 'perp', instrumentId: 'xyz:ORC', currency: 'USD', baseUnit: 'ORC' } };
  const secondary = { role: 'secondary', name: 'Orchard coin', symbol: 'ORC', type: 'coin',
    assetId: '22222222-2222-4222-8222-222222222222',
    instrument: { provider: 'coingecko', market: 'spot', instrumentId: 'orchard-token', currency: 'USD', baseUnit: 'ORC' },
    observedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 1000).toISOString(),
    category: 'reaction', sourceItemId: 'source', reason: 'Measured move' };
  const module = loadFeedComponent('./components/story-assets.tsx', { mocks: {
    'react-native': { ...makeReactNativeMocks(), AppState: { addEventListener: () => ({ remove() {} }) } },
    './feed-section-state': { FeedSectionState: 'State' }, './ui/SegmentedTabs': { SegmentedTabs: 'Tabs' },
  } });
  const Tabs = componentOf(module, 'StoryAssetTabs');
  const Association = componentOf(module, 'StoryAssociation');
  const Status = componentOf(module, 'StoryAssetStatus');
  const useAssets = module.useStoryAssets as typeof import('./components/story-assets').useStoryAssets;
  let selection!: ReturnType<typeof useAssets>;
  let itemId = 'first';
  const links = [primary, secondary];
  function Harness() {
    selection = useAssets({ entityId: 'entity', currentAssets: links,
      markets: [{ symbol: 'xyz:ORC', price: 40, asOf: new Date(now).toISOString() },
        { symbol: 'coin:orchard-token', price: 4, asOf: new Date(now).toISOString() }] } as unknown as StorySummary,
      undefined, itemId);
    return React.createElement(React.Fragment, null, React.createElement(Tabs, { selection }),
      React.createElement(Status, { selection }),
      React.createElement(Association, { selection, events: [{ itemId: 'source', eventAt: secondary.observedAt,
        text: 'Source headline' }] }));
  }
  const view = await mount(Harness);
  try {
    assert.equal(selection.actionContext?.link.assetId, primary.assetId);
    assert.equal(selection.market?.price, 40);
    const tabs = () => view.root.findAll(node => node.props.accessibilityRole === 'tab' && typeof node.type !== 'string');
    assert.equal(tabs().length, 2);
    await pressNode(tabs()[1], 'Secondary spot asset');
    assert.equal(selection.market?.price, 4);
    assert.equal(selection.actionContext?.link.assetId, secondary.assetId);
    const copy = () => textFromJson({ children: view.toJSON() }).join(' ');
    assert.match(copy(), /Measured move.*Source headline.*11:59:59 UTC/);
    itemId = 'next';
    await act(async () => view.update(React.createElement(Harness)));
    assert.equal(selection.actionContext?.itemId, itemId);
    assert.equal(selection.actionContext?.link.assetId, secondary.assetId);
    await act(async () => { t.mock.timers.tick(1000); });
    assert.equal(tabs().length, 1);
    assert.equal(tabs()[0]!.props.accessibilityState.selected, false);
    assert.equal(selection.market === undefined, true);
    assert.equal(selection.actionContext, undefined);
    assert.doesNotMatch(copy(), /Measured move/);
    await act(async () => view.update(React.createElement(Harness, { key: 'new-account' })));
    assert.equal(selection.market?.price, 40);
    links.length = 0;
    await act(async () => view.update(React.createElement(Harness, { key: 'new-account' })));
    assert.equal(tabs().length, 0);
  } finally { await act(async () => view.unmount()); }
});

test('V5 pinned actions recheck the report and venue, cancel cleanly and never sign', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-31T12:30:00Z') });
  const routes: unknown[] = [];
  const paths: string[] = [];
  let writes = 0;
  let account = 'A';
  let network = 137;
  let solanaEnvironment = 'mainnet';
  let connected = true;
  const sign = () => { writes++; };
  const app = { currentState: 'active', addEventListener(_: string, listener: (state: string) => void) {
    updateApp = listener;
    return { remove() {} };
  } };
  let updateApp: (state: string) => void;
  const link = { role: 'primary', assetId: 'SOL-1', name: 'Solana', symbol: 'SOL', type: 'crypto',
    instrument: { instrumentId: 'solana', currency: 'USD', baseUnit: 'SOL', market: 'spot', provider: 'coingecko' } } as const;
  const context = storyActionContext('entity', 'item', link, Date.now());
  let current = [link] as unknown[];
  const mint = 'So11111111111111111111111111111111111111112';
  const pool = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE';
  const pair = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const condition = '0x' + 'a'.repeat(64);
  const actions: MarketAction[] = [
    { kind: 'swap', label: 'Swap', mint }, { kind: 'spot', label: 'Spot', mint },
    { kind: 'perps', label: 'Perp', symbol: 'SOL-PERP' },
    { kind: 'pool', label: 'SOL/USDC', id: pool, mint, pairMint: pair },
    { kind: 'prediction', label: 'Question?', id: 'question', conditionId: condition, endDate: '2099-01-01T00:00:00Z' },
  ];
  let live = actions;
  let fail = false;
  let hold: Promise<void> | undefined;
  let release!: () => void;
  let quoteTime = 0;
  let checks = 0;
  const Footer = componentOf(loadFeedComponent('./components/story-action-footer.tsx', { mocks: {
    'react-native': { ...makeReactNativeMocks(), AppState: app },
    './ui/FeedSheet': { FeedSheet: ({ detail, children }: { detail: { toolbar: React.ReactNode }; children: React.ReactNode }) =>
      React.createElement('Sheet', {}, detail.toolbar, children) },
    'react-native-svg': { SvgXml: 'Mark' }, '@expo/vector-icons/MaterialIcons': 'Icon',
    '../../home/marketBrandAssets': {}, '../feed-design': { FEED_TOKENS: { colors: {} } },
    '../../perps/pacific.config': { get PACIFIC_ENV() { return solanaEnvironment; } },
    'expo-router': { useRouter: () => ({ push: (route: unknown) => routes.push(route) }) },
    '@/hooks/useWallet': { useWallet: () => ({ connected, address: account, source: 'mwa',
      sessionKey: 'mwa:' + account, signMessage: sign, signTransaction: sign, signAndSendTransaction: sign }) },
    '@/features/chain/useChainSigner': { useChainSigner: () => ({ status: 'ready', privyOwner: account,
      connect: sign, signer: { descriptor: { chain: 'evm', address: account, chainId: network, canSignTypedData: true },
        signTypedData: sign, sendTransaction: sign } }) },
    '../stories.api': { StoryRequestError: Error, fetchStoryItemResponse: async (slug: string, entity: string, item: string) => {
      checks++;
      assert.deepEqual([slug, entity, item], ['solana', 'entity', 'item']);
      return { item: {}, currentAssets: current };
    } },
    '../use-replay': { readFeed: async (path: string) => {
      paths.push(path);
      if (hold) await hold;
      if (fail) throw new Error('offline');
      return { entitySlug: 'solana', asOf: new Date(Date.now() - quoteTime).toISOString(), actions: live,
        partial: false, related: [], failed: [] };
    } },
  } }), 'StoryActionFooter');
  const props = { slug: 'solana', entityId: 'entity', context, active: true, itemId: 'item', revision: 1 };
  const view = await mount(Footer, props);
  const render = async (active = true) => {
    await act(async () => view.update(React.createElement(Footer, { ...props, active })));
    if (active && !find('Close actions')) await press('Act');
  };
  const find = (label: string) => view.root.findAll(node => node.props.accessibilityLabel?.startsWith(label) &&
    typeof node.props.onPress === 'function')[0];
  const press = (label: string) => pressNode(find(label), label);
  const copy = () => textFromJson(view.toJSON()).join(' ');
  try {
    assert.equal(paths.length, 1);
    assert.equal(find('Swap'), undefined);
    await press('Act');
    assert.doesNotMatch(copy(), /\$|\d+%|funding|estimated|fees|\d+¢/i);
    await press('Close actions');
    assert.equal(find('Swap'), undefined);
    await press('Act');
    assert.match(paths[0]!, /^\/feed\/destinations\?subjectType=story&subjectId=solana&assetId=solana&retry=/);
    for (const label of ['Swap', 'Spot', 'Phoenix', 'Meteora', 'Polymarket']) {
      const button = find(label)!;
      await act(async () => { button.props.onPress(); button.props.onPress(); });
      assert.equal(find(label), undefined, 'Successful action dismisses the sheet');
      assert.equal(find('Act')?.props.disabled, true);
      await render(false);
      await render();
    }
    assert.equal(checks, 5);
    assert.deepEqual(routes, [
      { pathname: '/swap', params: { mode: 'buy', token: mint, caller: 'feed' } },
      { pathname: '/spot', params: { token: mint } },
      { pathname: '/markets/phoenix/[symbol]', params: { symbol: 'SOL-PERP' } },
      { pathname: '/markets/meteora/[poolAddress]', params: { poolAddress: pool } },
      { pathname: '/markets/polymarket/market/[slug]', params: { slug: 'question' } },
    ]);
    live = actions.map(a => a.kind === 'prediction' ? { ...a, conditionId: '0x' + 'b'.repeat(64) } : a);
    await press('Polymarket');
    live = actions.map(a => a.kind === 'pool' ? { ...a, pairMint: '11111111111111111111111111111111' } : a);
    await press('Meteora');
    live = actions;
    fail = true;
    await press('Phoenix');
    assert.ok(find('Retry actions') && find('Phoenix'));
    fail = false;
    await press('Retry actions');
    quoteTime = 120_000;
    await press('Spot');
    assert.ok(find('Retry actions'));
    quoteTime = 0;
    await press('Retry actions');
    hold = new Promise<void>(done => { release = done; });
    await press('Phoenix');
    account = 'B';
    await render();
    await act(async () => { release(); });
    hold = new Promise<void>(done => { release = done; });
    await press('Spot');
    await act(async () => { app.currentState = 'background'; updateApp('background'); release(); });
    hold = undefined;
    await act(async () => { app.currentState = 'active'; updateApp('active'); });
    await press('Act');
    current = [{ ...link, assetId: 'SOL-2' }];
    await press('Swap');
    assert.match(copy(), /No actions available/);
    solanaEnvironment = 'testnet';
    await render();
    for (const app of ['Swap', 'Spot', 'Phoenix', 'Meteora']) assert.equal(find(app), undefined);
    assert.ok(find('Polymarket'));
    network = 1;
    await render();
    assert.equal(find('Polymarket'), undefined);
    assert.match(copy(), /No actions available/);
    solanaEnvironment = 'mainnet';
    current = [link];
    await render();
    assert.ok(find('Phoenix'));
    hold = new Promise<void>(done => { release = done; });
    await press('Phoenix');
    assert.equal(find('Phoenix')?.props.disabled, true, 'validation in flight before disconnect');
    connected = false;
    await render();
    await act(async () => { release(); });
    assert.equal(routes.length, 5, 'wallet disconnected during delayed revalidation');
    assert.match(copy(), /No actions available/);
    connected = true;
    hold = undefined;
    await render();
    hold = new Promise<void>(done => { release = done; });
    await press('Phoenix');
    assert.equal(find('Phoenix')?.props.disabled, true, 'validation in flight before withdrawal');
    live = actions.filter(action => action.kind !== 'perps');
    await act(async () => { release(); });
    assert.equal(routes.length, 5, 'withdrawn destination must not navigate');
    assert.equal(find('Phoenix'), undefined);
    hold = undefined;
    network = 137;
    live = actions.map(action => action.kind !== 'prediction' ? action
      : { ...action, endDate: new Date(Date.now() + 2000).toISOString() });
    await render(false);
    await render();
    hold = new Promise<void>(done => { release = done; });
    await press('Polymarket');
    assert.equal(find('Polymarket')?.props.disabled, true);
    await act(async () => { t.mock.timers.tick(2001); release(); });
    assert.equal(routes.length, 5, 'expired offer cannot navigate on delayed completion');
    assert.equal(find('Polymarket'), undefined);
    hold = new Promise<void>(done => { release = done; });
    const dismiss = find('Close actions')!.props.onPress;
    await press('Spot');
    assert.equal(find('Spot')?.props.disabled, true);
    await act(async () => { dismiss(); });
    await act(async () => { release(); });
    assert.equal(routes.length, 5, 'closing the sheet cancels a pending check');
    hold = undefined;
    live = actions;
    const secondary = { ...link, role: 'secondary', category: 'reaction', sourceItemId: 'item', reason: 'Reaction',
      observedAt: new Date(Date.now() - 1000).toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString() } as const;
    props.context = storyActionContext('entity', 'item', secondary, Date.now());
    current = [{ ...secondary, expiresAt: new Date(Date.now() + 500).toISOString() }];
    await render();
    const before = paths.length;
    await press('Phoenix');
    assert.equal(paths.length, before, 'a changed expiry voids the tap before the venue read');
    assert.match(copy(), /No actions available/);
    assert.equal(routes.length, 5);
    assert.equal(writes, 0);
  } finally { await act(async () => view.unmount()); }
});

test('V5 Story shares daily items with Reports and returns from evidence without navigation', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T16:00:00Z') });
  const opened: string[] = [];
  const routes: string[] = [];
  const offsets: number[] = [];
  const Scroll = React.forwardRef(function StoryScroll(props: PropsTable, ref) {
    React.useImperativeHandle(ref, () => ({ scrollTo: ({ y }: { y: number }) => offsets.push(y) }));
    return React.createElement('ScrollView', props);
  });
  const story = { name: 'Orchard', storySlug: 'orchard', markets: [] };
  let resume!: (state: string) => void;
  let retries = 0;
  const itemId = 'selected';
  const eventAt = '2026-12-10T01:10:00Z';
  const source = { kind: 'original', itemId, label: 'Document', publisher: 'Example', link: 'https://example.org/', publishedAt: '2026-12-09T23:15:00Z' };
  const older = { id: itemId, itemId, revision: '3', eventAt, text: 'Original text',
    itemAssets: [{ role: 'secondary', name: 'Historic asset', symbol: 'OLD', assetId: 'old', sourceItemId: itemId,
      reason: 'Earlier reaction', observedAt: eventAt, expiresAt: '2026-12-12T01:10:00Z', instrument: null }],
    report: { headline: 'Selected', summary: 'Summary', context: 'Context', interpretation: 'Likely',
      uncertainty: 'Unclear', whatToWatch: 'Next release' },
    sources: [source, { ...source, label: 'Price', link: null, measurement: {
      value: 18, unit: 'USD', period: '1h', through: eventAt } }] };
  const newer = { id: 'new', eventAt: '2026-12-10T12:00:00Z', text: 'Newer' };
  const paragraph = 'A company sold a portion of its holdings. '.repeat(6).trim();
  const plain = { id: itemId, eventAt, text: paragraph };
  let opening: typeof older | typeof plain = plain;
  let earlier = 0;
  let unavailable = false;
  let empty = false;
  let pageFilled = false;
  const Story = componentOf(loadFeedComponent('./StoryScreen.tsx', { mocks: {
    './feed-home': { isFeedV5Enabled: () => true },
    'react-native': { ...makeReactNativeMocks(), RefreshControl: 'RefreshControl', ScrollView: Scroll,
      Linking: { openURL: async (url: string) => { opened.push(url); } },
      AppState: { addEventListener: (_: string, callback: typeof resume) => { resume = callback; return { remove() {} }; } } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    'expo-router': { useLocalSearchParams: () => ({ slug: 'orchard', itemId }), useRouter: () => ({
      replace: (route: { params: { tab: string } }) => routes.push(route.params.tab) }) },
    '@react-navigation/native': { useIsFocused: () => true },
    './components/feed-notifications': { AlertSettings: 'Alerts' },
    './components/StoryMarketsSection': { StoryMarketsSection: 'Chart' },
    './components/latest-destinations': { StoryDestinations: 'StoryActions' },
    './components/update-detail': { UpdateDetail: 'Update' },
    './use-story-detail': { useStoryDetail: (slug: string, opts: { itemId: string }) => {
      assert.equal(slug, 'orchard');
      assert.equal(opts.itemId, itemId);
      const [expanded, setExpanded] = React.useState(true);
      const earlierPage = Array.from({ length: 15 }, (_, n) => ({ ...newer, id: String(n), text: 'Newer ' + n }));
      const before = opening === plain ? earlierPage.slice(0, 14) : pageFilled ? earlierPage : [newer];
      // The first older page overlapped one item, leaving 14 new rows.
      const after = Array.from({ length: opening !== plain || !earlier ? 0 : earlier === 1 ? 14 : 16 }, (_, n) =>
        ({ id: 'history-' + n, eventAt: '2026-12-09T18:00:00Z', text: 'History ' + n }));
      const hasMore = opening === plain && earlier < 2;
      const pagination = { hasMore, nextOffset: hasMore ? (earlier + 1) * 15 : null };
      return { detail: unavailable ? null : { story, events: empty ? [] : [...before, opening, ...after], pagination },
        error: unavailable, unavailable, selectedEvent: opening, expanded, retry: () => { retries++; },
        loadEarlierMemories: () => { earlier++; },
        selectEvent: (_: unknown, next: boolean) => setExpanded(next) };
    } },
    './feed-stories': {}, './use-timeline': { useReadingKey: () => 'reader' }, './use-reduced-motion': { useReducedMotion: () => false },
    './components/feed-section-state': { FeedSectionState: 'State' }, './feed-section-state': { FeedSectionState: 'State' },
  } }), 'default');
  const view = await mount(Story);
  const rerender = () => act(async () => { view.update(React.createElement(Story)); });
  try {
    const copy = () => textFromJson(view.toJSON()).join(' ').replace(/\s+/g, ' ');
    const lead = view.root.findByProps({ children: paragraph });
    assert.equal(styleOfNode(lead).fontSize, 17, 'A text-only response is never a display headline');
    assert.equal(lead.props.numberOfLines, undefined);
    assert.equal(copy().split(paragraph).length, 2, 'The opening paragraph is not repeated below the chart');
    assert.equal(view.root.findAllByType('Chart' as never).length, 0);
    assert.doesNotMatch(copy(), /Load earlier/);
    await pressNode(view.root.findByProps({ accessibilityLabel: 'Open story reports and evidence' }), 'Reports');
    await pressNode(view.root.findByProps({ children: 'Load earlier' }).parent!, 'Load older entity items');
    assert.equal(earlier, 1);
    await rerender();
    assert.match(copy(), /History 0.*History 13/);
    await pressNode(view.root.findByProps({ children: 'Load earlier' }).parent!, 'Fill a partial page');
    await rerender();
    assert.match(copy(), /History 14/, 'The last item on a partially filled page must not be skipped');
    await pressNode(view.root.findByProps({ children: 'Load earlier' }).parent!, 'Open the final page');
    assert.match(copy(), /History 15/);
    assert.equal(earlier, 2);
    await pressNode(view.root.findByProps({ children: 'Done' }).parent!, 'Close Reports');
    assert.doesNotMatch(copy(), /History/);
    opening = older;
    await rerender();
    assert.match(copy(), /Orchard.*9 December 2026.*Selected.*Summary.*Today.*10 Dec.*Newer/);
    assert.equal(styleOfNode(view.root.findByProps({ children: 'Selected' })).fontSize, 390 * .107);
    assert.equal((copy().match(/Summary/g) ?? []).length, 1);
    assert.doesNotMatch(copy(), /Earlier reaction|Document/);
    const originalReader = view.root.findByType('AnimatedScroll' as never);
    assert.equal(originalReader.props.contentContainerStyle.paddingBottom, 32);
    const dayStart = () => originalReader.find(node => node.props.item?.day === '2026-12-10').props.start;
    const initialTop = dayStart();
    assert.equal(originalReader.findAll(node => node.props.style?.height === 232).length, 0);
    await pressNode(view.root.findByProps({ accessibilityLabel: 'Open story reports and evidence' }), 'Reports');
    assert.match(copy(), /Newer.*01:10 UTC.*Selected.*Summary.*Context.*Likely.*Unclear.*What to watch.*Next release/);
    assert.equal(view.root.findAllByType('Alerts' as never).length, 0);
    assert.equal(view.root.findAllByType('StoryActions' as never).length, 0);
    const cards = view.root.findAll(node => !!node.props.onPosition);
    cards[0]!.props.onPosition(200);
    cards[1]!.props.onPosition(440);
    assert.deepEqual(offsets, [428]);
    assert.doesNotMatch(copy(), /Earlier reaction/);
    await pressNode(view.root.findByProps({ accessibilityLabel: 'View evidence' }), 'Evidence');
    assert.match(copy(), /Original text.*Document.*18 USD.*Price/);
    assert.match(copy(), /Assets at the time of this report.*Historic asset.*Earlier reaction.*Source update Selected.*Recorded expiry/);
    assert.equal(view.root.findAllByProps({ accessibilityRole: 'tablist' }).length, 0);
    await pressNode(view.root.findByProps({ accessibilityRole: 'link' }), 'Document');
    resume('active');
    assert.equal(retries, 1);
    await rerender();
    assert.deepEqual(opened, ['https://example.org/']);
    assert.deepEqual(routes, []);
    assert.match(copy(), /Summary.*Document/);
    const secondary = { role: 'secondary', assetId: '22222222-2222-4222-8222-222222222222',
      symbol: 'ABC', name: 'Orchard token', sourceItemId: itemId, reason: 'New association',
      observedAt: new Date(Date.now() - 60000).toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString(),
      instrument: { provider: 'coingecko', market: 'spot', instrumentId: 'orchard-token', currency: 'USD' } };
    const primary = { role: 'primary', assetId: '11111111-1111-4111-8111-111111111111', symbol: 'ABC', name: 'Orchard',
      instrument: { provider: 'hyperliquid', market: 'perp', instrumentId: 'xyz:ABC', currency: 'USD' } };
    Object.assign(story, { entityId: 'orchard-id', currentAssets: [primary, secondary], markets: [
      { symbol: 'coin:orchard-token', price: 3, rank: 1, asOf: new Date().toISOString() },
      { symbol: 'xyz:ABC', price: 17, rank: 2, asOf: new Date().toISOString() },
    ] });
    await rerender();
    const chart = () => view.root.findByType('Chart' as never);
    const originalChart = chart();
    const footer = () => view.root.findByType('PinnedStoryActions' as never);
    assert.equal(footer().props.context.link.assetId, primary.assetId);
    assert.equal(footer().props.itemId, older.itemId);
    assert.ok(footer().parent === originalReader.parent?.parent?.parent, 'Footer outside the scrolling reader');
    assert.equal(chart().props.readerMode, true);
    assert.equal(chart().props.reports.instrument.assetId, primary.assetId);
    assert.equal(chart().props.market.price, 17);
    assert.equal(dayStart(), initialTop);
    await pressNode(view.root.findByProps({ children: 'Done' }).parent!, 'Close evidence');
    await pressNode(view.root.findByProps({ accessibilityLabel: 'Orchard token (ABC Spot)' }), 'Switch to the related spot instrument');
    assert.ok(originalReader === view.root.findByType('AnimatedScroll' as never));
    await pressNode(view.root.findByProps({ accessibilityLabel: 'Open story reports and evidence' }), 'Reports');
    await pressNode(view.root.findByProps({ accessibilityLabel: 'View evidence' }), 'Reopen evidence');
    assert.equal(footer().props.context.link.assetId, secondary.assetId);
    assert.notEqual(chart(), originalChart);
    assert.equal(chart().props.reports.instrument.assetId, secondary.assetId);
    assert.equal(chart().props.reports.instrument.provider, 'coingecko');
    assert.equal(chart().props.reports.instrument.instrumentId, 'orchard-token');
    assert.equal(chart().props.market.price, 3);
    assert.equal(chart().props.reports.selected.id, itemId);
    assert.match(copy(), /New association.*Earlier reaction/);
    Object.assign(story, { currentAssets: [primary] });
    await rerender();
    assert.equal(view.root.findAllByType('Chart' as never).length, 0);
    assert.equal(view.root.findByType('State' as never).props.title, 'Selected asset is no longer available');
    assert.ok(originalReader.findAll(node => node.props.style?.height === 232).length);
    assert.equal(dayStart(), initialTop + 232 * .9, 'Day pins at the top after the nonsticky unavailable chart slot');
    assert.doesNotMatch(copy(), /New association/);
    assert.match(copy(), /Earlier reaction/);
    Object.assign(story, { currentAssets: [] });
    await rerender();
    await pressNode(view.root.findByType('Modal' as never).findByProps({ children: 'Selected' }).parent!, 'Collapse');
    assert.doesNotMatch(copy(), /Context|Document/);
    assert.equal((copy().match(/Summary/g) ?? []).length, 1, 'Opening summary survives evidence collapse');
    pageFilled = true;
    await rerender();
    assert.match(copy(), /Newer 13/);
    assert.doesNotMatch(copy(), /Newer 14/, 'A selected older report counts toward the Story limit');
    assert.match(copy(), /Show newer.*Selected/);
    await pressNode(view.root.findByProps({ children: 'Show newer' }).parent!, 'Newer page');
    assert.match(copy(), /Newer 14/, 'All 15 newer items remain accessible in Reports');
    assert.equal((copy().match(/Selected/g) ?? []).length, 1, 'Only the current story title remains');
    await pressNode(view.root.findByProps({ children: 'Load earlier' }).parent!, 'Earlier page');
    await pressNode(view.root.findByType('Modal' as never).findByProps({ children: 'Selected' }).parent!, 'Expand');
    assert.match(copy(), /Selected.*Summary/);
    empty = true;
    await rerender();
    assert.equal(view.root.findByType('State' as never).props.title, 'No updates yet');
    unavailable = true;
    await rerender();
    assert.equal(view.root.findByType('State' as never).props.title, 'This update is unavailable');
    await pressNode(view.root.findByProps({ accessibilityLabel: 'Open Stories' }), 'Open Stories');
    assert.deepEqual(routes, ['Stories']);
  } finally { await act(async () => view.unmount()); }
});

test('Latest detail fits short posts and keeps the toolbar outside its bounded scroll body', async () => {
  const insets = { top: 30, bottom: 24, left: 0, right: 0 };
  const UpdateDetail = componentOf(loadFeedComponent('./components/update-detail.tsx', { mocks: {
    'react-native-safe-area-context': { useSafeAreaInsets: () => insets },
    'expo-router': { useRouter: () => ({}) }, '@expo/vector-icons/MaterialIcons': 'Icon', 'expo-image': {},
    './latest-destinations': { LatestDestinations: 'Destinations' },
    '../use-replay': { useReplay: () => ({ assets: [], lines: [] }) },
    '../inline-replay': { comparable: () => [] }, '../takeAction.routes': { resolveActions: () => [] },
    '../timeline': { sampleTimeline: true }, '../feed-stories': {}, './inline-chart': {}, './feed-section-state': {},
  } }), 'UpdateDetail');
  const post = { id: 'sol', entityName: 'Solana', headline: 'SOL', publishedAt: '2026-12-14', body: 'Short post' };
  let closed = 0;
  const props = { active: true, now: new Date(), reduced: false, post, onClose: () => { closed++; } };
  const renderer = await mount(UpdateDetail, props);
  const backdrop = renderer.root.findByProps({ testID: 'feed-sheet-backdrop' });
  assert.equal(styleOfNode(backdrop).opacity, 0.72);
  const viewWith = (property: string) => renderer.root.findAllByType('View' as never)
    .find(view => property in styleOfNode(view));
  assert.equal(styleOfNode(viewWith('justifyContent')).justifyContent, 'flex-end');
  const sheet = viewWith('maxHeight');
  assert.ok(sheet);
  assert.equal(styleOfNode(sheet).height, undefined);
  assert.equal(styleOfNode(sheet).maxHeight, 844 * 0.94);
  const toolbar = viewWith('borderBottomWidth');
  assert.ok(toolbar);
  assert.equal(styleOfNode(toolbar).minHeight, 56);
  assert.equal(styleOfNode(toolbar).borderBottomWidth, 1);
  assert.ok(toolbar.findByProps({ children: 'Latest update' }));
  const close = toolbar.findByProps({ accessibilityLabel: 'Close update' });
  assert.equal(close.props.accessibilityRole, 'button');
  assert.equal(styleOfNode(close).width, 44);
  const scroll = sheet.findByType('ScrollView' as never);
  assert.equal(styleOfNode(scroll).flexGrow, 0);
  assert.equal(styleOfNode(scroll).flexShrink, 1);
  assert.equal(scroll.findAllByProps({ accessibilityLabel: 'Close update' }).length, 0);
  assert.ok(scroll.findByProps({ children: post.body }));
  const body = styleOfNode(scroll.findAllByType('View' as never)[0]);
  assert.equal(body.paddingLeft, 16);
  assert.equal(body.paddingTop, 16);
  assert.equal(body.paddingBottom, 28 + insets.bottom);
  insets.top = 64;
  const longer = { ...post, body: 'More text. '.repeat(500) };
  await act(async () => renderer.update(React.createElement(UpdateDetail, { ...props, post: longer })));
  assert.equal(styleOfNode(sheet).maxHeight, 844 - insets.top);
  assert.ok(scroll.findByProps({ children: longer.body }));
  await pressNode(close, 'Close update');
  await pressNode(backdrop, 'Backdrop');
  assert.equal(closed, 2);
});

test('Latest keeps a paused comparison above the native sheet and never offers a different market during refresh', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const assets = ['hyperliquid', 'solana'].map(assetKey => ({ assetKey, symbol: assetKey, chart: {} }));
  const lines = assets.map(asset => ({ asset, history: { points: [1, 2, 3, 4] } }));
  let loading = false;
  let failed = false;
  const Detail = componentOf(loadFeedComponent('./components/update-detail.tsx', { mocks: {
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }) },
    'expo-router': {}, '../takeAction.routes': {}, '../timeline': {}, '../feed-stories': {},
    './update-header': { Identity: 'Identity' }, './feed-section-state': { FeedSectionState: 'ErrorState' }, './inline-chart': { InlineChart: 'Chart' },
    './latest-destinations': { LatestDestinations: 'Destinations' },
    './ui/FeedSheet': { FeedSheet: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
      React.createElement('Sheet', {}, visible ? children : null) },
    './ui/SegmentedTabs': { SegmentedTabs: 'Tabs' },
    '../use-replay': { useReplay: () => ({
      assets, lines: loading || failed ? lines.slice(0, 1) : lines, loading,
      states: { solana: { history: failed ? 'error' : loading ? 'loading' : 'ready' } },
    }) },
    '../inline-replay': {
      comparable: () => loading || failed ? [] : lines,
      playback: (current: { index: number }, command: string) => ({
        index: command === 'toggle' ? 0 : current.index + 1, playing: true,
      }),
    },
  } }), 'UpdateDetail');
  const props = { now: new Date(), active: true, reduced: false, onClose: () => {} };
  const renderer = await mount(Detail, props);
  const node = (name: string) => renderer.root.findByType(name as never);
  const sheet = node('Sheet');
  const render = async (active: boolean) => act(async () => renderer.update(React.createElement(Detail,
    { ...props, active, post: { id: 'update', body: 'Body', headline: 'Headline' } })));
  await render(true);
  assert.equal(node('Sheet'), sheet);
  const tabs = () => renderer.root.findAllByType('Tabs' as never);
  const measure = (height: number) => act(async () =>
    node('Chart').parent!.props.onLayout({ nativeEvent: { layout: { height } } }));
  const pending = () => renderer.root.findAllByProps({ accessibilityLabel: 'Loading price history' });
  await measure(395);
  loading = true;
  await act(async () => tabs()[0]!.props.onChange('solana'));
  assert.equal(styleOfNode(pending()[0]).height, 395);
  assert.equal(renderer.root.findAllByType('Chart' as never).length, 0);
  loading = false;
  failed = true;
  await render(true);
  assert.equal(pending().length, 0);
  assert.equal(node('ErrorState').props.title, 'Price history unavailable');
  failed = false;
  await render(true);
  await act(async () => tabs()[0]!.props.onChange(tabs()[0]!.props.options[2].key));
  await measure(510);
  loading = true;
  await act(async () => tabs()[1]!.props.onChange('since'));
  assert.equal(styleOfNode(pending()[0]).height, 510);
  assert.equal(renderer.root.findAllByType('Chart' as never).length, 0);
  assert.equal(node('Destinations').props.assets.length, 0);
  assert.equal(node('Destinations').props.comparing, true);
  loading = false;
  await render(true);
  assert.equal(pending().length, 0);
  assert.equal(node('Chart').parent!.props.style, undefined);
  await act(async () => node('Destinations').props.onExpand('solana'));
  await act(async () => node('Chart').props.play());
  await act(async () => { t.mock.timers.tick(300); });
  assert.equal(node('Chart').props.index, 1);
  await render(false);
  assert.equal(renderer.root.findAllByType('Chart' as never).length, 0);
  await act(async () => { t.mock.timers.tick(900); });
  await render(true);
  assert.equal(tabs()[1]!.props.value, 'since');
  assert.equal(node('Chart').props.index, 1);
  assert.equal(node('Chart').props.playing, false);
  assert.equal(node('Destinations').props.expanded, 'solana');
  assert.equal(node('Destinations').props.comparing, true);
  await act(async () => renderer.unmount());
});

test('Activity offers every mint when tiles are tiny and falls back to volume when all changes are missing', async () => {
  const Heatmap = componentOf(loadFeedComponent('./components/activity-heatmap.tsx', { mocks: {
    '../feed-tokens': { FEED_TOKENS: { colors: {} } }, '../feed-format': { formatFeedUsd: (n: number) => '$' + n },
    './token-treemap': { TokenTreemap: 'Map' },
  } }), 'ActivityHeatmap');
  const tokens = Array.from({ length: 7 }, (_, i) => ({
    address: String(i + 1).repeat(32), symbol: 'Punch', name: 'Punch', volumeUsd: 10 - i,
    priceChangePct: i ? null : 0, changeScope: i ? undefined : 'top pool',
  }));
  const opened: string[] = [];
  const props = { tokens, interval: '1h', stale: false, open: (id: string) => opened.push(id) };
  const renderer = await mount(Heatmap, props);
  const root = renderer.root;
  const buttons = () => root.findAllByType('Pressable' as never);
  const pressText = (text: string) => pressNode(buttons().find(b => b.findAllByProps({ children: text }).length), text);
  assert.ok(root.findByType('Map' as never));
  await pressText('View list');
  assert.match(JSON.stringify(renderer.toJSON()), /0\.00%/);
  await pressNode(buttons().at(-1), 'Smallest tile');
  assert.deepEqual(opened, [tokens[6]!.address]);
  await pressText('Show map');
  const unavailable = tokens.map(t => ({ ...t, priceChangePct: null, changeScope: undefined }));
  await act(async () => renderer.update(React.createElement(Heatmap, { ...props, tokens: unavailable })));
  assert.equal(root.findAllByType('Map' as never).length, 0);
  assert.doesNotMatch(JSON.stringify(renderer.toJSON()), /0\.00%/);
  await pressText('View all 7 tokens');
  await pressNode(buttons()[5], 'Sixth mint');
  assert.equal(opened[1], tokens[5]!.address);
  await act(async () => renderer.unmount());
});

const listNow = Date.parse('2026-12-18T13:27:00Z');
function listReport(id: string, age: number, entitySlug = 'bitcoin') {
  return { id, headline: 'Report ' + id, entityName: 'Bitcoin', entitySlug, publishedAt: new Date(listNow - age).toISOString() };
}

function latestHarness(read: (signal: AbortSignal, cursor?: string | null, ids?: string[]) => Promise<unknown>) {
  const source = {
    ...loadFeedModule('./timeline.ts', { mocks: {
      '@myboon/shared/latest-updates': {}, '@/lib/api': {}, './latest-updates.api': {}, './latest-updates': {},
    } }),
    timeline: read,
  };
  const hooks = loadFeedModule('./use-timeline.ts', { mocks: {
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval() {} },
    '@/hooks/useWallet': {}, './use-reader-id': {}, '@react-native-async-storage/async-storage': {},
    './timeline': source,
  } });
  return componentOf(loadFeedComponent('./components/latest-list.tsx', { mocks: {
    'react-native': { ...makeReactNativeMocks(), RefreshControl: 'RefreshControl', FlatList: (props: {
      data: {key: string}[]; renderItem: (args: unknown) => React.ReactNode;
      ListHeaderComponent: React.ReactNode; ListFooterComponent: React.ReactNode; ListEmptyComponent: React.ReactNode;
    }) => React.createElement('FlatList', props, props.ListHeaderComponent,
      props.data.length ? props.data.map(item => React.createElement(React.Fragment, { key: item.key }, props.renderItem({ item })))
        : props.ListEmptyComponent, props.ListFooterComponent) },
    '../use-timeline': hooks, '../timeline': source, '@expo/vector-icons/MaterialIcons': 'Icon',
    './update-header': { Identity: 'Identity' }, './feed-section-state': { FeedSectionState: 'State' },
    './LatestReader': { LatestReader: 'Reader' }, './LatestMarket': { LatestMarket: 'Market' },
    './LatestTicks': loadFeedComponent('./components/LatestTicks.tsx', { mocks: { 'react-native-gesture-handler': {} } }),
  } }), 'LatestList');
}

test('Latest progressively groups overlapping pages, includes cutoff ties and keeps unclassified reports distinct', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: listNow });
  const boundary = 48 * 3_600_000;
  const cursors: unknown[] = [];
  let finish!: () => void;
  const List = latestHarness(async (_, cursor) => {
    cursors.push(cursor);
    if (!cursor) return { updates: [listReport('a', 0), listReport('b', 0, ''), listReport('c', 2, '')], nextCursor: 'second' };
    if (cursor === 'second') {
      await new Promise<void>(resolve => { finish = resolve; });
      return { updates: [listReport('c', 2, ''), listReport('y', boundary)], nextCursor: 'third' };
    }
    return { updates: [listReport('x', boundary), listReport('old', boundary + 1)], nextCursor: 'past' };
  });
  const view = await mount(List, { active: true, storageKey: 'a' });
  const groups = () => view.root.findByType('FlatList' as never).props.data;
  assert.deepEqual(cursors, [null, 'second']);
  assert.equal(groups().length, 3);
  assert.ok(textNodes(view).includes('Report a'), 'the first page is readable while the second is pending');
  await act(async () => finish());
  assert.deepEqual(cursors, [null, 'second', 'third']);
  assert.deepEqual(Array.from(groups(), (g: any) => Array.from(g.items, (post: any) => post.id)), [['b'], ['a', 'y', 'x'], ['c']]);
  assert.equal(view.root.findAllByType('Market' as never).length, 3);
  assert.equal(view.root.findAllByType('View' as never).filter(n => n.props.accessibilityRole === 'adjustable').length, 1);
  assert.doesNotMatch(textNodes(view).join(' '), /Saved|Resume|visit|bookmark/i);
  assert.equal(view.root.findByType('FlatList' as never).props.ListHeaderComponent, null);
  await act(() => view.unmount());
});

test('Android list Ticks activate on touch-down, keep the last point and leave modal Ticks on native responders', async () => {
  const native = makeReactNativeMocks();
  const gesture = {
    minDuration(ms: number) { assert.equal(ms, 0); return this; },
    maxDistance() { return this; },
    shouldCancelWhenOutside(cancel: boolean) { assert.equal(cancel, false); return this; },
    runOnJS() { return this; },
    onStart(fn: unknown) { Object.assign(this, { start: fn }); return this; },
    onTouchesMove(fn: unknown) { Object.assign(this, { move: fn }); return this; },
    onFinalize(fn: unknown) { Object.assign(this, { finish: fn }); return this; },
  };
  const Ticks = componentOf(loadFeedComponent('./components/LatestTicks.tsx', { mocks: {
    'react-native': { ...native, Platform: { ...native.Platform, OS: 'android' } },
    'react-native-gesture-handler': { Gesture: { LongPress: () => gesture }, GestureDetector: 'Detector' },
  } }), 'LatestTicks');
  const selections: number[] = [];
  const interactions: boolean[] = [];
  const props = { items: Array.from({ length: 5 }, (_, i) => listReport(String(i), i)),
    index: 0, onSelect: (i: number) => selections.push(i) };
  const view = await mount(Ticks, { ...props, onInteraction: (held: boolean) => interactions.push(held) });
  const handlers = () => view.root.findByType('Detector' as never).props.gesture;
  const dial = () => view.root.findByProps({ accessibilityRole: 'adjustable' }).props;
  assert.equal(dial().onResponderGrant, undefined);
  await act(() => handlers().start({ y: 18 }));
  await act(() => handlers().move({ changedTouches: [{ y: 70 }], numberOfTouches: 1 }));
  await act(() => handlers().finish({ y: 135 }, true));
  await act(() => handlers().start({ y: 18 }));
  await act(() => handlers().finish({ y: 135 }, false));
  await act(() => dial().onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } }));
  assert.deepEqual(selections, [2, 4, 1]);
  assert.deepEqual(interactions, [true, false, true, false]);
  await act(() => view.update(React.createElement(Ticks, props)));
  assert.equal(view.root.findAllByType('Detector' as never).length, 0);
  assert.equal(typeof dial().onResponderGrant, 'function');
  await act(() => view.unmount());
});

test('Ticks use the final coordinate once, even when moves are coalesced, and discard cancelled releases', async () => {
  const Ticks = componentOf(loadFeedComponent('./components/LatestTicks.tsx', { mocks: { 'react-native-gesture-handler': {} } }), 'LatestTicks');
  const choices: number[] = [];
  const interactions: boolean[] = [];
  const view = await mount(Ticks, {
    items: Array.from({ length: 20 }, (_, i) => listReport(String(i), i)),
    index: 0, onSelect: (i: number) => choices.push(i), onInteraction: (held: boolean) => interactions.push(held),
  });
  const dial = () => view.root.findByProps({ accessibilityRole: 'adjustable' }).props;
  const touch = (locationY: number, identifier = 'first') => ({ nativeEvent: { locationY, identifier } });
  await act(() => {
    dial().onResponderGrant(touch(18));
    dial().onResponderMove(touch(70));
    dial().onTouchEnd(touch(32, 'other'));
    dial().onResponderRelease(touch(125));
    dial().onTouchEnd(touch(50));
  });
  assert.deepEqual(choices, [10, 19]);
  await act(() => {
    dial().onResponderGrant(touch(18));
    dial().onTouchEnd(touch(125));
    dial().onResponderRelease(touch(50));
    dial().onResponderGrant(touch(18));
    dial().onTouchCancel(touch(125));
    dial().onResponderTerminate(touch(125));
    dial().onTouchEnd(touch(125));
  });
  assert.deepEqual(choices, [10, 19, 19]);
  assert.deepEqual(interactions, [true, false, true, false, true, false]);
  await act(() => view.unmount());
});

test('Ticks and chart share selection, open either exact headline once and preserve ID through held refresh', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: listNow });
  let rows = [listReport('a', 1), listReport('b', 2), listReport('c', 3)];
  const List = latestHarness(async () => ({ updates: rows, nextCursor: null }));
  const props = { active: true, storageKey: 'reader' };
  const view = await mount(List, props);
  const list = () => view.root.findByType('FlatList' as never).props;
  const dial = () => view.root.findByProps({ accessibilityRole: 'adjustable' }).props;
  const market = () => view.root.findByType('Market' as never).props;
  const reader = () => view.root.findByType('Reader' as never).props;
  const headlines = () => view.root.findAllByType('Pressable' as never).map(node => node.props).filter(props => props.accessibilityState);
  await act(() => dial().onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } }));
  assert.equal(market().index, 1);
  await act(() => dial().onResponderGrant({ nativeEvent: { locationY: -20 } }));
  assert.equal(market().index, 0);
  assert.equal(list().scrollEnabled, false);
  assert.equal(list().refreshControl.props.enabled, false);
  await act(() => dial().onResponderMove({ nativeEvent: { locationY: 170 } }));
  await act(() => dial().onResponderTerminate());
  assert.equal(list().scrollEnabled, true);
  assert.equal(list().refreshControl.props.enabled, true);
  assert.equal(market().index, 2);
  await act(() => dial().onResponderGrant({ nativeEvent: { locationY: 140 } }));
  await act(() => dial().onResponderRelease());
  assert.equal(list().scrollEnabled, true);
  assert.equal(list().refreshControl.props.enabled, true);
  assert.deepEqual(headlines().map(p => p.accessibilityState.selected), [false, true]);
  await act(() => { headlines()[0]!.onPress(); headlines()[1]!.onPress(); });
  assert.equal(reader().initialId, 'b');
  await act(() => reader().onClose());
  await act(() => headlines()[1]!.onPress());
  assert.equal(reader().initialId, 'c');
  await act(() => reader().onClose());
  await act(() => market().onSelect(1));
  rows = [listReport('new', 0), ...rows];
  await act(() => list().onTouchStart());
  await act(async () => list().refreshControl.props.onRefresh());
  assert.equal(market().items.length, 3);
  await act(() => list().onTouchCancel());
  assert.equal(market().index, 2);
  assert.equal(market().items[2].id, 'b');
  await act(() => view.update(React.createElement(List, { ...props, storageKey: 'wallet' })));
  assert.equal(market().index, 0);
  await act(() => view.unmount());
});

test('Latest retries an older link outside the window and keeps previous reports on a failed refresh', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: listNow });
  let fail = false;
  let attempts = 0;
  const List = latestHarness(async (_, cursor, ids) => {
    if (ids) return { updates: attempts++ ? [listReport('archive', 99 * 3_600_000)] : [] };
    if (cursor) throw Error('offline');
    return { updates: [listReport(fail ? 'replaced' : 'first', 1)], nextCursor: fail ? 'missing' : null };
  });
  const view = await mount(List, { active: true, storageKey: 'a', updateId: 'archive' });
  const state = () => view.root.findByType('State' as never).props;
  assert.equal(state().title, 'This update is unavailable');
  await act(async () => state().onRetry());
  const reader = view.root.findByType('Reader' as never).props;
  assert.equal(reader.initialId, 'archive');
  await act(() => reader.onClose());
  const before = textNodes(view);
  fail = true;
  t.mock.timers.tick(3_600_000);
  await act(async () => view.root.findByType('FlatList' as never).props.refreshControl.props.onRefresh());
  assert.equal(state().title, 'Updates unavailable');
  assert.deepEqual(textNodes(view), before);
  await act(() => view.unmount());
});

test('Latest replaces warm direct links and ignores a late response for the previous ID', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: listNow });
  let finish!: () => void;
  const links: string[] = [];
  const List = latestHarness(async (_, _cursor, ids) => {
    if (!ids) return { updates: [], nextCursor: null };
    const id = ids[0]!;
    links.push(id);
    if (id === 'old') await new Promise<void>(resolve => { finish = resolve; });
    return { updates: [listReport(id, 1)], nextCursor: null };
  });
  const props = { active: true, storageKey: 'reader' };
  const view = await mount(List, { ...props, updateId: 'old' });
  const link = (updateId: string) => act(async () => view.update(React.createElement(List, { ...props, updateId })));
  await link('second');
  await act(async () => finish());
  assert.equal(view.root.findByType('Reader' as never).props.initialId, 'second');
  await link('third');
  assert.equal(view.root.findByType('Reader' as never).props.initialId, 'third');
  assert.deepEqual(links, ['old', 'second', 'third']);
  await act(() => view.unmount());
});

test('Latest resumes a failed continuation and skips a fresh read on tab return', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: listNow });
  let fail = true;
  const cursors: unknown[] = [];
  const List = latestHarness(async (_, cursor) => {
    cursors.push(cursor);
    if (!cursor) return { updates: [listReport('a', 1)], nextCursor: 'tail' };
    if (fail) throw Error('offline');
    return { updates: [listReport('b', 2)], nextCursor: null };
  });
  const props = { active: true, storageKey: 'reader' };
  const view = await mount(List, props);
  const retry = view.root.findByType('State' as never).props;
  assert.equal(retry.title, 'Older updates unavailable');
  fail = false;
  await act(async () => retry.onRetry());
  await act(() => view.update(React.createElement(List, { ...props, active: false })));
  await act(() => view.update(React.createElement(List, props)));
  assert.deepEqual(cursors, [null, 'tail', 'tail']);
  await act(async () => view.root.findByType('FlatList' as never).props.refreshControl.props.onRefresh());
  assert.deepEqual(cursors, [null, 'tail', 'tail', null]);
  assert.equal(view.root.findByType('Market' as never).props.items.length, 2);
  await act(() => view.unmount());
});

test('SampleDataLabel and MockOnly gate the sample tag on the mocks flag', async () => {
  const { FEED_TOKENS: tokens } = loadFeedDesign();
  const labelComponent = './components/ui/SampleDataLabel.tsx';
  const disabledUi = loadFeedComponent(labelComponent);
  const SampleDataLabel = componentOf(disabledUi, 'SampleDataLabel');
  const MockOnly = componentOf(disabledUi, 'MockOnly');

  let renderer = await mount(SampleDataLabel, {});
  assert.equal(renderer.toJSON(), null, 'labels stay hidden when mocks are off by default');
  renderer = await mount(SampleDataLabel, { enabled: false });
  assert.equal(renderer.toJSON(), null, 'explicit disabled hides the label');

  renderer = await mount(SampleDataLabel, { enabled: true });
  const label = renderer.root.findAllByType('Text' as never).find((node) => node.props.children === 'SAMPLE DATA');
  assert.ok(label, 'SAMPLE DATA text rendered');
  const labelStyle = styleOfNode(label);
  assert.equal(labelStyle.fontSize, 11);
  assert.equal(labelStyle.color, tokens.colors.textFaint);
  assert.equal(labelStyle.borderRadius, 4); // chip

  const enabledUi = loadFeedComponent(labelComponent, { feedMocksEnv: '1' });
  const sampleLabelDefaultEnabled = componentOf(enabledUi, 'SampleDataLabel');
  assert.notEqual(
    (await mount(sampleLabelDefaultEnabled, {})).toJSON(),
    null,
    'label shows by default when EXPO_PUBLIC_FEED_MOCKS is on',
  );

  renderer = await mount(MockOnly, {}, React.createElement('Text', null, 'Portfolio'));
  assert.equal(renderer.toJSON(), null, 'MockOnly stays hidden when mocks are off by default');

  renderer = await mount(MockOnly, { enabled: true }, React.createElement('Text', null, 'Portfolio'));
  let texts = textNodes(renderer);
  assert.ok(texts.includes('Portfolio'), 'MockOnly renders its children when enabled');
  assert.ok(texts.includes('SAMPLE DATA'), 'MockOnly adds the sample tag when enabled');

  const mockOnlyDefaultEnabled = componentOf(enabledUi, 'MockOnly');
  renderer = await mount(mockOnlyDefaultEnabled, {}, React.createElement('Text', null, 'Portfolio'));
  texts = textNodes(renderer);
  assert.ok(texts.includes('Portfolio'), 'MockOnly default follows the flag (env on)');
  assert.ok(texts.includes('SAMPLE DATA'));
});

function calendarSheet(overrides: PropsTable) {
  const mocks: PropsTable = {
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: () => {} },
    '@react-navigation/native': { useIsFocused: () => true },
    '../feed-stories': { storyHref: (slug: string, _market?: string | null, itemId?: string) => itemId ? '/story/' + slug + '?itemId=' + itemId : '/story/' + slug },
    '../stories.api': { StoryRequestError: class StoryRequestError extends Error { constructor(readonly status: number) { super('Story request failed'); } }, fetchStoryItemResponse: async () => ({ item: {}, currentAssets: [] }) },
    'expo-router': { useRouter: () => ({ push: () => {} }) },
    './feed-notifications': { ReminderButton: host('Reminder') },
    './feed-section-state': { FeedSectionState: host('Status') },
    ...overrides,
  };
  mocks['../use-calendar-history'] = loadFeedModule('./use-calendar-history.ts', { mocks });
  mocks['./ReleaseHistory'] = loadFeedComponent('./components/ReleaseHistory.tsx', { mocks });
  return componentOf(loadFeedComponent('./components/CalendarEventSheet.tsx', { mocks }), 'CalendarEventSheet');
}

test('Calendar detail ticks while visible and compares a refreshed print without resetting loading history', async t => {
  const startsAt = '2026-11-12T13:30:00Z';
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse(startsAt) - 60_000 });
  let reads = 0;
  const Sheet = calendarSheet({
    '@/hooks/useFocusedAppStateInterval': loadFeedModule('../../hooks/useFocusedAppStateInterval.ts', { mocks: {
      'expo-router': { useFocusEffect: (effect: () => () => void) => React.useEffect(effect, [effect]) },
      'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    } }),
    'expo-router': { useRouter: () => ({}) },
    './ui/FeedSheet': { FeedSheet: host('Sheet') },
    './calendar.api': { fetchCalendarHistory: () => { reads++; return new Promise(() => {}); } },
  });
  const event = {
    id: 'ppi', title: 'Producer prices', entitySlug: 'us-ppi', type: 'economic',
    date: startsAt.slice(0, 10), timePrecision: 'time', startsAt, estimate: 0.2, actual: null, previous: 0, unit: '%',
  };
  const renderer = await mount(Sheet, { event });
  const labels = () => textNodes(renderer).join('');
  assert.match(labels(), /in 0h 01m.*Forecast0\.2%Previous0%/);
  assert.equal(renderer.root.findByType('Status' as never).props.loading, true);
  await act(async () => { t.mock.timers.tick(60_000); });
  assert.match(labels(), / · now/);
  await act(async () => renderer.update(React.createElement(Sheet, { event: { ...event, actual: 0 } })));
  assert.match(labels(), /Actual0%.*0\.2 percentage points below forecast/);
  assert.equal(reads, 1);
  await act(() => renderer.unmount());
});

test('Calendar detail keeps earnings comparisons separate and avoids inventing a release time', async () => {
  const Sheet = calendarSheet({
    'expo-router': { useRouter: () => ({}) },
    './ui/FeedSheet': { FeedSheet: host('Sheet') },
    './calendar.api': {},
  });
  const event = {
    id: 'earnings', title: 'Quarterly results', symbol: 'ABC', type: 'earnings', date: '2024-11-10',
    startsAt: null, timePrecision: 'date', epsActual: 0, epsEstimated: -0.25,
    revenueActual: 1_000_000, revenueEstimated: 2_000_000,
  };
  const renderer = await mount(Sheet, { event });
  const labels = textNodes(renderer).join('');
  assert.match(labels, /Time unconfirmed.*EPS actual\$0.*\$0\.25 above forecast.*Revenue actual\$1M.*\$1M below forecast/);
  assert.equal(renderer.root.findAllByType('Status' as never).length, 0);
  await act(() => renderer.unmount());
});

test('Calendar Back restores history, disclosures and offset after the native modal unmounts', async () => {
  const event = {
    id: 'ppi', title: 'Producer Price Index MoM', entitySlug: 'us-ppi', type: 'economic', seriesId: 'economic',
    date: '2024-12-15', startsAt: null, estimate: -0.2, actual: null, previous: 0.3, unit: '%',
  };
  const releases = ['11', '10'].map(month => ({
    date: '2024-' + month + '-13', title: event.title, startsAt: '2024-' + month + '-13T13:30:00Z',
    storySlug: event.entitySlug, updateId: month, unit: '%', actual: 0.3, previous: 1.4, estimate: 0.4,
    reactions: [{ kind: 'perpetual', instrument: 'BTC', currency: 'USD', changePct: 1, attribution: 'Hyperliquid',
      from: '2024-' + month + '-13T13:00:00Z', to: '2024-' + month + '-14T13:00:00Z' }],
  }));
  let focused = true;
  const reads: AbortSignal[] = [];
  const offsets: number[] = [];
  const Scroll = React.forwardRef(function CalendarScroll(props: PropsTable, ref) {
    React.useImperativeHandle(ref, () => ({ scrollTo: ({ y }: { y: number }) => offsets.push(y) }));
    return React.createElement('ScrollView', props);
  });
  const Sheet = calendarSheet({
    'react-native': {
      ...makeReactNativeMocks(),
      Modal: (props: PropsTable) => props.visible ? React.createElement('Modal', props) : null,
      ScrollView: Scroll,
    },
    '@react-navigation/native': { useIsFocused: () => focused },
    'expo-router': { useRouter: () => ({ push: () => { focused = false; } }) },
    './calendar.api': { fetchCalendarHistory: async (slug: string, _date: string, signal: AbortSignal) => {
      reads.push(signal);
      return { entity: { slug, name: 'US PPI' }, markets: [{ symbol: 'BTC', displaySymbol: 'BTC' }], releases };
    } },
  });
  const renderer = await mount(Sheet, { event });
  const render = (selected: typeof event | null, active = true) => act(async () => {
    renderer.update(React.createElement(Sheet, { event: selected, active }));
  });
  const buttons = () => renderer.root.findAllByType('Pressable' as never);
  const toggles = () => buttons().filter(b => b.props.accessibilityState?.expanded !== undefined);
  const states = () => toggles().map(b => b.props.accessibilityState.expanded);
  const show = () => renderer.root.findByType('Modal' as never).props.onShow();
  assert.deepEqual(states(), [true, false]);
  await pressNode(toggles()[0], 'collapse recent');
  await pressNode(toggles()[1], 'expand older');
  renderer.root.findByType('ScrollView' as never).props.onScroll({ nativeEvent: { contentOffset: { y: 127 } } });
  for (const linkIndex of [0, 2]) {
    await pressNode(buttons().filter(b => b.props.accessibilityRole === 'link')[linkIndex], 'linked destination');
    await render(event);
    assert.equal(renderer.toJSON(), null);
    focused = true;
    await render(event, false);
    assert.equal(renderer.toJSON(), null);
    await render({ ...event });
    show();
    assert.equal(reads.length, 1);
    assert.equal(reads[0]?.aborted, false);
    assert.deepEqual(states(), [false, true]);
  }
  assert.deepEqual(offsets, [127, 127]);
  await render(null);
  assert.equal(reads[0]?.aborted, true);
  await render(event);
  show();
  assert.deepEqual(states(), [true, false]);
  assert.deepEqual(offsets, [127, 127]);
  await pressNode(toggles()[1], 'expand older');
  await render({ ...event, id: 'another-occurrence' });
  assert.deepEqual(states(), [true, false]);
  assert.equal(reads.length, 3);
  await act(() => renderer.unmount());
});

test('Calendar history keeps facts on failure, retries in place and groups verified windows and links', async () => {
  let reads = 0;
  const routes: unknown[] = [];
  const entity = { name: 'US CPI', slug: 'us-cpi' };
  const markets = ['BTC', 'xyz:GOLD'].map((symbol, index) => ({
    symbol, displaySymbol: index ? 'GOLD' : symbol, displayName: index ? 'Gold' : 'Bitcoin', rank: index + 1,
  }));
  const window = { from: '2024-11-10T13:00:00Z', to: '2024-11-11T13:00:00Z', currency: 'USD' };
  const release = {
    title: 'Inflation Rate YoY (Oct)', date: '2024-11-10', startsAt: '2024-11-10T13:30:00Z',
    unit: '%', actual: null, estimate: 3.9, previous: 3.7, storySlug: entity.slug, moves: [],
    reactions: [
      { ...window, instrument: 'Bitcoin', kind: 'spot', attribution: 'CoinGecko', changePct: -0.64 },
      ...markets.map(m => ({ ...window, instrument: m.symbol, kind: 'perpetual', attribution: 'Hyperliquid', changePct: 0.41 })),
    ],
  };
  const prior = { ...release, date: '2024-10-14', startsAt: null, actual: 3.7, updateId: 'october', reactions: [] };
  const Sheet = calendarSheet({
    'expo-router': { useRouter: () => ({ push: (route: unknown) => routes.push(route) }) },
    './ui/FeedSheet': { FeedSheet: host('Sheet') },
    './calendar.api': { fetchCalendarHistory: async () => {
      if (++reads === 1) throw Error('offline');
      return { entity, markets, releases: reads === 2 ? [release, prior] : [] };
    } },
  });
  const event = {
    title: 'Inflation Rate YoY (Nov)', type: 'economic', entitySlug: entity.slug, date: '2024-12-10',
    id: 'cpi', startsAt: null, actual: 3.1, estimate: null, previous: null, unit: '%',
  };
  const renderer = await mount(Sheet, { event });
  const labels = () => textNodes(renderer).join('');
  const failure = renderer.root.findByType('Status' as never);
  assert.equal(failure.props.title, 'Release history unavailable');
  assert.match(labels(), /3\.1%/);
  await act(async () => failure.props.onRetry());
  assert.match(labels(), /Unknown.*3\.9%.*3\.7%.*BTC spot−0\.64%.*BTC perpetual\+0\.41%.*Gold perpetual/);
  assert.ok(renderer.root.findByProps({ accessibilityLabel: 'BTC spot down 0.64%' }));
  assert.ok(renderer.root.findByProps({ accessibilityLabel: 'BTC perpetual up 0.41%' }));
  assert.doesNotMatch(labels(), /xyz:|T13:00:00/);
  for (const single of ['US CPI story', 'UTC', 'Hyperliquid', 'Powered by CoinGecko API']) {
    assert.equal(labels().split(single).length, 2);
  }
  assert.match(labels(), /0\.2 percentage points below forecast.*24h market moves unavailable/);
  const buttons = () => renderer.root.findAllByType('Pressable' as never);
  const toggle = () => buttons().find(b => b.props.accessibilityRole === 'button')!;
  await pressNode(toggle(), 'collapse moves');
  assert.doesNotMatch(labels(), /BTC spot/);
  assert.match(labels(), /Unknown.*3\.9%/);
  await pressNode(toggle(), 'expand moves');
  assert.equal(reads, 2);
  for (const link of buttons().filter(b => b.props.accessibilityRole === 'link')) await pressNode(link, 'calendar link');
  assert.equal(routes[0], '/story/us-cpi');
  assert.deepEqual(JSON.parse(JSON.stringify(routes[1])), { pathname: '/feed', params: { updateId: 'october' } });
  await act(async () => renderer.update(React.createElement(Sheet, { event: { ...event, date: '2024-12-11' } })));
  assert.match(labels(), /No earlier releases/);
  assert.doesNotMatch(labels(), /BTC spot|US CPI story/);
  await act(() => renderer.unmount());
});

test('Calendar sheet shows Related story only for a verified target and keeps reminders', async () => {
  const routes: unknown[] = [];
  const Sheet = calendarSheet({
    'expo-router': { useRouter: () => ({ push: (route: unknown) => routes.push(route) }) },
    './ui/FeedSheet': { FeedSheet: host('Sheet') },
    './calendar.api': { fetchCalendarHistory: async () => ({ entity: { slug: 'us-cpi', name: 'US CPI' }, markets: [], releases: [] }) },
  });
  const base = {
    id: 'cpi', title: 'Inflation Rate YoY', type: 'economic', entitySlug: 'us-cpi', date: '2024-12-10',
    startsAt: null, timePrecision: 'date', actual: 3.1, estimate: null, previous: null, unit: '%', country: 'US',
  };
  const plain = await mount(Sheet, { event: base });
  assert.doesNotMatch(textNodes(plain).join(''), /Related story/);
  assert.equal(plain.root.findAllByType('Reminder' as never).length, 1);
  await act(() => plain.unmount());

  const linked = await mount(Sheet, { event: { ...base, storyTarget: { entityId: 'entity', storySlug: 'us-cpi' } } });
  const labels = textNodes(linked).join('');
  assert.match(labels, /Related story/);
  assert.equal(linked.root.findAllByType('Reminder' as never).length, 1);
  const story = linked.root.findAllByType('Pressable' as never).find(node => node.props.accessibilityRole === 'link');
  assert.ok(story);
  await pressNode(story, 'related story');
  await pressNode(story, 'related story again');
  assert.deepEqual(routes, ['/story/us-cpi']);
  await act(() => linked.unmount());
});

test('Calendar sheet revalidates an exact item, stays put when it is gone, and retries a transient read', async () => {
  const routes: unknown[] = [];
  let mode: 'ok' | 'gone' | 'offline' = 'ok';
  let reads = 0;
  const Sheet = calendarSheet({
    'expo-router': { useRouter: () => ({ push: (route: unknown) => routes.push(route) }) },
    './ui/FeedSheet': { FeedSheet: host('Sheet') },
    './calendar.api': { fetchCalendarHistory: async () => ({ entity: { slug: 'us-cpi', name: 'US CPI' }, markets: [], releases: [] }) },
    '../stories.api': {
      StoryRequestError: class StoryRequestError extends Error { constructor(readonly status: number) { super('fail'); } },
      fetchStoryItemResponse: async () => {
        reads++;
        if (mode === 'gone') throw Object.assign(new Error('gone'), { status: 404 });
        if (mode === 'offline') throw new Error('offline');
        return { item: { itemId: 'item-1' }, currentAssets: [] };
      },
    },
  });
  const event = {
    id: 'cpi', title: 'Inflation Rate YoY', type: 'economic', entitySlug: 'us-cpi', seriesId: 'economic',
    date: '2024-12-10', startsAt: null, timePrecision: 'date', storyTarget: { entityId: 'entity', storySlug: 'us-cpi', itemId: 'item-1' },
  };
  let renderer = await mount(Sheet, { event });
  const labels = () => textNodes(renderer).join('');
  const related = () => renderer.root.findAllByType('Pressable' as never).find(node => node.props.accessibilityRole === 'link')!;
  assert.match(labels(), /Previous releases.*Related story|Related story/);
  await pressNode(related(), 'open exact item');
  assert.deepEqual(routes, ['/story/us-cpi?itemId=item-1']);
  await act(() => renderer.unmount());
  mode = 'gone';
  renderer = await mount(Sheet, { event });
  await pressNode(related(), 'withdrawn item');
  assert.equal(routes.length, 1);
  assert.match(labels(), /This update is unavailable/);
  await act(() => renderer.unmount());
  mode = 'offline';
  renderer = await mount(Sheet, { event });
  await pressNode(related(), 'transient failure');
  const retry = renderer.root.findAllByType('Status' as never).find(node => typeof node.props.onRetry === 'function');
  assert.ok(retry);
  mode = 'ok';
  await act(async () => retry.props.onRetry());
  assert.equal(reads >= 3, true);
  assert.equal(routes.at(-1), '/story/us-cpi?itemId=item-1');
  await act(() => renderer.unmount());
});

function calendarScreen(read: (from: string, to: string, signal: AbortSignal) => Promise<unknown[]>) {
  const offsets: number[] = [];
  const synced: { from: string; to: string }[] = [];
  let focused = true;
  const ScrollView = React.forwardRef(function CalendarScroll(props: PropsTable, ref) {
    React.useImperativeHandle(ref, () => ({ scrollTo: ({ y }: { y: number }) => offsets.push(y) }));
    return React.createElement('ScrollView', props);
  });
  const Calendar = componentOf(loadFeedComponent('./CalendarScreen.tsx', { mocks: {
    'react-native': { ...makeReactNativeMocks(), RefreshControl: host('RefreshControl'), ScrollView },
    'expo-router': { useRouter: () => ({}) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: () => {} },
    '@react-navigation/native': { useIsFocused: () => focused },
    './components/feed-notifications': { reconcileReminders: (data: { range: { from: string; to: string } }) => synced.push(data.range) },
    './components/feed-section-state': { FeedSectionState: host('SectionState') },
    './calendar.api': {
      fetchCalendar: async (from: string, to: string, signal: AbortSignal) => ({
        status: 'ready', range: { from, to }, events: await read(from, to, signal),
        sources: ['economic', 'earnings'].map(type => ({ type, status: 'ready', invalidEvents: 0 })),
      }),
    },
    './use-feed-section': loadFeedModule('./use-feed-section.ts', { mocks: {
      './feed-section-cache': { writeSectionCache: () => {} },
    } }),
    './components/CalendarEventSheet': {
      calendarDateLabel: (date: string, options: Intl.DateTimeFormatOptions) => options.year ? date : date.slice(8),
      CalendarEventSheet: host('EventSheet'),
    },
  } }), 'default');
  return { Calendar, offsets, synced, setFocused: (value: boolean) => { focused = value; } };
}

test('Calendar refreshes an open release, follows a unique correction and retires a withdrawn event', async () => {
  const event = { id: 'one', title: 'CPI', type: 'economic', country: 'US', date: '2026-12-10',
    timePrecision: 'time', startsAt: '2026-12-10T09:00:00Z', actual: null as number | null };
  let events = [event];
  let offline = false;
  const { Calendar, synced } = calendarScreen(async (from, to) => {
    if (offline || from === to) throw new Error('Offline');
    return events;
  });
  const renderer = await mount(Calendar, { embedded: true, day: event.date, eventId: event.id });
  const selected = () => renderer.root.findByType('EventSheet' as never).props.event;
  const refresh = () => act(async () => {
    renderer.root.findByType('ScrollView' as never).props.refreshControl.props.onRefresh();
  });
  assert.equal(selected(), event);
  assert.equal(synced[0].from, '2026-12-01');
  assert.equal(synced[0].to, '2026-12-31');
  events = [{ ...event, actual: 0 }];
  await refresh();
  assert.equal(selected().actual, 0);
  events = [{ ...event, id: 'corrected', startsAt: '2026-12-10T10:00:00Z' }];
  await refresh();
  assert.equal(selected().id, 'corrected');
  offline = true;
  events = [];
  await refresh();
  assert.equal(selected().id, 'corrected');
  offline = false;
  await refresh();
  assert.equal(selected(), null);
  assert.ok(textNodes(renderer).includes('This event is no longer on the schedule.'));
  await act(() => renderer.unmount());
});

test('Feed handles fresh and warm widget links and honours manual tabs', async () => {
  let params: Record<string, string> = {};
  const Tabs = componentOf(loadFeedComponent('./FeedScreen.tsx', { mocks: {
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    'react-native': { ...makeReactNativeMocks(), AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    'expo-router': { useLocalSearchParams: () => params, useRouter: () => ({ push: () => {}, replace: () => {} }) },
    '@react-navigation/native': {}, 'react-native-safe-area-context': {},
    './feed.constants': { FEED_COLORS: TOKEN_COLORS },
    './use-timeline': { useReadingKey: () => 'test' },
    './components/FeedHeader': {},
    './components/ui/SegmentedTabs': { SegmentedTabs: host('Tabs') },
    './components/latest-list': { LatestList: host('Latest') },
    './components/feed-section-state': { FeedSectionState: host('State') },
    './stories.api': { fetchLatestDestination: async () => { throw Error('V4 must not resolve Latest IDs'); } },
    './ActivityScreen': { __esModule: true, default: host('Activity') }, './AllStoriesScreen': {},
    './CalendarScreen': { __esModule: true, default: host('Calendar') },
  } }), 'FeedTabs');
  const props = { active: true, bottomPadding: 0, feedV5: false };
  const renderer = await mount(Tabs, props);
  const tabs = () => renderer.root.findByType('Tabs' as never).props;
  const calendar = () => renderer.root.findByType('Calendar' as never).props;
  const render = () => act(async () => renderer.update(React.createElement(Tabs, props)));
  assert.equal(tabs().value, 'Latest');
  params = { tab: 'Calendar', day: '2026-12-10', eventId: 'first' };
  await render();
  assert.equal(calendar().active, true);
  assert.equal(calendar().eventId, 'first');
  await act(() => tabs().onChange('Latest'));
  await render();
  assert.equal(tabs().value, 'Latest');
  params = { ...params, day: '2026-12-11', eventId: 'second' };
  await render();
  assert.equal(tabs().value, 'Calendar');
  assert.equal(calendar().day, params.day);
  assert.equal(calendar().eventId, 'second');
  params = { tab: 'Activity', mint: 'So11111111111111111111111111111111111111112', activityEventId: 'trade-123' };
  await render();
  assert.equal(tabs().value, 'Activity');
  assert.equal(renderer.root.findByType('Activity' as never).props.eventId, 'trade-123');
  await act(() => tabs().onChange('Latest'));
  await render();
  assert.equal(tabs().value, 'Latest');
  params = { ...params, activityEventId: 'trade-124' };
  await render();
  assert.equal(renderer.root.findByType('Activity' as never).props.eventId, 'trade-124');
  params = { ...params, activityEventId: '../wrong' };
  await render();
  assert.equal(renderer.root.findByType('Activity' as never).props.eventId, undefined);
  params = { tab: 'Latest', updateId: 'b62a4dd9-7934-42d6-bd2c-1ff614a54100' };
  await render();
  assert.equal(tabs().value, 'Latest');
  assert.equal(renderer.root.findByType('Latest' as never).props.updateId, params.updateId);
  params = { tab: 'Activity', widget: '1', activityEventId: 'sectors_123', observed: String(Date.now()) };
  await render();
  assert.equal(tabs().value, 'Activity');
  assert.equal(renderer.root.findByType('Activity' as never).props.eventId, 'sectors_123');
  assert.equal(renderer.root.findByType('Activity' as never).props.mint, undefined);
  params = { widget: '1', tab: 'Latest', status: 'offline' };
  await render();
  assert.equal(tabs().value, 'Latest');
  assert.equal(renderer.root.findByType('Latest' as never).props.updateId, undefined);
  await act(() => renderer.unmount());

  const now = Date.now();
  const widget = { widget: '1', observed: String(now) };
  const expires = now + 60_000;
  const day = new Date(expires).toISOString().slice(0, 10);
  const eventId = 'backpack:economic:abcdef0123456789abcdef01';
  const updateId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const checkInitial = async (link: Record<string, string>, expected: Record<string, unknown>) => {
    params = { ...widget, ...link };
    const cold = await mount(Tabs, props);
    assert.equal(cold.root.findByType('Tabs' as never).props.value, link.tab);
    const screen = cold.root.findByType(link.tab as never).props;
    for (const [key, value] of Object.entries(expected)) assert.equal(screen[key], value);
    await act(() => cold.unmount());
  };
  await checkInitial({ tab: 'Latest', updateId }, { updateId });
  await checkInitial({ tab: 'Activity', activityEventId: 'sectors_123' }, { eventId: 'sectors_123', mint: undefined });
  await checkInitial({ tab: 'Calendar', expires: String(expires), day, eventId }, { day, eventId });
  await checkInitial({ tab: 'Latest', status: 'offline', updateId }, { updateId: undefined });
});

type LatestLookup = { status: 'mapped'; storySlug: string; itemId: string } | { status: 'legacy-only' } | { status: 'unavailable' };

async function storiesTabs(params: Record<string, string> = {}, readTab?: (key: string) => Promise<string | null>,
  resolve?: (latestId: string, signal: AbortSignal) => Promise<LatestLookup>, feedV5 = true,
  startOwner = 'feed.visit.v1:live:wallet:reader') {
  const stored = new Map<string, string>();
  let owner = startOwner;
  const links: string[] = [];
  const routes: unknown[] = [];
  const resolved: string[] = [];
  const requests: { ranked: boolean; signal: AbortSignal; finish: (id: string) => void }[] = [];
  const read: typeof import('./stories.api').fetchStoriesPage = options => new Promise(resolvePage => {
    requests.push({ ranked: !!options?.ranked, signal: options!.signal!, finish: id =>
      resolvePage({ stories: [{ entityId: id } as StorySummary], nextCursor: null }) });
  });
  const Tabs = componentOf(loadFeedComponent('./FeedScreen.tsx', { mocks: {
    '@react-native-async-storage/async-storage': {
      getItem: readTab ?? (async (key: string) => stored.get(key) ?? null),
      setItem: async (key: string, value: string) => { stored.set(key, value); },
    },
    'react-native': { ...makeReactNativeMocks(), AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    'expo-router': { useLocalSearchParams: () => params, useRouter: () => ({
      push: (route: unknown) => routes.push(route),
      replace: (route: unknown) => routes.push(route),
      canGoBack: () => true,
      back: () => routes.push('back'),
    }) },
    '@react-navigation/native': {}, 'react-native-safe-area-context': {},
    './feed.constants': { FEED_COLORS: TOKEN_COLORS },
    './use-timeline': { useReadingKey: () => owner },
    './components/FeedHeader': {},
    './components/ui/SegmentedTabs': { SegmentedTabs: host('Tabs') },
    './components/feed-section-state': { FeedSectionState: host('State') },
    './stories.api': { fetchLatestDestination: async (latestId: string, signal: AbortSignal) => {
      resolved.push(latestId);
      return resolve ? resolve(latestId, signal) : { status: 'legacy-only' };
    } },
    './components/latest-list': { LatestList: latestHarness(async (_, __, ids) => {
      if (ids) links.push(...ids);
      return { updates: ids?.map(id => listReport(id, 0)) ?? [], nextCursor: null };
    }) },
    './ActivityScreen': { __esModule: true, default: host('Activity') },
    './CalendarScreen': { __esModule: true, default: host('Calendar') },
    './AllStoriesScreen': { StoryMosaicList: function Stories({ active, ranked }: { active: boolean; ranked: boolean }) {
      const { rows } = useStoryDiscovery(active, { read, ranked });
      return React.createElement('Stories', { active, ranked, rows });
    } },
  } }), 'FeedTabs');
  const props = { active: true, bottomPadding: 0, feedV5 };
  const view = await mount(Tabs, props);
  const flush = () => act(async () => {});
  await flush();
  await flush();
  const screen = (name: string) => view.root.findByType(name as never);
  return {
    screen, stored, links, requests, view, owner, routes, resolved, tabs: () => screen('Tabs').props,
    choose: (tab: string) => act(() => screen('Tabs').props.onChange(tab)),
    change: (next: { account?: string; route?: Record<string, string>; feedV5?: boolean; active?: boolean }) => act(async () => {
      owner = next.account ?? owner;
      params = next.route ?? params;
      props.feedV5 = next.feedV5 ?? props.feedV5;
      props.active = next.active ?? props.active;
      view.update(React.createElement(Tabs, props));
    }),
    close: () => act(() => view.unmount()),
  };
}

test('V5 keeps native screens mounted, honours warm routes and rolls back to the same account’s original tab', async () => {
  const f = await storiesTabs();
  assert.equal(f.tabs().value, 'Stories');
  assert.equal(f.tabs().connected, true);
  assert.deepEqual(Array.from(f.tabs().options, (o: any) => o.label), ['Stories', 'Calendar', 'Activity']);
  assert.equal(f.requests[0]!.ranked, true);
  const list = f.screen('Stories');
  await f.change({ route: { tab: 'calendar', day: '2026-12-10' } });
  const calendar = f.screen('Calendar');
  assert.equal(calendar.props.day, '2026-12-10');
  await f.change({ route: { tab: 'activity', activityEventId: 'trade-1' } });
  const activity = f.screen('Activity');
  assert.equal(activity.props.eventId, 'trade-1');
  await f.choose('Calendar');
  assert.equal(f.screen('Calendar'), calendar);
  assert.equal(calendar.props.active, true);
  assert.equal(activity.props.active, false);
  await f.change({ route: { tab: 'Stories' } });
  assert.equal(f.screen('Stories'), list);
  assert.equal(list.props.active, true);
  assert.equal(f.screen('Activity'), activity);
  assert.equal(f.stored.get(feedTabKey(f.owner, true)!), 'Calendar');
  f.stored.set(feedTabKey(f.owner, false)!, 'Latest');
  await f.change({ route: {}, feedV5: false });
  assert.equal(f.tabs().value, 'Latest');
  assert.equal(f.tabs().options.length, 4);
  await f.choose('Stories');
  assert.equal(f.requests.at(-1)!.ranked, false);
  await f.change({ feedV5: true });
  assert.equal(f.tabs().value, 'Calendar');
  assert.equal(f.stored.get(feedTabKey(f.owner, false)!), 'Stories');
  await f.close();
});

test('sign-out cancels Stories, ignores a late account response and lets an explicit route beat a delayed restore', async () => {
  const f = await storiesTabs();
  await f.change({ account: 'feed.visit.v1:live::guest' });
  assert.equal(f.requests[0]!.signal.aborted, true);
  await f.change({ account: 'feed.visit.v1:live:other:other' });
  assert.equal(f.requests[1]!.signal.aborted, true);
  await act(async () => f.requests[2]!.finish('new'));
  await act(async () => f.requests[0]!.finish('old'));
  assert.equal(f.screen('Stories').props.rows[0].entityId, 'new');
  await f.close();

  let finish!: (tab: string) => void;
  const pending = await storiesTabs({}, () => new Promise(resolve => { finish = resolve; }));
  await pending.change({ route: { tab: 'Calendar' } });
  await act(async () => finish('Activity'));
  assert.equal(pending.tabs().value, 'Calendar');
  assert.equal(pending.requests.length, 0);
  await pending.close();
});

test('cold and warm old links open only the exact reader above Stories and disappear on sign-out', async () => {
  const first = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const second = 'b62a4dd9-7934-42d6-bd2c-1ff614a54101';
  const f = await storiesTabs({ tab: 'Latest', updateId: first });
  assert.equal(f.tabs().value, 'Stories');
  assert.equal(f.screen('Reader').props.initialId, first);
  assert.equal(f.view.root.findAllByType('FlatList' as never).length, 0);
  await act(() => f.screen('Reader').props.onClose());
  assert.equal(f.view.root.findAllByType('Reader' as never).length, 0);
  await f.change({ route: { tab: 'Activity' } });
  await f.change({ route: { tab: 'Latest', updateId: first } });
  assert.equal(f.screen('Reader').props.initialId, first);
  await f.change({ route: { tab: 'latest', updateId: second } });
  assert.equal(f.screen('Reader').props.initialId, second);
  await f.change({ account: 'feed.visit.v1:live::guest' });
  await f.change({ account: f.owner });
  assert.equal(f.view.root.findAllByType('Reader' as never).length, 0);
  await f.change({ route: { widget: '1', tab: 'Latest', status: 'offline', updateId: second } });
  assert.equal(f.tabs().value, 'Stories');
  assert.deepEqual(f.links, [first, first, second]);
  await f.close();
});

test('cold and warm mapped Latest IDs push the same Story item once', async () => {
  const latestId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const itemId = '2574cd2a-d252-47a9-9416-7ac204a48182';
  const href = '/story/solana?itemId=' + itemId;
  const mapped = async () => ({ status: 'mapped' as const, storySlug: 'solana', itemId });
  const cold = await storiesTabs({ tab: 'Latest', updateId: latestId }, undefined, mapped);
  assert.equal(cold.tabs().value, 'Stories');
  assert.deepEqual(cold.routes, [href]);
  assert.equal(cold.view.root.findAllByType('Reader' as never).length, 0);
  await cold.change({ route: { tab: 'Latest', updateId: latestId } });
  assert.deepEqual(cold.routes, [href]);
  await cold.close();

  const warm = await storiesTabs({}, undefined, mapped);
  await warm.change({ route: { tab: 'Latest', updateId: latestId } });
  assert.deepEqual(warm.routes, [href]);
  await warm.change({ route: { tab: 'Activity' } });
  await warm.change({ route: { tab: 'Latest', updateId: latestId } });
  assert.deepEqual(warm.routes, [href, href]);
  await warm.close();
});

test('unmapped or unavailable Latest IDs never open a story', async () => {
  const latestId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const missing = await storiesTabs({ tab: 'Latest', updateId: latestId }, undefined, async () => ({ status: 'unavailable' }));
  assert.equal(missing.screen('State').props.title, 'This update is unavailable');
  assert.deepEqual(missing.routes, []);
  assert.equal(missing.view.root.findAllByType('Reader' as never).length, 0);
  await pressNode(missing.view.root.findByProps({ accessibilityLabel: 'Open Stories' }), 'Open Stories');
  assert.deepEqual(JSON.parse(JSON.stringify(missing.routes)), [{ pathname: '/feed', params: { tab: 'Stories' } }]);
  await missing.close();
});

test('legacy-only Latest IDs still open the exact reader when the tab is hidden', async () => {
  const latestId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const f = await storiesTabs({ tab: 'Latest', updateId: latestId });
  assert.equal(f.tabs().value, 'Stories');
  assert.deepEqual(Array.from(f.tabs().options, (o: any) => o.label), ['Stories', 'Calendar', 'Activity']);
  assert.equal(f.screen('Reader').props.initialId, latestId);
  assert.deepEqual(f.resolved, [latestId]);
  assert.deepEqual(f.routes, []);
  await f.close();
});

test('flag off still opens LatestList with updateId and does not call the resolver', async () => {
  const latestId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const f = await storiesTabs({ tab: 'Latest', updateId: latestId }, undefined, undefined, false);
  assert.equal(f.tabs().value, 'Latest');
  assert.equal(f.screen('Reader').props.initialId, latestId);
  assert.deepEqual(f.resolved, []);
  await f.close();
});

test('transient Latest resolution shows Retry and does not double-navigate', async () => {
  const latestId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const itemId = '2574cd2a-d252-47a9-9416-7ac204a48182';
  let attempts = 0;
  const f = await storiesTabs({ tab: 'Latest', updateId: latestId }, undefined, async () => {
    if (!attempts++) throw Object.assign(new Error('offline'), { status: 503 });
    return { status: 'mapped', storySlug: 'solana', itemId };
  });
  assert.equal(f.screen('State').props.title, 'Could not open this update');
  assert.doesNotMatch(textNodes(f.view).join(' '), /This update is unavailable/);
  assert.deepEqual(f.routes, []);
  await act(async () => f.screen('State').props.onRetry());
  assert.deepEqual(f.routes, ['/story/solana?itemId=' + itemId]);
  assert.equal(f.view.root.findAllByType('State' as never).length, 0);
  assert.equal(f.routes.length, 1);
  await f.close();
});

test('account switch cannot resume another user pending Latest destination', async () => {
  const latestId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const itemId = '2574cd2a-d252-47a9-9416-7ac204a48182';
  let finish!: (value: LatestLookup) => void;
  const f = await storiesTabs({ tab: 'Latest', updateId: latestId }, undefined,
    () => new Promise(resolve => { finish = resolve; }));
  assert.equal(f.screen('State').props.title, 'Loading update');
  await f.change({ account: 'feed.visit.v1:live:other:other' });
  await act(async () => finish({ status: 'mapped', storySlug: 'solana', itemId }));
  assert.deepEqual(f.routes, []);
  assert.equal(f.view.root.findAllByType('Reader' as never).length, 0);
  await f.close();
});

test('signed-out and resumed authentication open the mapped Story once', async () => {
  const latestId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const itemId = '2574cd2a-d252-47a9-9416-7ac204a48182';
  const href = '/story/solana?itemId=' + itemId;
  const guest = await storiesTabs({ tab: 'Latest', updateId: latestId }, undefined,
    async () => ({ status: 'mapped', storySlug: 'solana', itemId }), true, 'feed.visit.v1:live::guest');
  assert.deepEqual(guest.routes, [href]);
  await guest.close();

  let finish!: (value: LatestLookup) => void;
  const resumed = await storiesTabs({ tab: 'Latest', updateId: latestId }, undefined,
    () => new Promise(resolve => { finish = resolve; }), true, 'feed.visit.v1:live::guest');
  assert.equal(resumed.screen('State').props.title, 'Loading update');
  await resumed.change({ account: 'feed.visit.v1:live:wallet:reader' });
  await act(async () => finish({ status: 'mapped', storySlug: 'solana', itemId }));
  assert.deepEqual(resumed.routes, [href]);
  await resumed.close();
});

test('access denial stays unavailable and does not open a story', async () => {
  const latestId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const f = await storiesTabs({ tab: 'Latest', updateId: latestId }, undefined, async () => {
    throw Object.assign(new Error('denied'), { status: 403 });
  });
  assert.equal(f.screen('State').props.title, 'This update is unavailable');
  assert.deepEqual(f.routes, []);
  await f.close();
});

test('a notification and a deep link for the same Latest ID open one Story across two Feed screens', async () => {
  const latestId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const itemId = '2574cd2a-d252-47a9-9416-7ac204a48182';
  const href = '/story/solana?itemId=' + itemId;
  let finish!: (value: LatestLookup) => void;
  const link = await storiesTabs({ updateId: latestId }, undefined,
    () => new Promise(resolve => { finish = resolve; }));
  const notice = await storiesTabs({ tab: 'Latest', updateId: latestId }, undefined,
    async () => ({ status: 'mapped', storySlug: 'solana', itemId }));
  assert.deepEqual(notice.routes, ['back']);
  assert.deepEqual(notice.resolved, []);
  await act(async () => finish({ status: 'mapped', storySlug: 'solana', itemId }));
  assert.deepEqual(link.routes, [href]);
  assert.equal(link.resolved.length, 1);
  await link.change({ active: false });
  await link.change({ active: true });
  const again = await storiesTabs({ tab: 'Latest', updateId: latestId }, undefined,
    async () => ({ status: 'mapped', storySlug: 'solana', itemId }));
  assert.deepEqual(again.routes, [href]);
  await again.close();
  await notice.close();
  await link.close();
});

test('switching tabs cancels a pending Latest lookup', async () => {
  const latestId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const itemId = '2574cd2a-d252-47a9-9416-7ac204a48182';
  let finish!: (value: LatestLookup) => void;
  const f = await storiesTabs({ tab: 'Latest', updateId: latestId }, undefined,
    () => new Promise(resolve => { finish = resolve; }));
  assert.equal(f.screen('State').props.title, 'Loading update');
  await f.choose('Calendar');
  await act(async () => finish({ status: 'mapped', storySlug: 'solana', itemId }));
  assert.deepEqual(f.routes, []);
  assert.equal(f.tabs().value, 'Calendar');
  await f.choose('Stories');
  assert.equal(f.view.root.findAllByType('Reader' as never).length, 0);
  assert.equal(f.tabs().value, 'Stories');
  await f.close();
});

test('wallet-then-reader hydration keeps a pending Latest destination', async () => {
  const latestId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const itemId = '2574cd2a-d252-47a9-9416-7ac204a48182';
  const href = '/story/solana?itemId=' + itemId;
  let finish!: (value: LatestLookup) => void;
  const f = await storiesTabs({ tab: 'Latest', updateId: latestId }, undefined,
    () => new Promise(resolve => { finish = resolve; }), true, 'feed.visit.v1:live:wallet:guest');
  assert.equal(f.screen('State').props.title, 'Loading update');
  await f.change({ account: 'feed.visit.v1:live:wallet:reader' });
  await act(async () => finish({ status: 'mapped', storySlug: 'solana', itemId }));
  assert.deepEqual(f.routes, [href]);
  await f.close();
});

test('simultaneous identical Latest destinations navigate once', async () => {
  const latestId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const itemId = '2574cd2a-d252-47a9-9416-7ac204a48182';
  let finish!: (value: LatestLookup) => void;
  const f = await storiesTabs({ tab: 'Latest', updateId: latestId }, undefined,
    () => new Promise(resolve => { finish = resolve; }));
  await f.change({ route: { tab: 'Latest', updateId: latestId } });
  await f.change({ route: { updateId: latestId } });
  await act(async () => finish({ status: 'mapped', storySlug: 'solana', itemId }));
  assert.deepEqual(f.routes, ['/story/solana?itemId=' + itemId]);
  assert.equal(f.resolved.length, 1);
  await f.close();
});

test('Calendar keeps the day across tabs, resets on Today and cancels obsolete month reads', async () => {
  const { localDateKey, monthRange, shiftMonth, shiftDate } = require('./feed-calendar.ts');
  const today = localDateKey(new Date());
  const current = monthRange(today);
  const previous = monthRange(shiftMonth(today, -1));
  const reads: string[] = [];
  const delayed: { signal: AbortSignal; finish: () => void }[] = [];
  const { Calendar, offsets } = calendarScreen(async (from, to, signal) => {
    reads.push(from + '/' + to);
    if (from === previous.from && to === previous.to) {
      await new Promise<void>(finish => delayed.push({ signal, finish }));
    }
    return [];
  });
  const renderer = await mount(Calendar, { embedded: true });
  const tap = (accessibilityLabel: string) => pressNode(renderer.root.findByProps({ accessibilityLabel }), accessibilityLabel);
  const heading = () => textNodes(renderer)[0];
  assert.equal(heading(), today);
  const scroll = renderer.root.findByType('ScrollView' as never);
  assert.equal(scroll.findAllByProps({ accessibilityLabel: 'Today' }).length, 0);
  assert.equal(scroll.findAllByProps({ children: today }).length, 0);
  const other = today === current.from ? 2 : 1;
  await tap('Day ' + other + ', 0 events');
  for (const active of [false, true]) {
    await act(() => renderer.update(React.createElement(Calendar, { embedded: true, active })));
  }
  assert.equal(heading(), shiftDate(current.from, other - 1));
  assert.deepEqual(offsets, []);
  assert.equal(reads.length, 3);
  await tap('Today');
  assert.equal(heading(), today);
  await tap('Today');
  assert.deepEqual(offsets, [0, 0]);
  await tap('Previous month');
  assert.equal(heading(), previous.from);
  assert.equal(reads[3], previous.from + '/' + previous.to);
  assert.equal(renderer.root.findAllByType('SectionState' as never).length, 0, 'no previous empty agenda while loading');
  await tap('Next month');
  assert.equal(delayed[0].signal.aborted, true);
  await act(async () => delayed[0].finish());
  assert.equal(heading(), today);
  assert.deepEqual(reads.slice(6), reads.slice(0, 3));
  assert.deepEqual(offsets, [0, 0, 0, 0]);
  await act(() => renderer.unmount());
});

test('Calendar opens a linked event on its local day once and respects manual navigation', async () => {
  const event = {
    type: 'economic', id: 'linked', title: 'CPI', date: '2024-11-30', timePrecision: 'time',
    startsAt: new Date(2024, 11, 1, 1).toISOString(), currency: 'USD', impact: 'High',
  };
  const { Calendar } = calendarScreen(async (from, to) => from <= event.date && to >= event.date ? [event] : []);
  const props = { embedded: true, day: event.date, eventId: event.id };
  const renderer = await mount(Calendar, props);
  const sheet = () => renderer.root.findByType('EventSheet' as never).props;
  assert.equal(sheet().event, event);
  assert.equal(textNodes(renderer)[0], '2024-12-01');
  await act(() => sheet().onClose());
  await pressNode(renderer.root.findByProps({ accessibilityLabel: 'Previous month' }), 'Previous month');
  assert.equal(textNodes(renderer)[0], '2024-11-01');
  assert.equal(sheet().event, null);
  await pressNode(renderer.root.findByProps({ accessibilityLabel: 'Today' }), 'Today');
  assert.equal(sheet().event, null);
  await act(() => renderer.unmount());
});

test('Calendar ignores a pending event link after a manual day selection', async () => {
  const event = { id: 'linked', date: '2024-11-18', timePrecision: 'date' };
  let finish!: () => void;
  const { Calendar } = calendarScreen(async (from, to) => {
    if (from === to) return [];
    await new Promise<void>(resolve => { finish = resolve; });
    return [event];
  });
  const renderer = await mount(Calendar, { embedded: true, day: event.date, eventId: event.id });
  await pressNode(renderer.root.findByProps({ accessibilityLabel: 'Day 2, 0 events' }), 'Day 2');
  await act(async () => finish());
  assert.equal(textNodes(renderer)[0], '2024-11-02');
  assert.equal(renderer.root.findByType('EventSheet' as never).props.event, null);
  await act(() => renderer.unmount());
});

test('Calendar agenda labels impact and released values and opens the selected event', async () => {
  const reported = {
    type: 'economic', id: 'core', title: 'Core CPI', date: '2026-12-10', startsAt: null, timePrecision: 'date',
    currency: 'USD', impact: 'High', unit: 'INDEX', estimate: 340.6, actual: 340.73, previous: 339.9,
  };
  const pending = { ...reported, id: 'pending', title: 'Unrated release', impact: null, actual: null };
  const { Calendar } = calendarScreen(async (from, to) => from === to ? [] : [reported, pending]);
  const renderer = await mount(Calendar, { embedded: true, day: reported.date });
  const card = (title: string) => {
    const node = renderer.root.findAllByType('Pressable' as never)
      .find(row => row.props.accessibilityLabel?.startsWith(title));
    assert.ok(node, title);
    return node;
  };
  assert.match(card(reported.title).props.accessibilityLabel, /Time unconfirmed/);
  assert.match(card(reported.title).props.accessibilityLabel, /High impact, USD · Actual 340\.73 points · Consensus 340\.6 points/);
  assert.match(card(pending.title).props.accessibilityLabel, /Consensus 340\.6 points · Previous 339\.9 points/);
  assert.doesNotMatch(card(pending.title).props.accessibilityLabel, /impact|Actual/);
  assert.equal(textNodes(renderer).filter(text => text === 'High impact').length, 1);
  assert.ok(textNodes(renderer).includes('340.73 points'));
  const actual = renderer.root.findByProps({ children: 'Actual' });
  assert.ok(actual.parent?.findByProps({ children: '340.73 points' }), 'label and value are separate siblings');
  await pressNode(card(reported.title), reported.title);
  assert.equal(renderer.root.findByType('EventSheet' as never).props.event, reported);
  await act(async () => renderer.update(React.createElement(Calendar, { embedded: true, day: reported.date, active: false })));
  const hidden = renderer.root.findByType('EventSheet' as never);
  assert.equal(hidden.props.event, reported);
  assert.equal(hidden.props.active, false);
  await act(() => renderer.unmount());
});

test('Calendar restores the local day, occurrence and scroll after Story back', async () => {
  const event = {
    type: 'economic', id: 'cpi', title: 'Inflation Rate YoY', date: '2026-10-13', country: 'US',
    entitySlug: 'us-cpi', timePrecision: 'date', startsAt: null,
  };
  const { Calendar, offsets, setFocused } = calendarScreen(async (from, to) =>
    from <= event.date && to >= event.date ? [event] : []);
  const renderer = await mount(Calendar, { day: event.date });
  renderer.root.findByType('ScrollView' as never).props.onScroll({ nativeEvent: { contentOffset: { y: 180 } } });
  const card = renderer.root.findAllByType('Pressable' as never)
    .find(row => row.props.accessibilityLabel?.startsWith(event.title));
  assert.ok(card);
  await pressNode(card, event.title);
  assert.equal(renderer.root.findByType('EventSheet' as never).props.event.id, event.id);
  await act(() => renderer.root.findByType('EventSheet' as never).props.onBeforeStoryNavigation());
  setFocused(false);
  await act(() => renderer.update(React.createElement(Calendar, { day: event.date })));
  await pressNode(renderer.root.findByProps({ accessibilityLabel: 'Day 14, 0 events' }), 'Day 14');
  setFocused(true);
  await act(() => renderer.update(React.createElement(Calendar, { day: event.date })));
  assert.ok(textNodes(renderer).includes(event.date));
  assert.equal(renderer.root.findByType('EventSheet' as never).props.event.id, event.id);
  assert.equal(offsets.at(-1), 180);
  await act(() => renderer.unmount());
});

function activityScreen(readFeed: (path: string) => Promise<unknown> = async () => null, timeline = false) {
  const requests: { path: string; signal: AbortSignal; reply: (status: number, body: unknown) => void }[] = [];
  const routes: unknown[] = [];
  let tick: (() => void) | undefined;
  const mocks: Record<string, unknown> = {
    '@/lib/api': {
      resolveApiBaseUrl: () => '',
      fetchWithTimeout: (path: string, { signal }: { signal: AbortSignal }) =>
        new Promise(resolve => requests.push({ path, signal, reply: (status, body) =>
          resolve({ status, ok: status === 200, json: async () => body }) })),
    },
    'expo-router': { useRouter: () => ({ push: (route: unknown) => routes.push(route) }) },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: (fn: () => void) => { tick = fn; } },
    './feed.constants': { FEED_COLORS: TOKEN_COLORS },
    './components/activity-timeline': {
      ActivityTimeline: ({ header, legacy }: { header: React.ReactNode; legacy: React.ReactNode }) =>
        React.createElement('View', null, header, legacy),
    },
    './components/activity-event': {},
    './components/activity-heatmap': {},
    './components/activity-wallet': {},
    './use-token-heatmap': { useTokenHeatmap: () => ({ loading: true }) },
    './wallet-activity.api': {},
    './use-replay': { readFeed },
  };
  if (timeline) {
    mocks['react-native'] = {
      ...makeReactNativeMocks(),
      FlatList: ({ ListHeaderComponent, ListFooterComponent, data, renderItem, ...rest }: {
        ListHeaderComponent: React.ReactNode; ListFooterComponent: React.ReactNode;
        data: unknown[]; renderItem: (props: { item: unknown }) => React.ReactNode;
      }) => React.createElement('List', rest, ListHeaderComponent,
        ...data.map(item => renderItem({ item })), ListFooterComponent),
    };
    mocks['@expo/vector-icons/MaterialIcons'] = 'Icon';
    mocks['./ui/FeedSheet'] = { FeedSheet: 'Sheet' };
    mocks['../feed-design'] = { FEED_TOKENS: { colors: TOKEN_COLORS }, monoFontFamily: () => 'mono' };
    mocks['../feed-tokens'] = { FEED_TOKENS: { colors: TOKEN_COLORS } };
    mocks['../activity-timeline'] = loadFeedModule('./activity-timeline.ts', { mocks });
    mocks['./activity-context'] = { ActivityContext: () => null };
    mocks['./activity-event'] = mocks['./components/activity-event'] = loadFeedModule('./components/activity-event.tsx', { mocks });
    mocks['./components/activity-timeline'] = loadFeedModule('./components/activity-timeline.tsx', { mocks });
  }
  mocks['./ui/FeedSheet'] = { FeedSheet: 'Sheet' };
  mocks['../feed-tokens'] = { FEED_TOKENS: { colors: TOKEN_COLORS } };
  mocks['react-native-svg'] = { __esModule: true, default: 'Svg', G:'G', Path:'Path', Circle:'Circle', Rect:'Rect' };
  mocks['./components/activity-macro'] = loadFeedModule('./components/activity-macro.tsx', { mocks });
  const Activity = componentOf(loadFeedComponent('./ActivityScreen.tsx', { mocks }), 'default');
  return { Activity, requests, routes, refresh: () => tick?.() };
}

const asOf = '2026-12-11T20:00:00Z';
const report = { provider: 'Provider', attribution: 'Source', scope: 'US', asOf, updatedAt: asOf, stale: false };

test('Activity indicators hide pending and disabled rows and expand dated reports without fetching again', async () => {
  const { Activity, requests } = activityScreen();
  const renderer = await mount(Activity, { active: true });
  const labels = () => textNodes(renderer).join('');
  assert.doesNotMatch(labels(), /Sentiment|US ETF net flows/);
  assert.deepEqual(requests.map(r => r.path), ['/market/indicators/sentiment', '/market/indicators/us-etf-flows']);
  await act(async () => requests[1].reply(200, { ...report, items: [
    { assetId: 'btc', tradingDate: '2026-12-11', netFlow: null, currency: 'USD', status: 'missing', revision: 1 },
  ] }));
  assert.match(labels(), /US ETF net flows/);
  assert.doesNotMatch(labels(), /Report missing/);
  await act(async () => requests[0].reply(503, { retryable: false }));
  assert.doesNotMatch(labels(), /Sentiment|No approved source/);
  const toggle = () => pressNode(renderer.root.findAllByType('Pressable' as never)
    .find(row => row.props.accessibilityLabel?.startsWith('US ETF net flows')), 'flows');
  await toggle();
  assert.match(labels(), /btc · 2026-12-11 USReport missing/);
  assert.doesNotMatch(labels(), /\$0/);
  await toggle();
  await toggle();
  assert.equal(requests.length, 2);
  await act(async () => renderer.unmount());
});

test('Activity indicators retry only the failed request and abort on blur and unmount', async () => {
  const { Activity, requests } = activityScreen();
  const renderer = await mount(Activity, { active: false });
  const focus = (active: boolean) => act(async () => renderer.update(React.createElement(Activity, { active })));
  assert.equal(requests.length, 0);
  await focus(true);
  await focus(false);
  assert.ok(requests.every(r => r.signal.aborted));
  await focus(true);
  assert.equal(requests.length, 4);
  await act(async () => {
    requests[2].reply(503, { retryable: true });
    requests[3].reply(503, { retryable: false });
    requests[1].reply(200, { ...report, items: [] });
  });
  const labels = () => textNodes(renderer).join('');
  assert.doesNotMatch(labels(), /US ETF net flows/);
  const retry = () => pressNode(renderer.root.findByProps({ label: 'Retry' }), 'retry');
  assert.match(labels(), /Couldn’t load Sentiment/);
  await retry();
  assert.match(labels(), /Loading Sentiment…/);
  await act(async () => requests[4].reply(200, { items: [] }));
  assert.match(labels(), /Couldn’t load Sentiment/);
  await retry();
  assert.deepEqual(requests.slice(4).map(r => r.path), Array(2).fill('/market/indicators/sentiment'));
  await act(async () => requests[5].reply(200, { ...report, stale: true, items: [
    { observedAt: asOf, value: 52, scale: '0–100' },
  ] }));
  await pressNode(renderer.root.findAllByType('Pressable' as never)
    .find(row => row.props.accessibilityLabel?.startsWith('Sentiment')), 'sentiment');
  assert.match(labels(), /52 · 0–100/);
  await retry();
  await act(async () => renderer.unmount());
  assert.ok(requests[6].signal.aborted);
});

test('Activity sectors preview page turnover and recover pool reads without disturbing the summary', async () => {
  const path = '/market/activity/sectors';
  const common = { coverage: 'sample', asOf, attribution: 'CG', nextCursor: null };
  const categories = [null, 0, 5, 4, 30000, 2].map((volumeUsd, i) =>
    ({ id: 'sector-' + i, name: 'Group ' + i, volumeUsd, change: 1.5 }));
  const items = ['A', 'B'].map(letter => ({
    network: 'solana', pool: letter.repeat(32), poolId: 'solana:' + letter.repeat(32),
    name: 'SOL / USDC', base: 'C'.repeat(32), quote: 'D'.repeat(32), venue: 'meteora-damm-v2',
    volumeUsd: 3200, liquidityUsd: null,
  }));
  let poolReads = 0;
  const { Activity } = activityScreen(async url => {
    if (url === path) return { ...common, network: 'cross-network', categories, nextCursor: 'second' };
    if (url === path + '?cursor=second') return { ...common, network: 'cross-network', categories: [] };
    if (url === path + '?categoryId=sector-4') {
      if (++poolReads === 1) return null;
      return { ...common, scope: 'solana', items };
    }
    return { ...common, scope: 'solana', items: [] };
  });
  const renderer = await mount(Activity, { active: true });
  const labels = () => textNodes(renderer).join('');
  const tap = (name: string) => pressNode(renderer.root.findByProps({ children: name }).parent, name);
  await tap('Sectors');
  assert.match(labels(), /24h turnover · All networks.*Group 4\$30\.0K.*Group 2.*Group 3.*Group 5.*Group 1\$0\.00/);
  assert.doesNotMatch(labels(), /Group 0/);
  await tap('Show all 6 sectors on this page');
  assert.match(labels(), /Group 0Unavailable/);
  await tap('Show fewer sectors');
  await tap('Group 4');
  assert.match(labels(), /24h price change · \+1\.50%.*Unavailable · Retry/);
  await pressNode(renderer.root.findByProps({ label: 'Unavailable · Retry' }), 'retry pools');
  assert.match(labels(), /Solana pools.*AAAA…AAAA.*Meteora DAMM v2.*BBBB…BBBB/);
  assert.equal(poolReads, 2);
  await pressNode(renderer.root.findByProps({ label: 'Next page' }), 'next');
  assert.doesNotMatch(labels(), /Group 4|Meteora/);
  await pressNode(renderer.root.findByProps({ label: 'First page' }), 'first');
  assert.equal(poolReads, 2);
  assert.match(labels(), /Group 4/);
  await act(() => renderer.unmount());
});

const trade = {
  id: 'orca-sol', signal: 'sell', kind: 'trades', observedAt: asOf, headline: 'Sellers lead on Orca',
  subject: 'Orca · SOL/USDC', window: '1h', mint: 'So11111111111111111111111111111111111111112', symbol: 'SOL',
  pressure: { buyUsd: 37, sellUsd: 63, previousSellPct: 0 },
  metric: { label: 'Sell volume', value: 63, unit: 'usd' },
  summary: 'Classified swaps only', coverage: 'One pool', attribution: 'Source',
  facts: [{ label: 'Trades', value: '17' }],
};
const firstPage = { items: [trade], asOf, partial: false, nextCursor: 'a&b' };

async function renderTimeline(readFeed?: (path: string) => Promise<unknown>) {
  const screen = activityScreen(readFeed, true);
  const renderer = await mount(screen.Activity, { active: true });
  const calls = () => screen.requests.filter(r => r.path.startsWith('/market/activity/'));
  const reply = (status: number, body: unknown) => act(async () => calls().at(-1)!.reply(status, body));
  const tap = (name: string) => pressNode(renderer.root.findByProps({ children: name }).parent, name);
  return { ...screen, renderer, calls, reply, tap, labels: () => textNodes(renderer).join('') };
}

test('Activity timeline cancels old filters, deduplicates pages and recovers expired cursors', async () => {
  const { renderer, calls, reply, tap, labels } = await renderTimeline();
  assert.equal(calls()[0].path, '/market/activity/timeline');
  await tap('Trades');
  assert.ok(calls()[0].signal.aborted);
  assert.equal(calls()[1].path, '/market/activity/timeline?kind=trades');
  await reply(200, firstPage);
  await act(async () => calls()[0].reply(404, null));
  assert.match(labels(), /Sellers lead.*Buy 37%Sell 63%/);
  await tap('Load more');
  assert.equal(calls()[2].path, '/market/activity/timeline?kind=trades&cursor=a%26b');
  await reply(200, { ...firstPage, nextCursor: 'two', partial: true });
  assert.equal(labels().split(trade.headline).length, 2);
  assert.match(labels(), /Partial coverage/);
  await tap('Load more');
  await reply(410, null);
  assert.match(labels(), /Sellers lead/);
  await tap('Activity changed · Reload latest');
  assert.equal(calls()[4].path, '/market/activity/timeline?kind=trades');
  await reply(200, { ...firstPage, items: [], nextCursor: null });
  assert.match(labels(), /No matching events/);
  await act(() => renderer.unmount());
});

test('Activity timeline retains the reading position and isolates event retries and token routing', async () => {
  const { renderer, calls, reply, tap, labels, refresh, routes } = await renderTimeline();
  await reply(200, firstPage);
  await act(async () => {
    renderer.root.findByType('List' as never).props.onScroll({ nativeEvent: { contentOffset: { y: 500 } } });
    refresh();
  });
  await reply(200, { ...firstPage, items: [{ ...trade, id: 'new', headline: 'New activity' }] });
  assert.doesNotMatch(labels(), /New activity/);
  await tap(trade.headline);
  assert.equal(calls()[2].path, '/market/activity/events/orca-sol');
  await reply(200, { ...trade, id: 'wrong' });
  await tap('Event unavailable · Retry');
  await reply(200, trade);
  assert.match(labels(), /Classified swaps only.*Trades17Previous hourBuy 100%Sell 0%.*One pool.*Source/);
  await tap('SOL · Token details and chart');
  assert.equal(JSON.stringify(routes), JSON.stringify([{ pathname: '/token/[mint]', params: { mint: trade.mint } }]));
  await tap('Close');
  await tap('Show latest activity');
  assert.match(labels(), /New activity/);
  assert.doesNotMatch(labels(), /Sellers lead/);
  await act(() => renderer.unmount());
});

test('withdrawn Activity entry falls back to the timeline while a temporary outage keeps retry', async () => {
  const screen = activityScreen(undefined, true);
  const renderer = await mount(screen.Activity, { active: true, eventId: 'sectors_123' });
  const reads = () => screen.requests.filter(r => r.path === '/market/activity/events/sectors_123');
  const answer = (status: number) => act(async () => reads().at(-1)!.reply(status, null));
  await answer(503);
  await pressNode(renderer.root.findByProps({ children: 'Event unavailable · Retry' }).parent, 'Retry');
  await answer(404);
  assert.doesNotMatch(textNodes(renderer).join(''), /Event unavailable|Loading event|Market activity/);
  assert.equal(renderer.root.findAllByType('List' as never).length, 1);
  await act(() => renderer.unmount());
});

test('Activity timeline offers reports only for missing endpoint and rejects malformed splits', async () => {
  const { renderer, reply, tap, labels } = await renderTimeline();
  await reply(200, { ...firstPage, items: [{ ...trade, pressure: { buyUsd: -1, sellUsd: 10 } }] });
  assert.doesNotMatch(labels(), /Sellers lead|Trending pools/);
  await tap('Couldn’t load activity · Retry');
  await reply(404, null);
  assert.match(labels(), /Timeline unavailable.*Trending pools/);
  await tap('Timeline unavailable · Retry');
  await reply(200, firstPage);
  assert.doesNotMatch(labels(), /Trending pools/);
  await act(() => renderer.unmount());
});

const samplePage = { coverage: 'sample', scope: 'solana', asOf, attribution: 'CG', nextCursor: null };
const discoveryPools = ['A', 'B'].map(letter => ({
  pool: letter.repeat(32), poolId: 'solana:' + letter.repeat(32), network: 'solana',
  name: 'Pair ' + letter, base: 'C'.repeat(32), quote: 'D'.repeat(32), venue: 'pumpswap',
  liquidityUsd: 5000, volumeUsd: 1000, period: '24h',
}));

test('Activity Discovery opens lists lazily and retries an append without losing either list', async () => {
  const reads: string[] = [];
  const trending = '/market/discovery?kind=trending';
  const recent = '/market/discovery?kind=new';
  const next = trending + '&cursor=a%26b';
  const { renderer, reply, tap, labels, calls } = await renderTimeline(async path => {
    reads.push(path);
    if (path === trending) return { ...samplePage, items: discoveryPools.slice(0, 1), nextCursor: 'a&b' };
    if (path === recent) return { ...samplePage, items: [{ ...discoveryPools[1], name: 'Recent pair' }] };
    if (path === next && reads.filter(r => r === next).length === 1) return null;
    if (path === next) return { ...samplePage, items: discoveryPools };
    return { ...samplePage, items: [] };
  });
  await reply(200, firstPage);
  assert.match(labels(), /Sellers lead/);
  assert.doesNotMatch(labels(), /Trending pools|New pools/);
  assert.equal(reads.length, 0);
  await pressNode(renderer.root.findByProps({ accessibilityLabel: 'More activity filters' }), 'more filters');
  await tap('Discovery');
  assert.equal(calls().at(-1)?.path, '/market/activity/timeline?kind=discovery');
  await reply(200, { ...firstPage, items: [], nextCursor: null });
  assert.match(labels(), /Trending pools.*New pools/);
  const discoveryReads = () => reads.filter(path => path.startsWith('/market/discovery'));
  assert.deepEqual(discoveryReads(), []);
  await tap('Trending pools');
  assert.deepEqual(discoveryReads(), [trending]);
  await tap('New pools');
  await tap('More pools');
  assert.match(labels(), /Pair A.*Unavailable · Retry.*Recent pair/);
  await tap('Unavailable · Retry');
  assert.deepEqual(discoveryReads(), [trending, recent, next, next]);
  assert.match(labels(), /Pair A.*Pair B.*Recent pair/);
  assert.equal(textNodes(renderer).filter(text => text === 'Pair A').length, 1);
  assert.doesNotMatch(labels(), /More pools|Unavailable · Retry/);
  await tap('All');
  assert.doesNotMatch(labels(), /Trending pools|New pools/);
  await act(() => renderer.unmount());
});

test('Activity event liquidity follows the opened event through pagination and resets on close', async () => {
  const events = discoveryPools.map(item => ({
    ...trade, kind: 'discovery', pressure: undefined, signal: 'new-' + item.pool,
    id: 'new-' + item.pool, headline: 'New ' + item.name, mint: item.base,
    pool: item.pool, quoteMint: item.quote, dex: item.venue,
  }));
  const paths = events.map(e => '/market/discovery/solana/' + e.pool + '/liquidity?eventId=' + e.id);
  const reads: string[] = [];
  const add = { id: 'deposit', kind: 'add', observedAt: asOf, volumeUsd: 25 };
  const remove = { id: 'withdrawal', kind: 'remove', observedAt: asOf, volumeUsd: 15 };
  const { renderer, reply, tap, labels } = await renderTimeline(async path => {
    reads.push(path);
    if (path === paths[0]) return { ...samplePage, coverage: 'partial', nextCursor: 'x&y', items: [add] };
    if (path === paths[1]) return { ...samplePage, coverage: 'page', items: [] };
    return { ...samplePage, coverage: 'page', items: [add, remove] };
  });
  await reply(200, { ...firstPage, items: events });
  await tap(events[0].headline);
  await reply(200, events[0]);
  assert.equal(reads.length, 0);
  await tap('Pool liquidity events');
  assert.deepEqual(reads, [paths[0]]);
  await tap('More events');
  const next = paths[0] + '&cursor=x%26y';
  assert.deepEqual(reads, [paths[0], next]);
  assert.match(labels(), /Added.*Removed/);
  assert.equal(labels().match(/Added/g)?.length, 1);
  await tap('Close');
  await tap(events[1].headline);
  await reply(200, events[1]);
  assert.doesNotMatch(labels(), /Added|Removed/);
  assert.deepEqual(reads, [paths[0], next]);
  await tap('Pool liquidity events');
  assert.deepEqual(reads, [paths[0], next, paths[1]]);
  assert.match(labels(), /No liquidity events/);
  await act(() => renderer.unmount());
});

test('Activity sector detail loads the chosen category by key independently of its chart', async () => {
  const event = {
    ...trade, id: 'sectors-1', headline: 'Sector turnover', kind: 'sectors',
    mint: undefined, symbol: undefined, pressure: undefined,
    sectors: [{ name: 'DeFi', categoryId: 'defi', volumeUsd: 900 }, { name: 'AI', categoryId: 'ai', volumeUsd: 500 }],
  };
  const reads: string[] = [];
  const { renderer, reply, tap, labels } = await renderTimeline(async path => {
    reads.push(path);
    return { ...samplePage, items: discoveryPools, constituents: discoveryPools, network: 'solana', period: '24h' };
  });
  await reply(200, { ...firstPage, items: [event] });
  await tap(event.headline);
  await reply(200, event);
  assert.equal(reads.length, 0);
  await pressNode(renderer.root.findByProps({ label: 'AI' }), 'AI');
  assert.deepEqual(reads, ['/market/activity/sectors?categoryId=ai']);
  assert.match(labels(), /Pair A.*Pair B/);
  await act(() => renderer.unmount());
});


test('Story pinning is reversible with fixed chart origin and a measured handoff for each day', async () => {
  const component = loadFeedComponent('./components/StoryDay.tsx');
  const Day = componentOf(component, 'StoryDay');
  let offset = 0;
  function interpolate({ inputRange, outputRange, extrapolateLeft }: {
    inputRange: number[]; outputRange: number[]; extrapolateLeft?: string;
  }) {
    if (offset <= inputRange[0]!) return outputRange[0];
    const end = inputRange.findIndex(x => x >= offset);
    if (end < 0) return extrapolateLeft ? offset - inputRange[0]! : outputRange.at(-1);
    const t = (offset - inputRange[end - 1]!) / (inputRange[end]! - inputRange[end - 1]!);
    return outputRange[end - 1]! * (1 - t) + outputRange[end]! * t;
  }
  const y = { interpolate };
  const measure = component.readerMotion as (value: typeof y, top: number, reduced: boolean) =>
    { scale: number; lift: number; stick: number };
  for (const [at, loss] of [[0, 0], [144, 0], [168, .015625], [192, .05], [240, .1], [800, .1], [192, .05], [20, 0]] as const) {
    offset = at;
    const frame = measure(y, 240, false);
    assert.equal(frame.scale, 1 - loss);
    assert.ok(Math.abs(frame.lift + 232 * loss) < .001);
    assert.equal(240 - at + frame.stick, Math.max(0, 240 - at));
    assert.equal(measure(y, 240, true).scale, 1);
  }
  const props = { y, start: 240, item: { label: 'Today', date: '31 Dec', rows: [{ id: 'a', text: 'A $2.50 price.' }] } };
  const view = await mount(Day, props);
  try {
    const box = view.root.findAll(node => !!node.props.onLayout && typeof node.type !== 'string');
    await act(async () => {
      box[0]!.props.onLayout({ nativeEvent: { layout: { y: 120, height: 300 } } });
      box[1]!.props.onLayout({ nativeEvent: { layout: { y: 0, height: 55 } } });
    });
    for (const [at, shift] of [[0, 0], [360, 0], [390, 30], [660, 245], [366, 6]] as const) {
      offset = at;
      await act(async () => view.update(React.createElement(Day, props)));
      const style = styleOfNode(box[1]);
      assert.equal((style.transform as { translateY: number }[])[0]!.translateY, shift);
    }
    assert.equal(textFromJson(view.toJSON()).join(''), 'Today31 DecA $2.50 price.');
  } finally { await act(async () => view.unmount()); }
});
