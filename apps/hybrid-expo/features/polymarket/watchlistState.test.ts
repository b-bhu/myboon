import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { createPublicClient } from '@polymarket/client';
import { readResolution } from './catalog/marketRules';
import { defaults } from './catalog/marketFinder';
import { finderFixture } from './catalog/marketFinder.fixture';
import type { EventFamily } from './catalog/model';
import { fastPairs, type RoundWindow } from './catalog/rounds';
import * as saved from './catalog/savedSearches';
import * as search from './catalog/universalSearch';
import { navigationFixture } from './navigationSession.fixture';
import * as navigation from './polymarket.navigation';
import * as watch from './watchlistState';

const conditionId = '0x' + 'a'.repeat(64);
const condition2 = '0x' + 'b'.repeat(64);
const game = 'Liverpool vs Everton';
const selection: watch.SaveSelection = {
  title: game, category: 'Sports', label: 'No', probability: .33, question: 'Liverpool to win?',
  target: { rootEventId: '10', eventId: '10', marketId: '100', assetId: '200', version: 'v2', conditionId,
    side: 'yes' }, // No is the first SDK outcome.
};
const other: watch.SaveSelection = {
  ...selection, question: 'Total goals', label: 'Under 2.5', probability: .7,
  target: { ...selection.target, eventId: '11', marketId: '101', assetId: '203', side: 'no', conditionId: condition2 },
};
const [event, no] = watch.saveOptions(selection, 100);
const [, under] = watch.saveOptions(other, 101);
const [, yes] = watch.saveOptions({ ...selection, label: 'Yes', probability: null,
  target: { ...selection.target, assetId: '201', side: 'no' } }, 102);
const series = { ...fastPairs[0], id: 7 };

function storage() {
  const data = new Map<string, string>();
  return {
    data, fail: false,
    getItem: async (key: string) => data.get(key) ?? null,
    async setItem(key: string, value: string) {
      if (this.fail) throw Error('write failed');
      data.set(key, value);
    },
  };
}

async function fixture(closed = false, final = false): Promise<EventFamily> {
  const sdk = createPublicClient({ fetch: async input => {
    const child = new URL(input instanceof Request ? input.url : input).pathname.endsWith('11');
    return Response.json({
      id: child ? '11' : '10', parentEventId: child ? '10' : null, title: game, active: true, closed,
      markets: [{
        active: true, closed: closed || child, acceptingOrders: true, version: 'v2',
        id: child ? '101' : '100', positionIds: child ? ['202', '203'] : ['200', '201'],
        conditionId: child ? condition2 : conditionId, question: child ? other.question : selection.question,
        outcomes: child ? ['Over 2.5', 'Under 2.5'] : ['No', 'Yes'], sportsMarketType: child ? 'totals' : 'moneyline',
        outcomePrices: child || final ? ['0', '1'] : ['0.35', '0.65'],
        umaResolutionStatus: child || final ? 'resolved' : null,
      }],
    });
  } });
  const root = await sdk.fetchEvent({ id: '10' });
  const children = [await sdk.fetchEvent({ id: '11' })];
  return { root, children, groups: new Map(), requestedEventId: root.id };
}

const resolver = (payouts?: number[]): typeof readResolution => (rules, signal) =>
  readResolution(rules, signal, createPublicClient({ fetch: async () => Response.json({ data: payouts ? [{
    condition_id: rules.condition, status: 'resolved', payouts, extended_review: false, was_disputed: false,
    new_version_q: false, last_update_timestamp: '2027-01-31T17:10:00Z', transaction_hash: null, log_index: null,
  }] : [] }) }));
const result: typeof readResolution = (rules, signal) =>
  rules.final ? resolver([0, 1000000])(rules, signal) : Promise.resolve(null);
const rows = (saves: watch.WatchSave[], family: EventFamily, previous: watch.WatchRow[] = []) =>
  watch.watchRows(saves, { resolution: result, family: async () => family, windows: async () => [] }, new AbortController().signal, 100, previous);

test('whole fixture and individual lines persist independently, replacing No loses only that baseline', async () => {
  const store = storage();
  await Promise.all([event, no, under].map(item => watch.changeWatchlist(store, 'Wallet', item, 'save')));
  const saved = await watch.loadWatchlist(store, 'wallet');
  assert.equal(saved.length, 3);
  assert.deepEqual(await watch.loadWatchlist(store, 'another'), []);
  const current = await rows(saved, await fixture());
  assert.equal(current.find(r => r.save.kind === 'outcome' && r.save.label === 'No')?.delta, 2);
  const changed = await watch.changeWatchlist(store, 'wallet', yes, 'save');
  assert.deepEqual(changed, [yes, under, event]);
  const updated = (await rows(changed, await fixture())).find(r => r.save.at === yes.at)!;
  assert.equal(updated.chance, .65);
  assert.equal(updated.delta, null, 'a later read cannot set the original baseline');
  assert.throws(() => watch.changeWatchlist(store, '', no, 'save'));
});

test('a mixed family stays active through closing and resolves only after its last result', async () => {
  const family = await fixture(true);
  const grouped = await rows([event, no, under], family);
  const active = watch.watchGroups(grouped, false, 'Sports', 'Recently saved');
  assert.equal(active.length, 1);
  assert.equal(active[0].lines.length, 2);
  assert.ok(active[0].lines.every(r => r.status === 'Awaiting result'));
  assert.equal(watch.watchGroups(grouped, true, 'All', 'Biggest move')[0].lines[0].status, 'Under 2.5 won');
  assert.equal(watch.watchGroups(grouped, true, 'Crypto', 'Closing soon').length, 0);
  const verified = await rows([event, no, under], await fixture(true, true));
  assert.equal(watch.watchGroups(verified, true, 'All', 'Closing soon')[0].lines.length, 3);
  family.children[0].markets[0].conditionId = family.root.markets[0].conditionId;
  const missing = (await rows([under], family, grouped))[0];
  assert.equal(missing.stale, true);
  assert.equal(missing.final, true, 'retain verified status when a replacement line cannot be verified');
  const blank = (await rows([under], family))[0];
  assert.equal(blank.chance, null);
  assert.equal(blank.stale, true);
});

test('a final price never picks a winner without exact settlement payouts', async () => {
  const family = await fixture(true, true);
  const read = async (payouts?: number[]) => (await watch.watchRows([no], {
    resolution: resolver(payouts), family: async () => family, windows: async () => [],
  }, new AbortController().signal, 100))[0];
  assert.equal((await read()).status, 'Resolved');
  assert.equal((await read()).chance, null);
  assert.equal((await read([500000, 500000])).status, 'Split result');
  assert.equal((await read([1000000, 0])).status, 'No won');
});

test('rolling saves switch at the exact boundary while the fixed outcome keeps its original contract', async () => {
  const family = await fixture(true, true);
  family.root.slug = 'btc-updown-5m-10';
  const [, fixed, rolling] = watch.saveOptions({ ...selection,
    target: { ...selection.target, roundSlug: family.root.slug }, series, category: 'Crypto',
  }, 100);
  assert.equal(rolling.kind, 'rolling');
  assert.ok(!('target' in rolling) && !('baseline' in rolling));
  const windows: RoundWindow[] = [0, 1].map(n => ({
    id: String(10 + n), start: n * 300_000, end: (n + 1) * 300_000, active: true, scheduled: true,
    link: { conditionId: n ? condition2 : conditionId, roundSlug: 'btc-updown-5m-' + (10 + n),
      upId: String(201 + 2 * n), downId: String(200 + 2 * n) },
  }));
  const read = (now: number) => watch.watchRows([rolling, fixed], {
    resolution: result, family: async () => family, windows: async actual => { assert.deepEqual(actual, series); return windows; },
  }, new AbortController().signal, now);
  assert.equal((await read(299_999)).find(r => r.round)?.round?.id, '10');
  const after = await read(300_000);
  assert.equal(after.find(r => r.round)?.round?.id, '11');
  assert.equal(after.find(r => r.round)?.delta, null);
  assert.equal(after.find(r => r.final)?.save, fixed);
  assert.equal((await read(600_000)).find(r => r.save.kind === 'rolling')?.status, 'No live round');
});

test('failed writes recover, Undo survives restart and does not touch searches, alerts or newer choices', async () => {
  const store = storage();
  store.data.set('alerts', 'independent');
  await saved.persistSearches(store, 'alice', [{ name: 'Cup', criteria: { scope: 'Sports', text: 'cup', finder: defaults() } }]);
  await watch.changeWatchlist(store, 'alice', no, 'save');
  store.fail = true;
  await assert.rejects(watch.changeWatchlist(store, 'alice', no, 'remove'));
  assert.deepEqual(await watch.loadWatchlist(store, 'alice'), [no]);
  store.fail = false;
  assert.deepEqual(await watch.changeWatchlist(store, 'alice', no, 'remove'), []);
  await watch.changeWatchlist(store, 'alice', no, 'undo');
  assert.deepEqual(await watch.loadWatchlist(store, 'ALICE'), [no]);
  await watch.changeWatchlist(store, 'alice', yes, 'save');
  assert.deepEqual(await watch.changeWatchlist(store, 'alice', no, 'undo'), [yes]);
  assert.equal(store.data.get('alerts'), 'independent');
  assert.equal((await saved.loadSearches(store, 'alice'))[0].name, 'Cup');
});

async function mount(t: TestContext, store: ReturnType<typeof storage>, screen: 'save' | 'list') {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = navigationFixture();
  const reads: search.SearchCriteria[] = [];
  const routes: unknown[] = [];
  f.router.push = route => { routes.push(route); };
  const shared = {
    '@react-native-async-storage/async-storage': store,
    '@/components/ui/ActionTray': f.load('../../components/ui/ActionTray/index.tsx'),
    './watchlistState': watch, './polymarket.navigation': navigation,
  };
  const saving = f.load('WatchSave.tsx', {
    ...shared, '@/features/wallet/components/ConnectionSheet': { ConnectionSheet: () => null },
    '@/features/wallet/components/useConnectionSheet': { useConnectionSheet: () => ({}) },
  }) as typeof import('./WatchSave');
  const family = await fixture();
  const { Watchlist } = f.load('Watchlist.tsx', {
    ...shared, './WatchSave': saving,
    './WatchAlertPanel': { useAlertList: () => ({}) },
    './catalog/marketRules': { readResolution: result },
    './catalog/crypto': {}, './catalog/family': { matchDetails: async () => family },
    './catalog/rounds': {}, './catalog/savedSearches': saved,
    './UniversalSearch': f.load('UniversalSearch.tsx', {
      ...shared, ...finderFixture(f, store),
      './catalog/search': { ...search, searchPage: async (criteria: search.SearchCriteria) => {
        reads.push(criteria);
        return { groups: [] };
      } },
    }),
    '@/hooks/useFocusedAppStateInterval': {
      useFocusedAppStateInterval(callback: (isCurrent: () => boolean) => void, _delay: number, settings: { resetKey: string }) {
        const latest = React.useRef(callback);
        latest.current = callback;
        React.useEffect(() => { latest.current(() => true); }, [settings.resetKey]);
      },
    },
  }) as typeof import('./Watchlist');
  let tree!: ReactTestRenderer;
  const back = { current: null as null | (() => boolean) };
  const render = (walletKey: string | null) => act(async () => {
    const node = screen === 'save' ? React.createElement(saving.WatchSaveScope, { walletKey },
      React.createElement(saving.SaveButton, { selection }))
      : React.createElement(Watchlist, { walletKey, onBack() {}, onDiscover() {}, dismissPanel: back });
    if (tree) tree.update(node); else tree = create(node);
  });
  const find = (name: string) => tree.root.findAll(node =>
    typeof node.type === 'string' && node.props.accessibilityLabel === name).at(-1);
  const press = (name: string) => act(async () => {
    const button = find(name);
    assert.ok(button && button.props.onPress && !button.props.disabled, name);
    button.props.onPress();
  });
  t.after(async () => { await act(async () => tree.unmount()); });
  return { render, find, press, back, routes, reads, visible: () => JSON.stringify(tree.toJSON()),
    focus: (active: boolean) => { f.screenFocused = active; return render('Bob'); } };
}

test('mounted detail saves No, survives failed write, offers Undo, and clears its sheet when signed out', async t => {
  const store = storage();
  const ui = await mount(t, store, 'save');
  await ui.render('Alice');
  await ui.press('Save to Watchlist');
  await ui.press('Save Whole event');
  store.fail = true;
  await ui.press('Save No');
  assert.match(ui.visible(), /Couldn’t update/);
  store.fail = false;
  await ui.press('Save No');
  const items = await watch.loadWatchlist(store, 'Alice');
  assert.equal(items.length, 2);
  assert.deepEqual(items[0].kind === 'outcome' && items[0].target, selection.target);
  await ui.press('Remove No');
  await ui.press('Undo removal');
  assert.deepEqual(await watch.loadWatchlist(store, 'Alice'), items);
  await ui.render(null);
  assert.equal(ui.find('Remove No'), undefined);
  await ui.press('Save to Watchlist');
  assert.ok(ui.find('Sign in'));
});

test('mounted Watchlist discards late wallet reads, restores exact search filters and manages one line', async t => {
  const store = storage();
  await watch.changeWatchlist(store, 'Bob', no, 'save');
  const criteria: saved.FinderCriteria = { text: 'Liverpool', scope: 'Sports', finder: { ...defaults(), sort: 'soon' } };
  await saved.persistSearches(store, 'Bob', [{ name: 'Kickoff', criteria }]);
  const get = store.getItem;
  let release!: () => void;
  store.getItem = key => key.endsWith(':alice') ? new Promise(resolve => {
    release = () => resolve(JSON.stringify([under]));
  }) : get(key);
  const ui = await mount(t, store, 'list');
  await ui.render('Alice');
  await ui.render('Bob');
  await act(async () => release());
  assert.doesNotMatch(ui.visible(), /Under 2.5/);
  assert.match(ui.visible(), /\+2 pp/);
  await ui.press('Filter category All');
  await ui.press('Sports');
  await ui.press('Sort by Recently saved');
  await ui.press('Biggest move');
  await ui.press('Open No for ' + game);
  assert.deepEqual(ui.routes, [navigation.getPolymarketInspectionHref(selection.target)]);
  await ui.focus(false);
  await ui.focus(true);
  assert.ok(ui.find('Filter category Sports'));
  assert.ok(ui.find('Sort by Biggest move'));
  await ui.press('Manage No for ' + game);
  await ui.press('Remove No');
  await ui.press('Undo removal');
  assert.deepEqual(await watch.loadWatchlist(store, 'Bob'), [no]);
  await ui.press('Searches');
  await ui.press('Open saved search Kickoff');
  await act(async () => t.mock.timers.tick(300));
  assert.equal(ui.reads.at(-1)?.scope, 'Sports');
  assert.equal(ui.reads.at(-1)?.text, 'Liverpool');
  assert.equal(ui.reads.at(-1)?.finder?.sort, 'soon');
  await act(async () => { assert.equal(ui.back.current?.(), true); });
  assert.ok(ui.find('Open saved search Kickoff'));
  await ui.render(null);
  assert.doesNotMatch(ui.visible(), /Kickoff|Liverpool/);
  assert.ok(ui.find('Sign in'));
});
