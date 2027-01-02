import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { createOddsFormatStore, formatOdds, type OddsFormat } from '../../hooks/oddsFormat';
import { navigationFixture } from './navigationSession.fixture';
import { formatPreviewOdds } from './previewOdds';

const probability = 0.3765;
const target = { assetId: 'yes-asset', conditionId: 'condition', marketId: 'market', side: 0, version: 1 };
const other = { ...target, assetId: 'no-asset', side: 1 };
const outcomes = [
  { side: 0, label: 'Yes', target, probability, price: 0.38125, book: { asks: [1] } },
  { side: 1, label: 'No', target: other, probability: 1 - probability, price: 0.6325, book: { asks: [1] } },
];
const item = {
  type: 'binary', title: 'Will it happen?', category: 'World', volume: null,
  outcomes: outcomes.map(o => ({ asset: o.target.assetId, label: o.label, price: o.probability })),
};
const detail = { initial: 0, outcomes, question: item.title, rules: { final: false }, volume: null };
const h = React.createElement;

function memory(initial: string | null = null) {
  const values = new Map<string, string>();
  if (initial != null) values.set('odds_format', initial);
  return {
    values,
    async getItem(key: string) { return values.get(key) ?? null; },
    async setItem(key: string, value: string) { values.set(key, value); },
  };
}

function surfaces(storage = memory()) {
  const fixture = navigationFixture(storage);
  const { load } = fixture;
  const common = { '@/lib/format': { formatUsdCompact: String } };
  const { DiscoverCard, DiscoverRound } = load('./DiscoverCards.tsx', {
    ...common, './catalog/discoverHome': {},
  });
  const stream = { status: 'live' };
  const { BinaryQuestion } = load('./BinaryQuestion.tsx', {
    ...common,
    './catalog/selection': { binarySelection: () => ({ status: 'Open', verified: true, outcomes }) },
    './components/OddsHistory': { OddsHistory: 'OddsHistory' },
    './components/OrderbookView': { OrderbookView: 'OrderbookView' },
    './components/OrderComposerSheet': { OrderComposerSheet: 'OrderComposerSheet' },
    './orderbookQuote': { buildExecutableBuyQuote: () => ({ executable: false }) },
    './usePolymarketMarketStream': { usePolymarketMarketStream: () => stream },
  });
  const { Choice } = load('./CivicFeed.tsx', {
    '@/hooks/useFocusedAppStateInterval': {}, './catalog/civic': {},
    './polymarket.navigation': { getPolymarketInspectionHref: (value: unknown) => value },
  });
  const searchTargets: unknown[] = [];
  const criteria = { text: 'fixture', scope: 'Everywhere', shortcut: null, finder: {} };
  const searchLine = {
    id: 'line', label: 'Fixture winner', status: 'Live', volume: null,
    choices: [{ ...outcomes[0], quote: { depth: 12, ask: 0.38125, spread: 1.5 } },
      { ...outcomes[1], probability: null }],
  };
  const { SearchResults } = load('./UniversalSearch.tsx', {
    '@/components/ui/ActionTray': {}, './polymarket.navigation': {}, './FinderControls': {}, './CalendarResults': {},
    './catalog/marketFinder': { needsBooks: () => true },
    './catalog/search': {
      searchPage: async () => ({ groups: [{ id: 'fixture', title: 'Fixture', lines: [searchLine] }] }),
    },
  }, {
    setTimeout: (callback: () => void) => { callback(); return 1; }, clearTimeout: () => {},
    setInterval: () => 1, clearInterval: () => {},
  });
  const save = { kind: 'outcome', target, title: item.title, question: item.title, label: 'Yes', baseline: probability, at: 1 };
  const saved = { save, chance: probability, delta: 2.5, status: 'Open', stale: false, final: false };
  const { Watchlist } = load('./Watchlist.tsx', {
    '@/components/ui/ActionTray': { ActionTray: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => visible ? children : null },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: () => {} },
    './catalog/crypto': {}, './catalog/marketRules': {}, './catalog/family': {}, './catalog/rounds': {},
    './catalog/savedSearches': {}, './polymarket.navigation': {}, './UniversalSearch': { UniversalSearch: () => null },
    './WatchAlertPanel': { useAlertList: () => ({}) },
    './WatchSave': { useWatchlist: () => ({ items: [save] }), StorageStatus: () => null, WatchAction: () => null },
    './watchlistState': {
      pendingRow: () => saved, watchKey: () => 'yes-asset', sorts: [],
      watchGroups: (rows: unknown[]) => [{ id: 'group', title: item.title, lines: rows }],
    },
  });
  let select!: (format: OddsFormat) => void;
  function Settings() {
    select = fixture.odds.useOddsFormat().setFormat;
    return null;
  }
  const inspected: unknown[] = [];
  const row = { label: 'Winner', selected: true, onInspect() {}, onPreview: (...args: unknown[]) => inspected.push(...args) };
  function tree(stale = false, read = 'ready') {
    saved.stale = stale;
    return h(React.Fragment, null,
      h(Settings),
      h(DiscoverCard, { item, prices: {}, now: 1, connected: !stale, onOpen() {} }),
      h(DiscoverRound, { round: { currentPrice: 70000, priceToBeat: 69000, upPrice: probability, downPrice: null },
        width: 320, remaining: '15 minutes', chart: null, onOpen() {} }),
      h(Choice, { choice: outcomes[0], line: { label: 'Winner' }, stale, remember() {} }),
      h(SearchResults, { criteria, landing: null, broad: false, broaden() {},
        onInspect: (selection: unknown) => { searchTargets.push(selection); } }),
      h(Watchlist, { walletKey: 'wallet', dismissPanel: { current: null }, onBack() {}, onDiscover() {} }),
      h(BinaryQuestion, { detail, read, retry() {}, attempt: 0, row }),
    );
  }
  return { tree, stream, select: (format: OddsFormat) => select(format), inspected, searchTargets, fixture };
}

function control(view: ReactTestRenderer, label: string) {
  const node = view.root.findAll(n => typeof n.type === 'string' && n.props.accessibilityLabel === label)[0];
  assert.ok(node, 'Missing control ' + label);
  return node.props;
}

function visible(view: ReactTestRenderer) {
  return view.root.findAll(n => typeof n.type === 'string' && String(n.type) === 'Text')
    .map(n => n.children.filter(child => typeof child === 'string').join(''));
}

function checkMounted(view: ReactTestRenderer, card: string, precise: string, description: string) {
  const text = visible(view);
  assert.ok(text.includes('Yes  ' + card));
  assert.ok(text.includes('Up  ' + card));
  assert.ok(text.includes(precise));
  assert.ok(text.filter(value => value === description).length >= 2);
  assert.ok(text.includes(precise + ' Yes'));
  assert.ok(view.root.findAll(n => typeof n.type === 'string' &&
    n.props.accessibilityLabel?.includes('Will it happen?. World. Yes ' + card)).length > 0);
  assert.ok(view.root.findAll(n => typeof n.type === 'string' &&
    n.props.accessibilityLabel?.includes('Up ' + card + '. Down Unavailable')).length > 0);
  control(view, 'Inspect Winner, Yes, ' + precise);
  const searchOdds = precise.endsWith('%')
    ? probability.toLocaleString(undefined, { style: 'percent', maximumFractionDigits: 2 }) : precise;
  assert.ok(text.includes('Yes ' + searchOdds));
  assert.equal(control(view, 'Inspect Fixture winner, Yes').accessibilityValue.text, searchOdds);
  assert.equal(control(view, 'Inspect Fixture winner, No').accessibilityValue.text, 'Unavailable');
  assert.equal(control(view, 'Inspect Yes').accessibilityValue.text, description);
  assert.equal(control(view, 'Inspect ' + item.title).accessibilityValue.text, precise + ' Yes');
  assert.equal(control(view, 'Open Yes for ' + item.title).accessibilityValue.text,
    'Open, ' + description + ', 2.5 percentage points since saving');
}

test('Mounted odds share preference and restore it after remount', async () => {
  const storage = memory();
  const app = surfaces(storage);
  let view!: ReactTestRenderer;
  await act(async () => { view = create(app.tree()); });
  try {
    checkMounted(view, '38%', '37.65%', '37.65% chance');
    await act(async () => { app.select('decimal'); });
    checkMounted(view, '2.66', '2.66', '2.66');
    await act(async () => { app.select('points'); });
    checkMounted(view, '+166', '+166', '+166');
    assert.equal(storage.values.get('odds_format'), 'points');
  } finally { await act(async () => { view.unmount(); }); }
  const relaunched = surfaces(storage);
  await act(async () => { view = create(relaunched.tree()); });
  try { checkMounted(view, '+166', '+166', '+166'); }
  finally { await act(async () => { view.unmount(); }); }
});

test('Preview precision and existing decimal and points conventions', () => {
  assert.equal(formatPreviewOdds(probability, 'probability'), '38%');
  assert.equal(formatPreviewOdds(probability, 'probability', 2), '37.65%');
  assert.equal(formatPreviewOdds(0.123456, 'probability', 2), '12.35%');
  assert.equal(formatPreviewOdds(0.4, 'probability', 2), '40%');
  assert.equal(formatPreviewOdds(probability, 'decimal'), '2.66');
  assert.equal(formatPreviewOdds(probability, 'points'), '+166');
  for (const format of ['decimal', 'points'] as const) {
    for (const price of [0.001, probability, 0.5, 0.999]) {
      assert.equal(formatPreviewOdds(price, format, 2), formatOdds(price, format));
    }
  }
  for (const format of ['probability', 'decimal', 'points'] as const) {
    for (const price of [null, undefined, NaN, Infinity, -1, 1.01]) {
      assert.equal(formatPreviewOdds(price, format), 'Unavailable');
      assert.equal(formatPreviewOdds(price, format, 2, ''), '');
    }
  }
});

test('Invalid storage, stale readings and endpoints recover safely', async () => {
  for (const [format, zero, one] of [
    ['probability', '0%', '100%'], ['decimal', '∞', '1.00'], ['points', '+∞', '+0'],
  ] as const) {
    assert.equal(formatPreviewOdds(0, format, 2), zero);
    assert.equal(formatPreviewOdds(1, format, 2), one);
  }
  const storage = memory('invalid');
  const app = surfaces(storage);
  let view!: ReactTestRenderer;
  await act(async () => { view = create(app.tree()); });
  try {
    checkMounted(view, '38%', '37.65%', '37.65% chance');
    app.stream.status = 'degraded';
    await act(async () => { view.update(app.tree(true)); app.select('decimal'); });
    assert.equal(storage.values.get('odds_format'), 'decimal');
    assert.ok(visible(view).includes('Yes  Unavailable'));
    control(view, 'Inspect Winner, Yes, Unavailable');
    assert.equal(control(view, 'Inspect Yes').accessibilityValue.text, 'Chance unavailable');
    assert.equal(control(view, 'Inspect ' + item.title).accessibilityValue.text, 'Open');
    assert.match(control(view, 'Open Yes for ' + item.title).accessibilityValue.text, /^Stale, Open, Chance unavailable/);
    app.stream.status = 'live';
    await act(async () => { view.update(app.tree(false, 'loading')); });
    assert.equal(control(view, 'Inspect Yes').accessibilityValue.text, 'Chance unavailable');
    assert.equal(control(view, 'Buy Yes Unavailable for ' + item.title).disabled, true);
    await act(async () => { view.update(app.tree()); });
    checkMounted(view, '2.66', '2.66', '2.66');
  } finally { await act(async () => { view.unmount(); }); }

  let finishRead!: (value: string) => void;
  let finishWrite!: () => void;
  const writes: string[] = [];
  const store = createOddsFormatStore({
    getItem: () => new Promise(resolve => { finishRead = resolve; }),
    async setItem(key, value) {
      assert.equal(key, 'odds_format');
      if (value === 'decimal') await new Promise<void>(resolve => { finishWrite = resolve; });
      writes.push(value);
    },
  });
  const unsubscribe = store.subscribe(() => {});
  await Promise.resolve();
  store.setFormat('decimal');
  store.setFormat('points');
  finishRead('probability');
  await Promise.resolve();
  assert.equal(store.getSnapshot(), 'points');
  assert.deepEqual(writes, []);
  finishWrite();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(writes, ['decimal', 'points']);
  unsubscribe();
});

test('Selection identity and non-odds units survive format changes', async () => {
  const app = surfaces();
  let view!: ReactTestRenderer;
  await act(async () => { view = create(app.tree()); });
  try {
    await act(async () => { control(view, 'Inspect No').onPress(); });
    await act(async () => { control(view, 'Order book').onPress(); });
    for (const format of ['probability', 'decimal', 'points'] as const) {
      await act(async () => { app.select(format); });
      assert.equal(control(view, 'Inspect No').accessibilityState.selected, true);
      assert.equal(control(view, 'Inspect Yes').accessibilityState.selected, false);
      assert.equal(control(view, 'Order book').accessibilityState.selected, true);
      const search = control(view, 'Inspect Fixture winner, Yes');
      assert.equal(search.disabled, false);
      await act(async () => { search.onPress({ currentTarget: null }); });
      assert.equal(app.searchTargets.shift(), target);
      assert.ok(visible(view).includes('12 shares at 38.125¢   1.5¢ spread'));
      const book = view.root.find(n => typeof n.type === 'string' && String(n.type) === 'OrderbookView');
      assert.equal(book.props.selected, other);
      assert.equal(book.props.book, outcomes[1].book);
      const buy = control(view, 'Buy No 63.25¢ for ' + item.title);
      assert.equal(buy.disabled, false);
      await act(async () => { buy.onPress(); });
      assert.equal(app.inspected.shift(), other);
      assert.equal(app.inspected.shift(), 0.6325);
      assert.ok(visible(view).includes('+2.5 pp since saving'));
      assert.ok(visible(view).includes('$69,000.00'));
      assert.ok(visible(view).includes('$70,000.00'));
      assert.equal(control(view, 'Inspect No').accessibilityValue.text,
        format === 'probability' ? '62.35% chance' : formatOdds(1 - probability, format));
    }
  } finally { await act(async () => { view.unmount(); }); }
});
