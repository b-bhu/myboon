import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { URL as NodeURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { createPublicClient } from '@polymarket/client';
import { client } from './catalog/client';
import * as browser from './catalog/matchBrowser';
import * as sports from './catalog/discoverHome';
import { lifecycle } from './catalog/marketRules';
import * as selection from './catalog/selection';
import * as search from './catalog/universalSearch';
import * as watch from './watchlistState';
import type { PolymarketInspectionTarget as Target } from './polymarket.navigation';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const now = Date.parse('2027-01-10T12:00:00Z');
const title = 'Aston Villa vs Liverpool';
function market(id: string, line: number, changes: object = {}) {
  return { id, slug: 'total-' + id, question: 'Match total ' + line,
    groupItemTitle: 'Match total ' + line, sportsMarketType: 'soccer_totals', line,
    version: 'v2', active: true, closed: false, acceptingOrders: true,
    outcomes: ['Over', 'Under'], outcomePrices: ['0.665', '0.335'],
    conditionId: '0x' + id.padStart(64, 'a'), positionIds: [id + '1', id + '2'],
    clobTokenIds: [id + '3', id + '4'], ...changes };
}
function snapshot(changes: object = {}, sibling: object = {}) {
  return { id: '10', slug: 'epl-ast-liv', title, active: true, closed: false, restricted: true,
    tags: [{ id: '1', label: 'Sports', slug: 'sports' }],
    markets: [market('21', 2.5, changes), market('22', 3.5, sibling)] };
}
function target(id: string): Target {
  return { rootEventId: '10', eventId: '10', marketId: id, version: 'v2', side: 'no',
    conditionId: '0x' + id.padStart(64, 'a'), assetId: id + '2' };
}
const under = target('21');
const other = target('22');
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function catalog(t: TestContext) {
  let current = snapshot(), reads = 0;
  const sdk = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/events/keyset') return Response.json({ events: [] });
    if (url.pathname === '/public-search') return Response.json({ events: [current] });
    assert.equal(url.pathname, '/events/10');
    reads++;
    return Response.json(current);
  } });
  for (const method of ['fetchEvent', 'listEvents', 'search'] as const) t.mock.method(client, method, sdk[method]);
  t.mock.method(Date, 'now', () => now);
  return { sdk, reads: () => reads, set: (next: ReturnType<typeof snapshot>) => { current = next; } };
}
async function missingEvidence(feed: ReturnType<typeof catalog>) {
  const normalized = async (changes: object) => {
    feed.set(snapshot(changes));
    return (await feed.sdk.fetchEvent({ id: '10' })).markets[0].state;
  };
  const open = await normalized({});
  const paused = await normalized({ acceptingOrders: false });
  assert.notDeepEqual(open, paused, 'SDK must retain affirmative order suspension');
  const candidates = await Promise.all(['acceptingOrders', 'closed', 'active'].map(async field => {
    const raw = { [field]: undefined };
    const sdk = createPublicClient({ fetch: async () => Response.json(snapshot(raw)) });
    const omitted = (await sdk.fetchEvent({ id: '10' })).markets[0].state;
    const alternate = createPublicClient({ fetch: async () => Response.json(snapshot({ [field]: field === 'closed' })) });
    const explicit = (await alternate.fetchEvent({ id: '10' })).markets[0].state;
    return { raw, omitted, explicit };
  }));
  const missing = candidates.find(c => !isDeepStrictEqual(c.omitted, c.explicit) &&
    !isDeepStrictEqual(c.omitted, open) && !isDeepStrictEqual(c.omitted, paused));
  assert.ok(missing, 'A missing public flag must survive SDK normalization distinctly from either boolean');
  assert.notDeepEqual(missing.omitted, missing.explicit);
  assert.notDeepEqual(missing.omitted, open);
  assert.notDeepEqual(missing.omitted, paused);
  return missing.raw;
}
function evaluate(file: string, imports: Record<string, unknown>, globals: Record<string, unknown> = {}) {
  const source = readFileSync(new NodeURL(file, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { fileName: file, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const exports: Record<string, any> = {};
  runInNewContext(code, { exports, Date, AbortController, console, ...globals,
    require(name: string) {
      assert.ok(Object.hasOwn(imports, name), 'Unexpected dependency ' + name);
      return imports[name];
    } }, { filename: file });
  return exports;
}
function accessBoundary() {
  const requests: ReturnType<typeof deferred<Response>>[] = [];
  const unused = () => { throw Error('Unexpected account or order operation'); };
  const access = evaluate('./accessReads.ts', {
    '@/lib/api': { fetchWithTimeout(url: string, options: RequestInit) {
      assert.equal(new URL(url).pathname, '/api/geoblock');
      assert.equal(options.cache, 'no-store');
      const request = deferred<Response>();
      requests.push(request);
      return request.promise;
    } },
    '@polymarket/client/actions': { fetchBuilderFeeRates: unused, fetchMarketInfo: unused, fetchNegRisk: unused },
    './accountOverview': { projectAccountOverview: unused }, './catalog/client': { client },
    './catalog/marketRules': { contractRules: unused, readResolution: unused, resolutionAllowsEntry: unused },
    './catalog/model': { assetId: unused }, './catalog/rounds': { isCurrentRound: unused, isFastRound: unused },
    './polymarket.signing': { POLYMARKET_BUILDER_CODE: undefined },
    './position/buyExposure': { readBuyExposure: unused }, './tradePermissions': { missingBuyPermissions: unused },
    './polymarket.api': { fetchClobBalance: unused, fetchOpenOrders: unused, fetchPortfolio: unused },
    './polymarket.navigation': { parseInspectionTarget: unused },
  });
  return { access, requests };
}
type Row = {
  label: string; selected: boolean; publicStatus?: string;
  accessState?: 'checking' | 'unknown' | 'restricted' | 'eligible';
  canPreview?: boolean; onInspect(): void;
  onPreview(target: Target, price: number | null): void;
};
type Question = { detail: browser.FixtureLine['detail']; row: Row; retry(): void };
async function mounted(t: TestContext, initial: Target = under) {
  const feed = catalog(t);
  const { access, requests } = accessBoundary();
  const timers = new Map<number, () => void>();
  let timer = 0, tickets = 0;
  const forbidden = () => { tickets++; assert.fail('Unexpected ticket or trading operation'); };
  const { BinaryQuestion } = evaluate('./BinaryQuestion.tsx', {
    react: React, 'react/jsx-runtime': jsx,
    'expo-image': { Image: 'Image' }, 'expo-router': { useFocusEffect: (fn: React.EffectCallback) => React.useEffect(fn, [fn]) },
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: (v: unknown) => v } },
    '@/theme': { tokens: { colors: {}, spacing: {}, fontSize: {}, radius: {} },
      semantic: { text: {}, background: {}, border: {}, sentiment: {} } },
    '@/lib/format': { formatUsdCompact: String }, '@/hooks/useOddsFormat': { useOddsFormat: () => ({ format: 'probability' }) },
    './previewOdds': { formatPreviewOdds: (p: number) => p == null ? '' : p * 100 + '%' },
    './WatchSave': { SaveButton: 'Save' }, './AccessDraftSheet': { useAccessDraft: () => forbidden },
    './MarketRules': { useRuleEvidence: (rules: Question['detail']['rules']) => ({
      status: lifecycle(rules, null, now), allow: () => true, read: 'ready',
    }) },
    './catalog/selection': selection, './position/OwnedPicks': { OwnedPicks: 'Owned' },
    './components/OddsHistory': { OddsHistory: 'History' }, './components/OrderbookView': {},
    './components/OrderComposerSheet': { OrderComposerSheet: forbidden }, './orderbookQuote': {},
    './usePolymarketMarketStream': { usePolymarketMarketStream: (ids: string[], options: { conditionId: string }) => ({
      status: 'live', closed: [], prices: {}, books: Object.fromEntries(ids.map(assetId => [assetId, {
        conditionId: options.conditionId, assetId, asks: [{ price: .335, size: 50 }], bids: [],
      }])),
    }) },
  }, { setTimeout, clearTimeout });
  const { MatchBrowser } = evaluate('./MatchBrowser.tsx', {
    react: React, 'react/jsx-runtime': jsx,
    'expo-image': { Image: 'Image' }, 'expo-router': { useFocusEffect: (fn: React.EffectCallback) => React.useEffect(fn, [fn]) },
    'react-native': { View: 'View', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput',
      Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator', StyleSheet: { create: (v: unknown) => v } },
    '@/components/ui/ActionTray': { ActionTray: 'ActionTray' },
    '@/theme': { tokens: { colors: {}, spacing: {}, fontSize: {}, radius: {} }, semantic: { text: {}, background: {} } },
    './accessReads': access, './BinaryQuestion': { BinaryQuestion },
    './MarketRules': { useRuleEvidence: forbidden }, './catalog/discoverHome': sports,
    './catalog/matchBrowser': browser, './catalog/selection': selection,
    './AccessDraftSheet': { AccessDraftSheet: forbidden }, './OrderManager': { MarketOrders: 'Orders' },
    './usePolymarketMarketStream': { usePolymarketMarketStream: forbidden },
  }, { setInterval(fn: () => void) { timers.set(++timer, fn); return timer; },
    clearInterval(id: number) { timers.delete(id); } });
  let tree!: ReactTestRenderer;
  let disposed = false;
  const element = (target: Target) => React.createElement(MatchBrowser, { request: { target } });
  const dispose = async () => {
    if (!disposed) { disposed = true; await act(async () => { tree.unmount(); }); }
    assert.equal(timers.size, 0);
  };
  await act(async () => { tree = create(element(initial)); });
  t.after(dispose);
  function question(wanted: Target): Question {
    const found = tree.root.findAll(node => node.type === BinaryQuestion &&
      node.props.detail.conditionId === wanted.conditionId);
    assert.equal(found.length, 1, 'The inspected line remains visible while access is checked');
    const props = found[0].props as Question;
    assert.ok(props.detail.outcomes.some(o => o.target && browser.sameContract(o.target, wanted)));
    return props;
  }
  function check(wanted: Target, status: string, viewer: Row['accessState'], allowed: boolean) {
    const { row, detail } = question(wanted);
    assert.equal(row.selected, true);
    assert.equal(row.publicStatus, status);
    assert.equal(row.accessState, viewer);
    assert.equal(row.canPreview, allowed);
    const rendered = tree.root.find(n => n.type === BinaryQuestion && n.props.row.selected);
    const heading = rendered.find(n => n.props.accessibilityLabel === 'Inspect ' + detail.question);
    assert.ok(rendered.findAll(n => String(n.type) === 'Text' && n.children.join('') === status).length,
      'Expanded row shows the public state');
    if (!allowed) assert.equal(heading.props.accessibilityValue.text, status);
    const buys = rendered.findAll(n => /^Buy /.test(n.props.accessibilityLabel ?? '') && !n.props.disabled);
    assert.equal(buys.length, allowed ? 2 : 0, 'An executable book cannot bypass viewer eligibility');
    assert.equal(detail.active, allowed);
    assert.equal(detail.outcomes.find(o => o.target?.assetId === wanted.assetId)?.label,
      wanted.marketId === '21' ? 'Under 2.5' : 'Under 3.5');
  }
  const labels = () => tree.root.findAll(n => String(n.type) === 'Text').map(n => n.children.join(''));
  const retry = async () => {
    const buttons = tree.root.findAll(n => String(n.type) === 'Pressable' && n.props.accessibilityLabel === 'Try again');
    assert.equal(buttons.length, 1);
    await act(async () => { buttons[0].props.onPress(); });
  };
  const answer = async (index: number, value: Response | Error) => {
    assert.ok(requests[index], 'Expected a location read');
    await act(async () => {
      if (value instanceof Error) requests[index].reject(value);
      else requests[index].resolve(value);
    });
  };
  const refresh = async () => {
    assert.equal(timers.size, 1);
    await act(async () => { for (const callback of timers.values()) callback(); });
  };
  const blocked = async (wanted: Target) => {
    const count = requests.length, reads = feed.reads();
    await act(async () => { question(wanted).row.onPreview(wanted, .335); });
    assert.equal(requests.length, count, 'A blocked preview cannot start ticket verification');
    assert.equal(feed.reads(), reads, 'No new fixture verification');
    assert.equal(tickets, 0);
    assert.equal(tree.root.findAll(n => n.props.accessibilityLabel === 'Checking selection').length, 0);
  };
  const inspect = async (wanted: Target) => {
    await act(async () => { question(wanted).row.onInspect(); });
    assert.equal(question(wanted).row.selected, true);
    assert.equal(question(wanted.marketId === '21' ? other : under).row.selected, false);
  };
  return { feed, requests, question, check, labels, retry, answer, dispose, refresh, blocked, inspect,
    switchTo: async (wanted: Target) => { await act(async () => { tree.update(element(wanted)); }); } };
}
async function projections(sdk: ReturnType<typeof createPublicClient>, proof: () => Promise<{ venue: string; fresh: boolean }>) {
  const group = await search.searchFamily('10', { text: 'Liverpool match total under 2.5',
    scope: 'Sports', shortcut: null }, new AbortController().signal, new Date(now));
  const hit = group.lines.find(line => line.choices.some(c => c.target?.assetId === under.assetId));
  assert.ok(hit);
  const choice = hit.choices.find(c => c.target?.assetId === under.assetId)!;
  assert.ok(choice.target && browser.sameContract(choice.target, under));
  const [, save] = watch.saveOptions({ target: choice.target, title, category: 'Sports',
    question: hit.label, label: 'Under 2.5', probability: choice.probability }, now);
  assert.ok(save && save.kind === 'outcome');
  const data = await browser.readFixture({ target: save.target }, undefined, sdk, proof);
  assert.ok(data && data.selected);
  assert.equal(browser.matchLine(data, under), data.selected);
  assert.equal(data.selected.category, 'Full match');
  assert.equal(data.selected.market.sports.line, 2.5);
  assert.ok(browser.matchLine(data, other));
  const [saved] = await watch.watchRows([save], { family: async () => data.family,
    resolution: async () => null, windows: async () => [] }, new AbortController().signal, now);
  assert.equal(saved.stale, false);
  const line = data.selected as browser.FixtureLine & { publicStatus?: string };
  return { hit, saved, data, line };
}

test('A failed location lookup preserves the searched and saved Under quote in match detail', async t => {
  const { sdk } = catalog(t);
  const { access, requests } = accessBoundary();
  const read = access.readVenueAccess(null, null);
  assert.equal(requests.length, 1);
  requests[0].resolve(new Response(null, { status: 503 }));
  const proof = await read;
  assert.equal(proof.venue, 'unknown');
  const { hit, saved, data, line } = await projections(sdk, async () => proof);
  assert.equal(hit.status, 'Open');
  assert.equal(saved.status, 'Open');
  assert.equal(saved.chance, .335);
  assert.equal(data.access, 'unknown');
  assert.equal(line.detail.active, false);
  assert.equal(line.publicStatus, 'Open');
  assert.equal(line.detail.outcomes.find(o => o.target?.assetId === '212')?.label, 'Under 2.5');
});

test('Affirmative pauses and closures override clearance while missing venue evidence stays unknown', async t => {
  const feed = catalog(t);
  const missing = await missingEvidence(feed);
  const cases = [
    [{ acceptingOrders: false }, 'Suspended', 'Paused'],
    [{ closed: true }, 'Closed', 'Awaiting result'],
    [missing, 'Unknown', 'Unknown'],
    [{}, 'Open', 'Open'],
  ] as const;
  for (const [changes, expected, savedStatus] of cases) {
    feed.set(snapshot(changes));
    const { hit, saved, data, line } = await projections(feed.sdk, async () => ({ venue: 'open', fresh: true }));
    assert.equal(data.access, undefined);
    assert.equal(line.detail.active, expected === 'Open');
    assert.equal(browser.matchLine(data, other)?.detail.active, true);
    assert.equal(hit.status, expected);
    assert.equal(saved.status, savedStatus);
    assert.equal(line.publicStatus, expected);
    assert.equal(line.detail.closed, expected === 'Closed');
  }
});

test('A live fixture ignores repeated kickoff but closes at a separate elapsed line deadline', async t => {
  const feed = catalog(t);
  const startTime = '2027-01-10T11:00:00Z';
  for (const endDate of [startTime, '2027-01-10T11:45:00Z']) {
    const playing = endDate === startTime;
    const fixture = { ...snapshot({ gameStartTime: startTime, endDate }), live: true, startTime };
    feed.set(fixture);
    const { hit, saved, line } = await projections(feed.sdk, async () => ({ venue: 'open', fresh: true }));
    assert.equal(hit.status, playing ? 'Live' : 'Closed');
    assert.equal(saved.status, playing ? 'Open' : 'Awaiting result');
    assert.equal(line.publicStatus, hit.status);
    assert.equal(line.detail.active, playing);
    assert.equal(line.detail.deadline, playing ? null : Date.parse(endDate));
  }
});

test('A kickoff repeated as endDate cannot turn a pause or missing acceptance into a close', async t => {
  const feed = catalog(t);
  const startTime = '2027-01-10T11:00:00Z';
  for (const acceptingOrders of [false, undefined]) {
    const fixture = { ...snapshot({ gameStartTime: startTime, endDate: startTime, acceptingOrders }),
      live: true, startTime, endDate: startTime };
    feed.set(fixture);
    const { hit, saved, line } = await projections(feed.sdk, async () => ({ venue: 'open', fresh: true }));
    assert.equal(hit.status, acceptingOrders === false ? 'Suspended' : 'Unknown');
    assert.equal(saved.status, acceptingOrders === false ? 'Paused' : 'Unknown');
    assert.equal(line.publicStatus, hit.status);
    assert.equal(line.detail.deadline, null);
    assert.equal(line.detail.closed, false);
    assert.equal(line.detail.active, false);
  }
});

test('Unknown public evidence never renders as a suspension, even with viewer clearance', async t => {
  const ui = await mounted(t);
  const missing = await missingEvidence(ui.feed);
  ui.feed.set(snapshot(missing));
  await ui.refresh();
  await ui.answer(1, Response.json({ blocked: false }));
  ui.check(under, 'Unknown', 'eligible', false);
  await ui.blocked(under);
});

test('Pending denied and unavailable location checks leave open lines inspectable with preview locked', async t => {
  const ui = await mounted(t);
  assert.equal(ui.requests.length, 1);
  ui.check(under, 'Open', 'checking', false);
  await ui.blocked(under);
  await ui.answer(0, Response.json({ blocked: true }));
  ui.check(under, 'Open', 'restricted', false);
  assert.ok(ui.labels().includes('Some markets are view only in your location.'));
  await ui.blocked(under);
  await ui.refresh();
  ui.check(under, 'Open', 'checking', false);
  await ui.answer(1, Error('offline'));
  ui.check(under, 'Open', 'unknown', false);
  assert.ok(ui.labels().includes('Location eligibility unavailable for restricted markets.'));
  await ui.blocked(under);
  await ui.retry();
  ui.check(under, 'Open', 'checking', false);
  await ui.answer(2, Response.json({ blocked: false }));
  ui.check(under, 'Open', 'eligible', true);
  await ui.refresh();
  ui.check(under, 'Open', 'checking', false);
  await ui.blocked(under);
  await ui.answer(3, Response.json({ blocked: null }));
  ui.check(under, 'Open', 'unknown', false);
  await ui.blocked(under);
});

test('A targeted retry survives obsolete sibling reads and retires pending work on disposal', async t => {
  const ui = await mounted(t, other);
  assert.equal(ui.requests.length, 1);
  await ui.answer(0, new Response(null, { status: 503 }));
  ui.feed.set(snapshot({ closed: true }));
  await ui.retry();
  assert.equal(ui.requests.length, 2);
  ui.feed.set(snapshot({}, { acceptingOrders: false }));
  await ui.switchTo(under);
  assert.equal(ui.requests.length, 3);
  await ui.answer(2, Error('temporarily unavailable'));
  ui.check(under, 'Open', 'unknown', false);
  await ui.retry();
  assert.equal(ui.requests.length, 4);
  ui.check(under, 'Open', 'checking', false);
  await ui.answer(3, Response.json({ blocked: false }));
  ui.check(under, 'Open', 'eligible', true);
  assert.equal(ui.question(other).row.publicStatus, 'Suspended');
  assert.equal(ui.question(other).row.canPreview, false);
  await ui.answer(1, Response.json({ blocked: true }));
  ui.check(under, 'Open', 'eligible', true);
  assert.equal(ui.question(other).row.publicStatus, 'Suspended');
  await ui.switchTo(other);
  assert.equal(ui.requests.length, 5);
  await ui.switchTo(under);
  assert.equal(ui.requests.length, 6);
  await ui.answer(5, new Response(null, { status: 403 }));
  ui.check(under, 'Open', 'restricted', false);
  await ui.answer(4, Response.json({ blocked: false }));
  ui.check(under, 'Open', 'restricted', false);
  await ui.refresh();
  assert.equal(ui.requests.length, 7);
  await ui.dispose();
  await ui.answer(6, Response.json({ blocked: false }));
  assert.equal(ui.requests.length, 7);

  t.mock.restoreAll();
  const local = await mounted(t);
  await local.answer(0, Error('initial failure'));
  local.feed.set(snapshot({}, { closed: true }));
  await local.retry();
  assert.equal(local.requests.length, 2);
  local.feed.set(snapshot({ acceptingOrders: false }, {}));
  await local.inspect(other);
  assert.equal(local.requests.length, 3);
  await local.answer(2, Error('sibling unavailable'));
  local.check(other, 'Open', 'unknown', false);
  await local.retry();
  assert.equal(local.requests.length, 4);
  local.check(other, 'Open', 'checking', false);
  await local.answer(3, Response.json({ blocked: false }));
  local.check(other, 'Open', 'eligible', true);
  assert.equal(local.question(under).row.publicStatus, 'Suspended');
  assert.equal(local.question(under).row.canPreview, false);
  await local.answer(1, Response.json({ blocked: true }));
  local.check(other, 'Open', 'eligible', true);
  assert.equal(local.question(under).row.selected, false);
  local.feed.set(snapshot({ closed: true }, {}));
  await local.refresh();
  await local.answer(4, Error('refresh failed'));
  await local.retry();
  assert.equal(local.requests.length, 6);
  local.feed.set(snapshot({}, { acceptingOrders: false }));
  await local.inspect(under);
  assert.equal(local.requests.length, 7);
  await local.answer(6, Error('new target unavailable'));
  local.check(under, 'Open', 'unknown', false);
  await local.retry();
  await local.answer(7, Response.json({ blocked: true }));
  local.check(under, 'Open', 'restricted', false);
  await local.answer(5, Response.json({ blocked: false }));
  local.check(under, 'Open', 'restricted', false);
  assert.equal(local.question(other).row.selected, false);
  assert.equal(local.question(other).row.publicStatus, 'Suspended');
  await local.blocked(under);
  await local.dispose();
});
