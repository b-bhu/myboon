import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from '../navigationSession.fixture';
import * as depth from './selectedDepth';
import * as math from '../components/orderComposerMath';
import * as rules from './marketRules';
import { contractRules, lifecycle, publicSource, readResolution, refreshRules, resolutionAllowsEntry, settlement } from './marketRules';
import { questionDetail } from './details';

const now = Date.parse('2027-01-31T12:00:00Z');
const start = '2027-01-31T11:30:00Z';
const end = '2027-01-31T13:00:00Z';
const condition = '0x' + 'a'.repeat(64);
const other = '0x' + 'b'.repeat(64);
const active = { active: true, closed: false };
const first = {
  ...active, id: '101', question: 'Will the launch reach orbit?', conditionId: condition,
  positionIds: ['301', '302'], clobTokenIds: ['201', '202'], outcomes: ['No', 'Yes'], outcomePrices: ['1', '0'],
  version: 'v2', acceptingOrders: true, endDate: end, description: 'An orbital insertion must be confirmed.',
  resolutionSource: 'https://www.nasa.gov/missions/',
};
const sibling = {
  ...first, id: '102', conditionId: other, positionIds: ['303', '304'], question: 'Will the booster return?',
  description: 'Return requires landing.', resolutionSource: 'Launch operator',
};
const event = {
  ...active, id: '10', title: 'Launch', slug: 'launch', startTime: start, startDate: '2026-10-12T00:00:00Z',
  description: 'Whole event terms', resolutionSource: 'Whole event source', markets: [first, sibling],
};
const signal = new AbortController().signal;
const row = {
  condition_id: condition, status: 'resolved', extended_review: false, was_disputed: false, new_version_q: false,
  last_update_timestamp: '2027-01-31T17:10:00Z', transaction_hash: null, log_index: null,
};
function sdk(market: object = event, data: object[] = []) {
  return createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/events/10') return Response.json(market);
    assert.equal(url.pathname, '/v2/resolutions');
    assert.equal(url.searchParams.get('condition'), condition);
    return Response.json({ data });
  } });
}
async function read(raw: object = event) {
  const value = await sdk(raw).fetchEvent({ id: '10' });
  return contractRules(value.markets[0], value);
}

test('selected line owns its terms, origin and UTC clocks, with no sibling or creation-date fallback', async () => {
  const parent = await sdk().fetchEvent({ id: '10' });
  const [a, b] = parent.markets.map(m => questionDetail(m, parent, parent)!.rules);
  assert.equal(a.terms, first.description);
  assert.equal(a.source?.href, first.resolutionSource);
  assert.equal(a.parentTerms, false);
  assert.equal(a.start, Date.parse(start));
  assert.equal(a.cutoff, Date.parse(end));
  const locked = await refreshRules({ ...a, cutoff: now - 10, closed: true }, signal, sdk());
  assert.equal(locked.cutoff, now - 10);
  assert.equal(resolutionAllowsEntry(locked, null, now), false);
  assert.equal(b.terms, sibling.description);
  assert.deepEqual(b.source, { text: 'Launch operator' });
  const bare = { ...first, description: null, resolutionSource: null, endDate: '2027-01-31' };
  const missing = await read({ ...event, startTime: null, markets: [bare, sibling] });
  assert.equal(missing.start, null);
  assert.equal(missing.cutoff, null);
  assert.equal(missing.terms, undefined);
  assert.equal(missing.source, null);
  const inherited = await read({ ...event, markets: [bare] });
  assert.equal(inherited.parentTerms, true);
  assert.equal(inherited.parentSource, true);
  assert.equal(inherited.terms, event.description);
  assert.equal(inherited.source?.text, event.resolutionSource);
  for (const changed of [{ conditionId: other }, { version: 'v1' }, { positionIds: ['302', '301'] },
    { outcomes: ['Yes', 'No'] }, { id: '102' }]) {
    await assert.rejects(refreshRules(a, signal, sdk({ ...event, markets: [{ ...first, ...changed }] })), /changed/);
  }
});

test('links require explicit public HTTPS addresses and a source name stays plain text', () => {
  assert.deepEqual(publicSource('Premier League'), { text: 'Premier League' });
  assert.equal(publicSource(' https://www.premierleague.com/stats?team=42 ')?.href,
    'https://www.premierleague.com/stats?team=42');
  for (const raw of [
    undefined, '', 'javascript:alert(1)', 'http://example.com', 'file:///rules', 'data:text/html,x', '//nasa.gov',
    'https://example.com@evil.org', 'https://127.0.0.1/a', 'https://[::1]', 'https://localhost/', 'https://host.local/',
    'https://nasa.gov:4000/', 'https://02.2.2.2', 'https://nasa.gov\\@foo.com', 'https://bad..org',
    'https://nasa.gov/%xx', 'https://foo.com/a b', 'https://nasa.gov/\u202efoo',
  ]) assert.equal(publicSource(raw), null, raw);
});

test('only verified per-condition resolution tuples pay out, in SDK order, including splits', async () => {
  const line = await read();
  const missing = await readResolution(line, signal, sdk());
  assert.equal(missing, null);
  assert.equal(settlement(line, missing).payouts, null);
  assert.equal(resolutionAllowsEntry(line, null, now), true);
  assert.equal(resolutionAllowsEntry({ ...line, condition: 'invalid' }, null, now), false);
  assert.equal(resolutionAllowsEntry({ ...line, ids: [line.ids[0], null] }, null, now), false);
  assert.equal(lifecycle(line, null, Date.parse(end)), 'Closed, awaiting resolution');
  assert.equal(lifecycle({ ...line, active: false }, null, now), 'Suspended');
  const expected = '2027-02-01T03:00:00Z';
  for (const status of ['proposed', 'reproposed', 'disputed', 'challenged', 'arbitration']) {
    const data = await readResolution(line, signal, sdk(event, [{
      ...row, status, expected_settlement_time: expected, proposed_price: '1', payouts: [1000000, 0],
    }]));
    assert.equal(lifecycle(line, data, now), status.endsWith('proposed') ? 'Proposed' : 'Disputed');
    assert.equal(resolutionAllowsEntry(line, data, now), false);
    assert.deepEqual(settlement(line, data), { expected: Date.parse(expected), payouts: null, winner: undefined, resolvedAt: null });
  }
  const resolvedAt = '2027-02-01T07:00:00Z';
  const split = await readResolution(line, signal, sdk(event, [{
    ...row, payouts: [500000, 500000], resolved_at: resolvedAt, expected_settlement_time: expected, was_disputed: true,
  }]));
  assert.equal(lifecycle(line, split, now), 'Resolved');
  assert.equal(resolutionAllowsEntry(line, split, now), false);
  assert.deepEqual(settlement(line, split), {
    expected: null, winner: undefined, resolvedAt: Date.parse(resolvedAt),
    payouts: [{ label: 'No', value: .5 }, { label: 'Yes', value: .5 }],
  });
  const no = await readResolution(line, signal, sdk(event, [{ ...row, payouts: [1000000, 0] }]));
  assert.equal(settlement(line, no).winner, 'No');
  assert.equal(settlement({ ...line, condition: other }, no).winner, undefined);
  assert.equal(lifecycle({ ...line, condition: other }, no, now), 'Suspended');
  assert.equal(settlement(line, no).resolvedAt, null);
  for (const payouts of [undefined, [1000000, 1000000], [1, 0]]) {
    const invalid = await readResolution(line, signal, sdk(event, [{ ...row, payouts }]));
    assert.equal(settlement(line, invalid).payouts, null);
  }
  for (const rows of [[{ ...row, condition_id: other }], [row, row]]) {
    await assert.rejects(readResolution(line, signal, sdk(event, rows)), /identify/);
  }
});

test('finished gameplay stays pending and identical reference prices never invent a winner or a tie rule', async () => {
  const sport = await read({ ...event, gameStatus: 'FT', score: '3-1', markets: [{
    ...first, description: 'Regulation only. Extra time is excluded.', sportsMarketType: 'moneyline', gameStartTime: start,
    endDate: start,
  }] });
  assert.equal(sport.gameFinished, true);
  assert.equal(sport.cutoff, null);
  assert.equal(sport.terms, 'Regulation only. Extra time is excluded.');
  assert.equal(lifecycle(sport, null, now), 'Closed, awaiting resolution');
  assert.equal(resolutionAllowsEntry(sport, null, now), false);
  assert.equal(settlement(sport, null).payouts, null);
  const fast = await read({ ...event, description: null, slug: 'btc-updown-5m-123', endDate: end,
    eventMetadata: { priceToBeat: 80400, finalPrice: 80400 },
    markets: [{ ...first, outcomes: ['Down', 'Up'], description: null, resolutionStatus: 'resolved' }] });
  assert.equal(fast.terms, undefined);
  assert.equal(fast.target, 80400);
  assert.equal(fast.windowEnd, Date.parse(end));
  assert.equal(lifecycle(fast, null, now), 'Resolved');
  assert.equal(settlement(fast, null).winner, undefined);
  assert.equal(settlement(fast, null).resolvedAt, null);
});

const hosts = {
  Text: 'Text', Pressable: 'Pressable', ScrollView: 'ScrollView', Modal: 'Modal', View: 'View',
  ActivityIndicator: 'ActivityIndicator', StyleSheet: { create: (s: object) => s },
  findNodeHandle: () => null,
};

test('a late sibling response never replaces the inspected terms, foreground and retry recheck only this identity', async t => {
  const f = navigationFixture();
  const a = await read();
  const b = await read({ ...event, markets: [sibling, first] });
  const opened: string[] = [];
  let foreground!: () => void;
  let delayed!: () => void;
  const pause = new Promise<void>(resolve => { delayed = resolve; });
  let mode = 'delayed';
  const { TicketRules } = f.load('MarketRules.tsx', {
    'react-native': { ...hosts, Linking: { openURL: (url: string) => opened.push(url) } },
    './catalog/marketRules': { ...rules, refreshRules: async (value: rules.ContractRules) => value,
      readResolution: async (value: rules.ContractRules) => {
        if (mode === 'delayed') {
          await pause;
          return readResolution(value, signal, sdk(event, [{ ...row, payouts: [1000000, 0] }]));
        }
        if (mode === 'failure') throw Error('offline');
        return null;
      } },
    '@/hooks/useFocusedAppStateInterval': {
      useFocusedAppStateInterval(cb: (valid: () => boolean) => Promise<void>, _: number, options: { resetKey: string }) {
        const latest = React.useRef(cb);
        latest.current = cb;
        React.useEffect(() => {
          let active = true;
          foreground = () => { void latest.current(() => active); };
          foreground();
          return () => { active = false; };
        }, [options.resetKey]);
      },
    },
  });
  let tree!: ReactTestRenderer;
  const show = (value: rules.ContractRules) => act(async () => {
    const node = React.createElement(TicketRules, { rules: value });
    if (tree) tree.update(node); else tree = create(node);
  });
  t.after(async () => { await act(async () => tree.unmount()); });
  const text = () => JSON.stringify(tree.toJSON());
  await show(a);
  assert.match(text(), /Checking resolution/);
  mode = 'failure';
  await show(b);
  assert.match(text(), /Return requires landing/);
  assert.match(text(), /Couldn’t refresh/);
  assert.doesNotMatch(text(), /orbital insertion|www.nasa.gov/);
  await act(async () => delayed());
  assert.doesNotMatch(text(), /No won/);
  mode = 'ok';
  await act(async () => tree.root.findByProps({ accessibilityLabel: 'Retry evidence' }).props.onPress());
  assert.doesNotMatch(text(), /Couldn’t refresh/);
  assert.equal(tree.root.findAllByProps({ accessibilityRole: 'link' }).length, 0);
  await show(a);
  await act(async () => foreground());
  await act(async () => tree.root.findByProps({ accessibilityRole: 'link' }).props.onPress());
  assert.deepEqual(opened, [first.resolutionSource]);
});

test('collapsing a disclosure cannot restore entry from an older open catalog row', async t => {
  const line = await read();
  const { useRuleEvidence } = navigationFixture().load('MarketRules.tsx', {
    'react-native': hosts,
    './catalog/marketRules': { ...rules, readResolution: async () => null,
      refreshRules: async () => ({ ...line, closed: true }) },
    '@/hooks/useFocusedAppStateInterval': {
      useFocusedAppStateInterval(cb: (valid: () => boolean) => Promise<void>, _: number, options: { resetKey: string }) {
        const latest = React.useRef(cb);
        latest.current = cb;
        React.useEffect(() => { void latest.current(() => true); }, [options.resetKey]);
      },
    },
  });
  function Row({ expanded }: { expanded: boolean }) {
    const evidence = useRuleEvidence(line, expanded);
    return React.createElement('Text', null, evidence.status);
  }
  let tree!: ReactTestRenderer;
  const render = (expanded: boolean) => act(async () => {
    const element = React.createElement(Row, { expanded });
    if (tree) tree.update(element); else tree = create(element);
  });
  await render(false);
  t.after(async () => { await act(async () => tree.unmount()); });
  assert.match(JSON.stringify(tree.toJSON()), /Open/);
  await render(true);
  await render(false);
  assert.match(JSON.stringify(tree.toJSON()), /Closed, awaiting resolution/);
});

test('the existing ticket reads rules in place and Back preserves amount, side and limit without confirmation', async t => {
  const f = navigationFixture();
  const { OrderComposerSheet } = f.load('components/OrderComposerSheet.tsx', {
    'react-native': hosts,
    '../catalog/selectedDepth': depth, './OrderbookView': { ExecutionPreview: 'ExecutionPreview' },
    '@/features/polymarket/components/orderComposerMath': math,
    '@/features/polymarket/minimumOrderSize': { getMinimumOrderGuardrail: () => null },
    '@/features/polymarket/formatPolymarketMoney': { truncateUsd: String },
    '@/features/polymarket/usePolymarketQuickAmounts': { usePolymarketQuickAmounts: () => ({}) },
  });
  const forbidden = () => assert.fail('disclosure triggered a financial action');
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(React.createElement(OrderComposerSheet, {
      visible: true, side: 'no', pickLabel: 'Down', question: 'Bitcoin Up or Down',
      currentPrice: .42, amount: '7', executableAvgPrice: .42, availableCash: null,
      rules: React.createElement('Text', null, 'Verified rules for this window'),
      onClose: forbidden, onConfirm: forbidden, onAmountChange: forbidden,
    }));
  });
  t.after(async () => { await act(async () => tree.unmount()); });
  const inspect = (label: string) => tree.root.findByProps({ accessibilityLabel: label });
  await act(async () => tree.root.findAllByProps({ accessibilityRole: 'tab' })[1].props.onPress());
  await act(async () => inspect('Raise limit price by one cent').props.onPress());
  assert.ok(inspect('Limit price 43 cents'));
  await act(async () => inspect('Market rules').props.onPress());
  assert.match(JSON.stringify(tree.toJSON()), /Verified rules for this window/);
  assert.equal(tree.root.findAllByType('Modal' as never).length, 1);
  await act(async () => tree.root.findByType('Modal' as never).props.onRequestClose());
  assert.ok(inspect('Limit price 43 cents'));
  assert.match(JSON.stringify(tree.toJSON()), /Down/);
  assert.match(JSON.stringify(tree.toJSON()), /7/);
});
