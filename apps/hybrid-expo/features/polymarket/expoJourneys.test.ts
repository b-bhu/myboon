import { URL } from 'node:url';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import * as depth from './catalog/selectedDepth';
import * as composerMath from './components/orderComposerMath';
import * as minimum from './minimumOrderSize';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { mount, search } from './discover.fixture';
import { fixture, totals, setup, now } from './catalog/searchJourney.fixture';
import * as searchApi from './catalog/search';
import * as navigation from './polymarket.navigation';
import { readFixture } from './catalog/matchBrowser';
import { inspectMarket } from './inspection';
import { SignatureType, WalletType } from '@polymarket/client';
import { navigationFixture } from './navigationSession.fixture';
import { mountedReceipt } from './orderReceipt.fixture';
import { protectedSdk } from './protectedSdk.fixture';
import * as guard from './operationGuard';
import * as recovery from './operationRecovery';
import * as accessReturn from './accessReturn';
import * as market from './marketBuy';
import * as limit from './limitBuy';
import * as math from './orderUnits';
import * as permissions from './tradePermissions';
import { orderReceipt, type OrderEvidence } from './orderReceipt';

// Every suite registered before PM38 must still execute.
const original = [
  'test:polymarket:account',
  'test:polymarket:catalog',
  'features/polymarket/updatesDigest.test.ts',
  'features/polymarket/watchlistState.test.ts',
  'features/polymarket/marketBuy.test.ts',
  'features/polymarket/watchAlerts.test.ts',
  'features/polymarket/limitBuy.test.ts',
  'features/polymarket/orderReceipt.test.ts',
  'features/polymarket/orderLifecycle.test.ts',
  'features/polymarket/activityTimeline.test.ts',
  'features/polymarket/claimRecovery.test.ts',
  'features/polymarket/sellPosition.test.ts',
  'features/polymarket/confirmRecovery.test.ts',
  'features/polymarket/moveReturn.test.ts',
  'features/polymarket/components/orderComposerMath.test.ts',
  'features/polymarket/accessReturn.test.ts',
  'features/polymarket/positionExposure.test.ts',
  'features/polymarket/polymarket.navigation.test.ts',
  'features/polymarket/navigationSession.test.ts',
  'features/polymarket/navigationRoutes.test.ts',
  'lib/abort-signal.test.ts',
  'features/polymarket/polymarket.sdk.test.mjs',
  'features/polymarket/withdraw-impact.test.ts',
  'features/polymarket/depositTracking.test.ts',
  'features/polymarket/minimumOrderSize.test.ts',
  'features/polymarket/polymarket.errors.test.ts',
  'features/polymarket/polymarket.orders.test.ts',
  'features/polymarket/pendingOpenOrders.test.ts',
  'features/polymarket/portfolio/profile-state.test.ts',
  'features/polymarket/portfolio/profile-portfolio-state.test.ts',
  'features/polymarket/portfolio/portfolio-totals.test.ts',
  'features/polymarket/singleFlight.test.ts',
  'features/polymarket/usePolymarketUserStream.test.ts',
  'features/polymarket/withdrawalTracking.test.ts',
  'features/portfolio/polymarket/polymarket.format.test.ts',
  'features/portfolio/polymarket/polymarket.totals.test.ts',
  'features/portfolio/polymarket/PolymarketPositionsTab.test.ts',
  'features/portfolio/polymarket/order-fill-progress.test.ts',
  'features/portfolio/polymarket/PolymarketOrdersTab.test.ts',
  'features/polymarket/market-strip.test.ts',
  'features/polymarket/cash-out-sheet.test.ts',
];
function registration() {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const commands = String(pkg.scripts['test:polymarket']).split(/\s*&&\s*/).map(s => s.trim().split(/\s+/));
  const active = commands.flatMap(args => args[0] === 'pnpm' ? args.slice(1) : args.includes('--test') ? args.slice(args.indexOf('--test') + 1) : []);
  for (const name of original) assert.ok(active.includes(name), `Lost existing suite ${name}`);
  assert.equal(active.filter(x => x === 'features/polymarket/expoJourneys.test.ts').length, 1, 'Integrated Expo journeys must run in the existing workspace test command');
}
test('Expo routes retain Liverpool Under across search, detail, Back and legacy fallback', async t => {
  registration();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { sdk, urls } = setup(t, [fixture, totals]);
  const ui = await mount(t, true, undefined, undefined, {
    fetch: async () => [{
      id: fixture.id, type: 'match', sport: 'epl', inspectFixture: true, category: 'Sports', slug: fixture.slug,
      title: fixture.title, status: 'upcoming', volume: 10, start: Date.now() + 10_000,
      verifiedAt: Date.now(), outcomes: [
        { label: 'Liverpool', asset: '201', price: null }, { label: 'Everton', asset: '202', price: .4 },
      ],
    }],
    searchApi: { ...searchApi, searchPage: (input, cursor, signal) => searchApi.searchPage(input, cursor, signal, now) },
  });
  await ui.press(/^Liverpool.*Unavailable/);
  const { params } = ui.routes[0] as { params: { previewEventId: string; fixtureSlug: string } };
  const family = await readFixture({ id: params.previewEventId, slug: params.fixtureSlug }, undefined, sdk);
  const closed = family?.lines.find(line => line.id === '24');
  assert.ok(closed?.detail.closed && !closed.detail.active);
  const reads = urls.map(url => url.pathname + url.search);
  assert.ok(reads.length && new Set(reads).size === reads.length);
  for (let visit = 0; visit < 3; visit++) {
    const start = urls.length;
    const again = await readFixture({ id: params.previewEventId, slug: params.fixtureSlug }, undefined, sdk);
    assert.deepEqual(again?.lines.map(line => line.id), family?.lines.map(line => line.id));
    assert.deepEqual(urls.slice(start).map(url => url.pathname + url.search), reads);
  }
  const total = family?.lines.find(line => line.id === '22');
  assert.ok(total);
  assert.deepEqual(total.detail.outcomes.map(o => o.target?.assetId), ['221', '222']);
  assert.deepEqual(total.detail.outcomes[1].target, target);
  await ui.setFocused(false);
  await ui.setFocused(true);
  await ui.press('Sports');
  await ui.press('All leagues Browse by league');
  await ui.press(/^Premier League\./);
  await ui.press(/^Liverpool versus Everton/);
  assert.deepEqual(ui.routes[1], ui.routes[0]);
  await ui.setFocused(false);
  await ui.setFocused(true);
  assert.match(ui.focused.at(-1) ?? '', /^Liverpool versus Everton/);
  await ui.press(search);
  await act(async () => ui.searchFields()[0].props.onChangeText('Liverpool under 2.5'));
  await act(async () => { t.mock.timers.tick(300); });
  await ui.press('View markets for Liverpool vs Everton');
  await ui.press('Inspect Match total 2.5, Under');
  const link = ui.routes.at(-1) as ReturnType<typeof navigation.getPolymarketInspectionHref>;
  const selected = navigation.parseInspectionTarget(link.params);
  assert.ok(selected);
  assert.deepEqual(selected, total.detail.outcomes[1].target);
  assert.deepEqual([selected.rootEventId, selected.eventId, selected.marketId, selected.assetId], ['10', '11', '22', '222']);
  assert.equal((await inspectMarket(selected, undefined, sdk))?.outcome, 'Under');
  await ui.setFocused(false);
  await ui.setFocused(true);
  assert.equal(ui.searchFields()[0].props.value, 'Liverpool under 2.5');
  const legacy = await mount(t, false);
  assert.equal(legacy.buttons('More').length, 0);
  await legacy.press(/^Liverpool versus Everton/);
  assert.deepEqual(legacy.routes, [navigation.getPolymarketMarketHref('epl-liverpool')]);
});

test('NBA route restores its own focus and never inherits the football route', async t => {
  const ui = await mount(t);
  await ui.press('Sports');
  await ui.press(/^Lakers versus Celtics/);
  assert.deepEqual(structuredClone(ui.routes), [{ pathname: '/markets/polymarket/sport/[sport]/[slug]', params: { sport: 'nba', slug: 'nba-lakers' } }]);
  await ui.setFocused(false);
  await ui.setFocused(true);
  assert.match(ui.focused.at(-1) ?? '', /^Lakers versus Celtics/);
  await ui.press(/^Liverpool versus Everton/);
  assert.deepEqual(ui.routes[1], navigation.getPolymarketMarketHref('epl-liverpool'));
});

const owner = { signer: '0x' + '1'.repeat(40), wallet: '0x' + '2'.repeat(40) };
const target = { eventId: '11', rootEventId: '10', marketId: '22', side: 'no' as const,
  conditionId: '0x' + '22'.padStart(64, 'a'), assetId: '222', version: 'v2' as const };

function ticket(price: number, size = 10) {
  const rules = { question: 'Match total 2.5', cutoff: null, sports: false, target: null };
  const context: market.BuyContext = {
    target, event: 'Liverpool vs Everton', question: rules.question, termsKey: JSON.stringify([rules, 'v2']),
    accountKey: 'signed-in', eligible: true, cash: 3, cutoff: null, checked: Date.now(),
    reference: null, exposure: null, fees: { rate: 0, exponent: 1, maker: 0, builder: 0, builderCode: 'fixture', tickSize: .01 },
  };
  const book = { ...target, asks: [{ price, size }], bids: [], spread: null,
    lastPrice: null, stale: false, tickSize: .01, minOrderSize: 5 };
  return { context, book, rules };
}

test('A fee-inclusive cap and available depth bound the five-share minimum', () => {
  const { context, book } = ticket(.60);
  const fees = { ...context.fees!, rate: .05 };
  assert.equal(market.marketBuy({ ...context, fees }, { ...target, book }, 3, context.checked).ok, false);
  assert.equal(market.marketBuy(context, { ...target, book: ticket(.28, 4).book }, 1.4, context.checked).ok, false);
  const accepted = market.marketBuy({ ...context, fees }, { ...target, book: ticket(.28).book }, 1.50, context.checked);
  assert.ok(accepted.ok);
  assert.equal(accepted.review.order.maxSpend, 1.50);
  assert.ok(accepted.review.estimatedFee > 0 && accepted.review.totalCost <= 1.50);
});

// At 5% the worst fee per dollar at a 1-cent tick is 4.95%. A 1.47 cap
// admits 1.40 of principal; one cent less no longer buys five shares.
// The estimate at 28 cents is 5 * .28 * .72 * .05 = .0504.
for (const [price, cents, cap, rate] of [
  [.28, 140, 140, 0], [.46, 230, 230, 0], [.56, 280, 280, 0], [.28, 140, 147, .05],
] as const) {
  test('Liverpool Under at ' + price + ' with cap ' + cap + ' reaches the SDK and a single rendered receipt', async t => {
    const api = protectedSdk(t);
    const { context, book, rules } = ticket(price);
    context.fees = { ...context.fees!, rate };
    const amount = cents / 100;
    const review = (spend: number) => market.marketBuy(context, { ...target, book }, spend, context.checked);
    assert.equal(review((cap - 1) / 100).ok, false);
    const next = review((cap + 1) / 100);
    assert.ok(next.ok && next.review.totalCost <= (cap + 1) / 100 && next.review.protectedShares > 5);
    // Drive the real sheet and take the quote handed to its confirmation slot.
    const f = navigationFixture();
    const { OrderComposerSheet } = f.load('components/OrderComposerSheet.tsx', {
      '../catalog/selectedDepth': depth, './OrderbookView': { ExecutionPreview: 'ExecutionPreview' },
      'react-native': { Modal: 'Modal', Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
        StyleSheet: { create: (styles: unknown) => styles } },
      '@/features/polymarket/components/orderComposerMath': composerMath,
      '@/features/polymarket/minimumOrderSize': minimum,
      '@/features/polymarket/formatPolymarketMoney': { truncateUsd: String },
      '@/features/polymarket/usePolymarketQuickAmounts': { usePolymarketQuickAmounts: () => ({ quickAmounts: [1, 3] }) },
    }) as typeof import('./components/OrderComposerSheet');
    function Sheet() {
      const [value, edit] = React.useState('0');
      return React.createElement(OrderComposerSheet, {
        buy: context, selectedDepth: { ...target, book, expectedPrice: price }, visible: true,
        side: 'no', pickLabel: 'Under 2.5', question: context.question, amount: value, onAmountChange: edit,
        currentPrice: price, executableAvgPrice: null, minimumOrderSize: 5, availableCash: 3, onClose() {}, onConfirm() {},
        access: { mode: 'market', label: 'Review', message: '', limitPriceCents: 0, edit() {},
          confirm: (quote: unknown) => React.createElement('Confirm', { quote }) },
      });
    }
    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(React.createElement(Sheet)); });
    t.after(async () => { await act(() => tree.unmount()); });
    const enter = (value: number) => act(async () => {
      tree.root.findByType('AmountInput' as never).props.onChangeText((value / 100).toFixed(2));
    });
    await enter(cap - 1);
    assert.equal(tree.root.findAllByType('Confirm' as never).length, 0);
    assert.match(JSON.stringify(tree.toJSON()), /Minimum 5/);
    await enter(cap);
    assert.match(JSON.stringify(tree.toJSON()), /Under 2.5/);
    const quote = tree.root.findByType('Confirm' as never).props.quote;
    assert.ok(quote.ok);
    assert.equal(quote.review.protectedShares, 5);
    assert.equal(quote.review.estimatedFee, rate ? .0504 : 0);
    assert.equal(quote.review.totalCost, rate ? 1.4504 : amount);
    assert.ok(quote.review.totalCost <= cap / 100);
    const { submitBuy } = navigationFixture().load('TradingConfirmation.tsx', {
      './operationGuard': guard, './operationRecovery': recovery, './marketBuy': market, './accessReturn': accessReturn,
      './limitBuy': limit, './orderUnits': math, './OperationConfirm': {}, './tradePermissions': permissions,
      './polymarket.api': { postReviewedOrder: api.postReviewedOrder, fetchOrderbook: async () => book },
      './accessReads': { readDraft: async () => ({ ...context, title: context.event, rules, permissionScope: 'v2',
        access: { venue: 'open', fresh: true, approved: true, availableCash: 3 } }) },
    });
    const disk = new Map<string, string>();
    const storage = { getItem: async (key: string) => disk.get(key) ?? null,
      setItem: async (key: string, data: string) => { disk.set(key, data); } };
    const intent = guard.orderIntent(owner, 'buy', target);
    const journal = guard.createOperationGuard(storage, () => true);
    const requests: unknown[] = [];
    let posts = 0;
    const client = {
      account: { ...owner, walletType: WalletType.DEPOSIT_WALLET },
      createMarketOrder: async (request: unknown) => {
        requests.push(request);
        return { maker: owner.wallet, side: 'BUY', tokenId: target.assetId, makerAmount: String(cents * 10000),
          takerAmount: '5000000', signer: owner.wallet, signatureType: SignatureType.POLY_1271,
          expiration: 0, orderType: 'FOK', builder: 'fixture', signature: 'fixture-only' };
      },
      postOrder: async () => {
        posts++;
        assert.equal((await journal.list(owner))[0].state, 'pending');
        return { ok: true, orderId: 'o1', tradeIds: ['fill-1'] };
      },
    };
    const confirm = () => journal.start(intent, null, () => true,
      ctx => submitBuy({ client, owner, context, quote, amount: (cap / 100).toFixed(2) }, ctx));
    await Promise.all([confirm(), confirm()]);
    assert.deepEqual(requests, [{ assetId: '222', side: 'BUY', builderCode: 'fixture',
      orderType: 'FOK', maxSpend: cap / 100, maxPrice: price, amount }]);
    assert.equal(posts, 1);
    const rollback = guard.createOperationGuard(storage, () => false);
    assert.deepEqual(await rollback.list({ ...owner, wallet: '0xbb' }), []);
    const [row] = await rollback.list(owner);
    assert.equal(row.state, 'accepted');
    assert.equal(row.orderId, 'o1');
    assert.equal(orderReceipt(row, owner).status, 'submitted');
    const side = { makerAddress: owner.wallet, assetId: '222', side: 'BUY', conditionId: target.conditionId };
    const when = new Date(row.createdAt).toISOString();
    const fill: OrderEvidence['trades'][number] = { ...side, id: 'fill-1', traderSide: 'TAKER', takerOrderId: 'o1', status: 'CONFIRMED',
      price: String(price), size: '5', matchedAt: when, makerOrders: [] };
    const evidence: OrderEvidence = { complete: true, trades: [fill, fill], order: {
      ...side, id: 'o1', status: 'MATCHED', orderType: 'FOK', outcome: 'Under', originalSize: '5',
      sizeMatched: '5', price: String(price), createdAt: when } };
    const receipt = orderReceipt(row, owner, evidence);
    assert.deepEqual([receipt.status, receipt.filled, receipt.gross, receipt.fees], ['filled', 5, amount, undefined]);
    const ui = mountedReceipt(t, owner, row, evidence);
    await ui.mount();
    await ui.press('Open receipt o1');
    assert.match(ui.text(), /Order filled/);
    assert.match(ui.text(), /Under/);
    assert.ok(ui.text().includes(amount + ' pUSD'));
    await ui.press(false);
    assert.match(ui.text(), /fill-1/);
    // The venue evidence contains no attributed settled fee. Never project the estimate into a receipt.
    assert.match(ui.text(), /Unavailable/);
    assert.doesNotMatch(ui.text(), /0\.0504/);
    assert.equal(posts, 1);
  });
}

test('A lost acknowledgement survives rollback and only reconciles the original wallet and fill', async () => {
  const disk = new Map<string, string>();
  const storage = { getItem: async (key: string) => disk.get(key) ?? null,
    setItem: async (key: string, data: string) => { disk.set(key, data); } };
  const intent = guard.orderIntent(owner, 'buy', target);
  const yes = () => true;
  let sends = 0;
  const lost = async (ctx: guard.DispatchContext) => {
    await ctx.beforeDispatch();
    sends++;
    await ctx.recordIds({ orderId: 'o1' });
    throw Error('interrupted after dispatch');
  };
  const original = await guard.createOperationGuard(storage, yes).start(intent, null, yes, lost);
  assert.ok(original && original.state === 'pending');
  const disabled = guard.createOperationGuard(storage, () => false);
  assert.deepEqual(await disabled.list({ ...owner, signer: '0xcc' }), []);
  await assert.rejects(disabled.start(intent, original.id, yes, lost));
  let received = false;
  const client = {
    account: owner, fetchOrder: async () => null,
    async *listAccountTrades() {
      const trade = { conditionId: target.conditionId, makerAddress: owner.wallet, side: 'BUY',
        status: 'CONFIRMED', traderSide: 'TAKER', takerOrderId: 'o1' };
      yield { items: [{ ...trade, assetId: '221' }] };
      yield { items: received ? [{ ...trade, assetId: '222' }] : [] };
    },
  } as unknown as import('@polymarket/client').SecureClient;
  const check = () => disabled.check(intent, original.id, yes, row => recovery.recoverOrder(client, owner, row, yes));
  assert.equal((await check())?.state, 'pending');
  received = true;
  assert.equal((await check())?.state, 'accepted');
  assert.equal((await disabled.list(owner)).length, 1);
  assert.equal(sends, 1);
});
