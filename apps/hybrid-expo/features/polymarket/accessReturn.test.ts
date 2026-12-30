import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { URL } from 'node:url';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { createPublicClient } from '@polymarket/client';
import { fetchMarketInfo, fetchNegRisk } from '@polymarket/client/actions';
import { navigationFixture } from './navigationSession.fixture';
import * as access from './accessReturn';
import * as math from './components/orderComposerMath';
import * as quote from './orderbookQuote';
import * as model from './catalog/model';
import * as marketRules from './catalog/marketRules';
import * as rounds from './catalog/rounds';
import * as navigation from './polymarket.navigation';

const target: navigation.PolymarketInspectionTarget = {
  rootEventId: '11', eventId: '11', marketId: '17', conditionId: '0x' + '1'.repeat(64),
  assetId: '102', version: 'v2', side: 'no',
};
const guest = { user: null, signer: null, wallet: null };
const signedIn = { user: 'owner', signer: '0xAA', wallet: '0xBB' };
const input = { action: 'buy' as const, amount: '3', mode: 'limit' as const, limitPriceCents: 31 };
const draft = { ...input, target, account: guest, cutoff: 100 };

test('first deliberate connection binds user, EOA and deposit address; a changed selection or owner cannot inherit it', () => {
  assert.equal(access.resumeDraft(draft, signedIn, target, 0), null);
  const session = access.resumeDraft(draft, signedIn, target, 0, true);
  assert(session);
  assert.deepEqual(session, { ...draft, account: signedIn });
  assert.deepEqual(access.resumeDraft(session, { ...guest, user: undefined }, target, 1), session);
  for (const owner of [guest, { ...signedIn, user: 'other' }, { ...signedIn, signer: '0xCC' }, { ...signedIn, wallet: '0xDD' }]) {
    assert.equal(access.resumeDraft(session, owner, target, 1, true), null);
  }
  for (const patch of [{ eventId: '12' }, { rootEventId: '1' }, { marketId: '16' }, { assetId: '101' },
    { conditionId: '0x2' }, { side: 'yes' as const }, { version: 'v1' as const }, { roundSlug: 'later' }]) {
    assert.equal(access.resumeDraft(session, signedIn, { ...target, ...patch }, 1), null);
  }
  const round = { ...target, roundSlug: 'btc-updown-5m-1' };
  assert.equal(access.resumeDraft({ ...session, target: round }, signedIn, round, 100), null);
  assert.equal(access.resumeDraft({ ...session, target: round, cutoff: null }, signedIn, round, 1), null);
});

test('unknown, stale, restricted and close-only access fail closed without creating exit authority', () => {
  const check = { account: signedIn, restoring: false, ready: true, pending: false, amount: 3 };
  const evidence = { venue: 'open' as const, fresh: true, approved: true, availableCash: 3 };
  assert.equal(access.accessState(check), 'failed');
  assert.equal(access.accessState({ ...check, restoring: true }), 'restoring');
  assert.equal(access.accessState({ ...check, evidence: { ...evidence, fresh: false } }), 'stale');
  assert.equal(access.accessState({ ...check, evidence: { ...evidence, approved: false } }), 'approval');
  assert.equal(access.accessState({ ...check, evidence: { ...evidence, availableCash: null } }), 'failed');
  assert.equal(access.accessState({ ...check, evidence: { ...evidence, availableCash: 0 } }), 'fund');
  assert.equal(access.accessState({ ...check, evidence }), 'review');
  assert.equal(access.allowsAction('close-only', 'buy', true), false);
  for (const action of ['sell', 'cancel', 'claim'] as const) {
    assert.equal(access.allowsAction('close-only', action, true), true);
    assert.equal(access.allowsAction('close-only', action, false), false);
    assert.equal(access.allowsAction('restricted', action, true), false);
    assert.equal(access.allowsAction('unknown', action, true), false);
  }
});

test('SDK reads use the exact outcome and venue flags without inferring access from country', async () => {
  const sdk = createPublicClient({ fetch: async () => Response.json({
    id: '11', title: 'Election', slug: 'election', active: true, closed: false,
    markets: [{
      id: '17', slug: 'question', active: true, closed: false, acceptingOrders: true,
      description: 'These rules apply to this question only.',
      version: 'v2', conditionId: target.conditionId, outcomes: '["Yes","No"]',
      positionIds: '["101","102"]', clobTokenIds: '["801","802"]', endDate: '2100-01-02T00:00:00Z',
    }], endDate: '2100-01-01T00:00:00Z',
  }) });
  let blocked: unknown = true;
  let restricted = true;
  let approval = false;
  let feeReads = 0;
  const secure = {
    account: { wallet: '0xbb' }, fetchClosedOnlyMode: async () => restricted,
    fetchTradingApprovalsState: async () => assert.fail('The bulk grant list is not a buy permission check'),
  };
  const { readDraft, resolveDraftSelection, readVenueAccess } = navigationFixture().load('accessReads.ts', {
    './tradePermissions': { missingBuyPermissions: async () => approval ? [] : ['test'] },
    '@polymarket/client/actions': {
      fetchMarketInfo: async () => { feeReads++; return { negRisk: true, tokens: [{ assetId: '102' }], tickSize: .01,
        feeInfo: { rate: .05, exponent: 1 } }; },
      fetchBuilderFeeRates: async (_: unknown, params: { builderCode: string }) => {
        assert.equal(params.builderCode, 'test-builder');
        return { taker: .002 };
      },
    },
    '@/lib/api': { fetchWithTimeout: async () => Response.json({ blocked, country: 'US' }) },
    './accountOverview': { projectAccountOverview: () => ({ spendableCash: 2 }) },
    './catalog/client': { client: sdk }, './catalog/model': model, './catalog/rounds': rounds,
    './catalog/marketRules': { ...marketRules, readResolution: async () => null },
    './polymarket.signing': { POLYMARKET_BUILDER_CODE: 'test-builder' },
    './position/buyExposure': { readBuyExposure: async () => null },
    './polymarket.navigation': navigation,
    './polymarket.api': {
      fetchPortfolio: async () => ({}), fetchOpenOrders: async () => [], fetchClobBalance: async () => ({ balance: 3 }),
    },
  });
  assert.equal((await readVenueAccess(secure, '0xbb')).venue, 'restricted');
  blocked = undefined;
  assert.equal((await readVenueAccess(secure, '0xbb')).venue, 'unknown');
  blocked = false;
  assert.equal((await readVenueAccess(secure, '0xbb')).venue, 'close-only');
  assert.equal((await readVenueAccess(secure, '0xCC')).venue, 'unknown');
  restricted = false;
  assert.equal((await readVenueAccess(secure, '0xBB')).approved, null);
  assert.equal((await readVenueAccess(secure, '0xBB', 'v2')).approved, false);
  approval = true;
  const result = await readDraft(target, secure, '0xbb');
  assert.equal(result.permissionScope, 'v2', 'V2 needs neither a Gamma risk flag nor a CTF token lookup');
  assert.equal(result.access.availableCash, 2);
  assert.equal(result.target.assetId, '102');
  assert.equal(result.rules.terms, 'These rules apply to this question only.');
  assert.equal(result.rules.ids[1], '102');
  assert.equal(result.cutoff, Date.parse('2100-01-01T00:00:00Z'));
  assert.equal(feeReads, 1);
  assert.equal(result.fees.builder, .002);
  assert.equal(result.fees.rate, .05);
  const live = createPublicClient({ fetch: async () => Response.json({
    id: '11', title: 'Liverpool v Everton', slug: 'match', active: true, closed: false, live: true,
    startTime: '2001-01-01T00:00:00Z', endDate: '2001-01-01T00:00:00Z',
    markets: [{ id: '17', active: true, closed: false, acceptingOrders: true,
      version: 'v2', conditionId: target.conditionId, outcomes: '["Yes","No"]',
      positionIds: '["101","102"]', sportsMarketType: 'moneyline', endDate: '2001-01-01T00:00:00Z' }],
  }) });
  const fixture = await resolveDraftSelection(target, live);
  assert.equal(fixture.cutoff, null);
  assert.equal(fixture.accepting, true);
  assert.equal(await resolveDraftSelection({ ...target, side: 'yes' }), null);
  assert.equal(await resolveDraftSelection({ ...target, version: 'v1' }), null);
  assert.equal(await resolveDraftSelection({ ...target, assetId: '802' }), null);
  assert.equal(await resolveDraftSelection({ ...target, roundSlug: 'wrong' }), null);
});

test('V1 grants require matching Gamma, CLOB market and token risk before reading any permissions', async () => {
  const ctf = { ...target, version: 'v1', assetId: '802' };
  let gamma: boolean | undefined;
  let market: boolean | undefined;
  let token: boolean | undefined;
  const scopes: string[] = [];
  const sdk = createPublicClient({ fetch: async url => {
    const request = new URL(url instanceof Request ? url.url : String(url));
    if (request.pathname.includes('/clob-markets/')) {
      assert.ok(request.pathname.endsWith('/' + ctf.conditionId));
      return Response.json({ c: ctf.conditionId, t: [{ t: '801', o: 'Yes' }, { t: '802', o: 'No' }],
        nr: market, mts: .01, mos: 1 });
    }
    if (request.pathname.endsWith('/neg-risk')) {
      assert.equal(request.searchParams.get('token_id'), ctf.assetId);
      return Response.json({ neg_risk: token });
    }
    return Response.json({ id: ctf.eventId, title: 'Election', slug: 'election', active: true, closed: false,
      markets: [{ id: ctf.marketId, active: true, closed: false, acceptingOrders: true, version: 'v1',
        negRisk: gamma, conditionId: ctf.conditionId, outcomes: '["Yes","No"]',
        clobTokenIds: '["801","802"]', endDate: '2100-01-02T00:00:00Z' }] });
  } });
  const { readDraft } = navigationFixture().load('accessReads.ts', {
    '@polymarket/client/actions': { fetchMarketInfo, fetchNegRisk, fetchBuilderFeeRates: async () => null },
    './tradePermissions': { missingBuyPermissions: async (_: string, scope: string) => { scopes.push(scope); return ['grant']; } },
    '@/lib/api': { fetchWithTimeout: async () => Response.json({ blocked: false }) },
    './accountOverview': {}, './polymarket.api': {}, './polymarket.signing': {}, './position/buyExposure': {},
    './catalog/client': { client: sdk }, './catalog/model': model, './catalog/rounds': rounds,
    './catalog/marketRules': { ...marketRules, readResolution: async () => null },
    './polymarket.navigation': navigation,
  });
  const secure = { account: { wallet: '0xbb' }, fetchClosedOnlyMode: async () => false };
  const read = () => readDraft(ctf, secure, '0xbb');
  for (const flags of [[true, false, true], [false, true, false], [undefined, false, false],
    [true, true, false], [false, undefined, true]]) {
    [gamma, market, token] = flags;
    assert.equal(await read(), null);
  }
  gamma = market = false;
  token = undefined;
  await assert.rejects(read(), /incompatible API response/);
  assert.deepEqual(scopes, []);
  token = false;
  assert.equal((await read()).permissionScope, 'v1');
  gamma = market = token = true;
  assert.equal((await read()).permissionScope, 'v1-neg-risk');
  assert.deepEqual(scopes, ['v1', 'v1-neg-risk']);
});

type Account = { user: string | null; signer: string | null; wallet: string | null };

async function mount(t: TestContext, identity: Account = guest) {
  const f = navigationFixture();
  const calls = { provision: 0, setup: 0, orders: 0, reads: 0, funding: 0 };
  const state = {
    ...identity, funds: 2, fail: false, refused: false, approved: true, ready: !!identity.wallet,
    venue: 'open', loading: false, focus: 0, close: false, marketChanged: false, credited: true,
    book: true, operations: true,
  };
  const secure = { placeOrder: () => { calls.orders++; } };
  const request = { target, label: 'No', side: 'no', question: 'Will it launch?', price: .52 };
  const wallet = {
    enable: async () => { calls.setup++; if (state.refused) throw Error('Denied'); state.ready = true; state.wallet = '0xbb'; },
    connectSigner: async () => { calls.provision++; state.signer = '0xaa'; },
  };
  f.router.push = () => { calls.funding++; };
  const { AccessDraftSheet } = f.load('AccessDraftSheet.tsx', {
    './fundingReturn': { beginFunding: () => ({ cancel() {}, credited: () => state.credited }) },
    './TradingConfirmation': { operationsEnabled: () => state.operations, SetupConfirmation: 'Setup', BuyConfirmation: 'Buy' },
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({
      ...wallet, signer: state.signer && { descriptor: { address: state.signer } }, tradingAddress: state.wallet,
      isReady: state.ready, client: state.ready ? secure : null, canSignLocally: !!state.signer,
      isLoading: state.loading, signerStatus: state.signer ? 'ready' : 'needs_connection',
    }) },
    '@/hooks/usePrivyWallet': { usePrivyWallet: () => ({ isReady: true, userId: state.user }) },
    '@/hooks/useFocusedAppStateInterval': {
      useFocusedAppStateInterval(callback: (isCurrent: () => boolean) => void, _delay: number,
        options: { enabled: boolean; resetKey: object }) {
        const latest = React.useRef(callback);
        latest.current = callback;
        const focus = state.focus;
        React.useEffect(() => {
          if (!options.enabled) return;
          let active = true;
          latest.current(() => active);
          return () => { active = false; };
        }, [options.enabled, options.resetKey, focus]);
      },
    },
    '@/features/wallet/components/ConnectionSheet': { ConnectionSheet: 'Connection' },
    '@/features/wallet/components/useConnectionSheet': {
      useConnectionSheet: () => {
        const [visible, set] = React.useState(false);
        return { visible, chain: 'evm', open: () => set(true), close: () => set(false) };
      },
    },
    './components/OrderComposerSheet': { OrderComposerSheet: 'Composer' },
    './components/orderComposerMath': math, './accessReturn': access,
    './accessReads': { readDraft: async () => {
      calls.reads++;
      if (state.fail) throw Error('offline');
      return {
        target: state.marketChanged ? { ...target, assetId: '404' } : target,
        cutoff: null, access: { venue: state.venue, fresh: true, approved: state.approved, availableCash: state.funds },
      };
    } },
    './polymarket.errors': { normalizePolymarketError: (e: Error) => ({ message: e.message }) },
    './orderbookQuote': quote,
    './usePolymarketMarketStream': { usePolymarketMarketStream: () => ({
      books: state.book ? { '102': { assetId: '102', conditionId: target.conditionId, bids: [], asks: [{ price: .52, size: 30 }] } } : {},
      status: 'live', closed: [],
    }) },
  });
  const close = () => { state.close = true; };
  const screen = () => React.createElement(AccessDraftSheet, { request, close });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(screen()); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const composer = () => tree.root.findByProps({ pickLabel: 'No' }).props;
  const update = async () => { await act(async () => tree.update(screen())); };
  return {
    state, calls, update, composer,
    async focus(value: boolean) { f.screenFocused = value; state.focus++; await update(); },
    async advance() {
      const action = composer().access.onPress;
      assert.ok(action, composer().access.label);
      await act(async () => { await action(); });
    },
    async edit() { await act(() => {
      composer().onAmountChange('3');
      composer().access.edit({ mode: 'limit', limitPriceCents: 31 });
    }); },
    connection: () => tree.root.findByProps({ chain: 'evm' }).props,
  };
}

test('guest sign-in, refused setup and funding return preserve the exact draft and never submit', async t => {
  const h = await mount(t);
  await h.edit();
  await h.advance();
  assert.equal(h.connection().visible, true);
  await act(() => { h.connection().onConnected(); h.connection().onClose(); });
  Object.assign(h.state, { user: 'owner', signer: '0xaa' });
  await h.update();
  assert.equal(h.composer().access.label, 'Enable trading');
  h.state.refused = true;
  await h.advance();
  assert.equal(h.calls.setup, 1);
  assert.equal(h.composer().access.message, 'Denied');
  h.state.refused = false;
  await h.advance();
  assert.equal(h.composer().access.label, 'Add funds');
  await h.advance();
  assert.equal(h.calls.funding, 1);
  await h.focus(false);
  await h.focus(true);
  assert.equal(h.composer().access.label, 'Add funds');
  h.state.funds = 5;
  for (let i = 0; i < 3; i++) await h.focus(true);
  assert.equal(h.composer().amount, '3');
  assert.equal(h.composer().access.mode, 'limit');
  assert.equal(h.composer().access.limitPriceCents, 31);
  assert.equal(h.composer().access.label, 'Preview only');
  assert.equal(h.composer().access.onPress, undefined);
  assert.equal(h.calls.setup, 2);
  assert.equal(h.calls.orders, 0);
  assert.equal(h.state.close, false);
});

test('Back before verified credit discards the ticket even if the cash read has increased', async t => {
  const h = await mount(t, { user: 'owner', signer: '0xaa', wallet: '0xbb' });
  await h.edit();
  await h.advance();
  assert.equal(h.calls.funding, 1);
  await h.focus(false);
  h.state.credited = false;
  h.state.funds = 100;
  await h.focus(true);
  assert.equal(h.state.close, true);
  assert.equal(h.composer().visible, false);
  assert.equal(h.calls.orders, 0);
});

test('email and external wallet paths provision once on the same user and discard a switched account', async t => {
  const h = await mount(t, { ...guest, user: 'signed-in' });
  assert.equal(h.composer().access.label, 'Connect wallet');
  await h.advance();
  assert.equal(h.calls.provision, 1);
  assert.equal(h.calls.setup, 0);
  assert.equal(h.connection().visible, false);
  assert.equal(h.composer().access.label, 'Enable trading');
  h.state.user = 'another';
  await h.update();
  assert.equal(h.state.close, true);
  assert.equal(h.calls.orders, 0);
});

test('stale reads retry without approval, checkout, or switching to a replacement asset', async t => {
  const h = await mount(t, signedIn);
  h.state.fail = true;
  await h.focus(true);
  assert.equal(h.composer().access.label, 'Retry checks');
  h.state.fail = false;
  h.state.approved = false;
  await h.advance();
  assert.equal(h.composer().access.label, 'Review approvals');
  h.state.marketChanged = true;
  await h.focus(true);
  assert.equal(h.state.close, true);
  assert.equal(h.calls.setup, 0);
  assert.equal(h.calls.orders, 0);
});

test('a cancelled sign-in cannot bind a later unrelated wallet', async t => {
  const h = await mount(t);
  await h.advance();
  await act(() => h.connection().onClose());
  Object.assign(h.state, signedIn);
  await h.update();
  assert.equal(h.state.close, true);
  assert.equal(h.calls.setup, 0);
  assert.equal(h.calls.orders, 0);
});

test('a venue restriction invalidates previously rendered setup actions and close-only points to account', async t => {
  const h = await mount(t, signedIn);
  h.state.approved = false;
  await h.focus(true);
  const previous = h.composer().access.setup;
  assert.ok(previous);
  assert.equal(h.composer().access.onPress, undefined);
  h.state.venue = 'restricted';
  await h.focus(true);
  assert.equal(h.composer().access.label, 'View only');
  assert.equal(h.composer().access.onPress, undefined);
  assert.equal(h.composer().access.setup, undefined);
  h.state.venue = 'close-only';
  await h.focus(true);
  assert.equal(h.composer().access.label, 'View account');
  await h.advance();
  assert.equal(h.calls.funding, 1);
  assert.equal(h.calls.setup, 0);
  assert.equal(h.calls.orders, 0);
});

test('legacy hosts never submit from setup effects, including Up or Down', () => {
  for (const file of ['./PolymarketMarketDetailScreen.tsx', './PolymarketSportDetailScreen.tsx', '../../app/markets/polymarket/updown.tsx']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /submitAfterSetup|setupAfterConnect/i);
    for (const effect of source.matchAll(/useEffect\(\(\) => \{([\s\S]*?)\n  \}, \[/g)) {
      assert.doesNotMatch(effect[1], /poly\.enable\(|submitOrder\(|submitRoundOrder\(|placeBet\(/);
    }
  }
});

test('releasing the secure client during background suspends the same-wallet draft until fresh evidence', async t => {
  const h = await mount(t, signedIn);
  await h.edit();
  const stale = h.composer().access.onPress;
  const reads = h.calls.reads;
  Object.assign(h.state, { ready: false, wallet: null, loading: false });
  await h.update();
  assert.equal(h.state.close, false);
  assert.equal(h.composer().access.label, 'Restoring wallet');
  assert.equal(h.composer().access.onPress, undefined);
  await act(async () => { await stale(); });
  assert.equal(h.calls.funding, 0);
  assert.equal(h.calls.reads, reads);
  Object.assign(h.state, { ready: true, wallet: '0xbb', funds: 6 });
  await h.update();
  assert.ok(h.calls.reads > reads);
  assert.equal(h.composer().access.label, 'Preview only');
  assert.equal(h.composer().amount, '3');
  assert.equal(h.composer().access.limitPriceCents, 31);
  assert.equal(h.calls.orders, 0);
  assert.equal(h.state.close, false);
});

test('operations off still reaches preview review, a missing book stays gated, and retry keeps the same draft', async t => {
  const h = await mount(t, signedIn);
  h.state.operations = false;
  h.state.funds = 5;
  await h.edit();
  await h.focus(true);
  assert.equal(h.composer().access.label, 'Preview only');
  assert.equal(h.composer().amount, '3');
  assert.equal(h.composer().access.limitPriceCents, 31);
  h.state.book = false;
  await h.focus(true);
  assert.equal(h.composer().access.label, 'Refresh review');
  assert.equal(h.composer().selectedDepth.book, null);
  assert.equal(h.calls.orders, 0);
  h.state.book = true;
  h.state.fail = true;
  await h.advance();
  assert.equal(h.composer().access.label, 'Retry checks');
  assert.match(h.composer().access.message, /account or market/);
  h.state.fail = false;
  await h.advance();
  assert.equal(h.composer().access.label, 'Preview only');
  assert.equal(h.composer().amount, '3');
  assert.equal(h.composer().access.limitPriceCents, 31);
  assert.equal(h.calls.orders, 0);
  assert.equal(h.calls.setup, 0);
});

test('a different restored trading wallet, signer or owner cannot inherit a suspended draft', async t => {
  for (const change of [{ wallet: '0xcc' }, { signer: '0xdd' }, { user: 'somebody' }, { user: null }]) {
    const h = await mount(t, signedIn);
    await h.edit();
    Object.assign(h.state, { ready: false, wallet: null, loading: false });
    await h.update();
    assert.equal(h.state.close, false);
    Object.assign(h.state, { ready: true, wallet: '0xbb', ...change });
    await h.update();
    assert.equal(h.state.close, true);
    assert.equal(h.calls.orders, 0);
  }
});
