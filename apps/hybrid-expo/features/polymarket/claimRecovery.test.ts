import assert from 'node:assert/strict';
import test from 'node:test';
import * as sdk from '@polymarket/client';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as account from './accountOverview';
import * as timeline from './activityTimeline';
import * as rules from './catalog/marketRules';
import * as claim from './claimRecovery';
import * as recovery from './operationRecovery';
import * as guard from './operationGuard';
import { navigationFixture } from './navigationSession.fixture';
import { legacyConflict } from './legacyDispatch';
import * as errors from './redeemErrors';
import * as permissions from './tradePermissions';
import { polymarketView } from '../wallet/app-view/polymarket-view.fixture';
import type { OpenOrder, PortfolioData, PortfolioPosition } from './polymarket.api';

const owner = { wallet: '0x' + 'a'.repeat(40), signer: '0x' + 'b'.repeat(40) };
const conditionId = '0x' + 'c'.repeat(64);
const hash = '0x' + 'd'.repeat(64);
const other = '0x' + 'e'.repeat(64);
const settled = '2026-01-29T09:30:00Z';
const target = { eventId: '21', rootEventId: '21', marketId: '18', conditionId, assetId: '302',
  side: 'no' as const, version: 'v2' as const };
const pick = { conditionId, asset: '302', proxyWallet: owner.wallet };
const intent = claim.claimIntent(owner, target);
const yes = () => true;
const raw = { id: target.eventId, slug: 'launch', title: 'Launch', active: false, closed: true, markets: [{
  id: target.marketId, outcomes: ['Higher', 'Lower'], positionIds: ['301', '302'], clobTokenIds: ['101', '102'],
  conditionId, question: 'Launch price', version: 'v2', active: false, closed: true, acceptingOrders: false,
}] };
const resolutionRow = { condition_id: conditionId, status: 'resolved', extended_review: false, was_disputed: false,
  new_version_q: false, last_update_timestamp: settled, transaction_hash: null, log_index: null, resolved_at: settled };
const holding = (index: 0 | 1, changes = {}) => ({
  wallet: owner.wallet, assetId: String(301 + index), eventId: target.eventId, outcome: index ? 'Lower' : 'Higher',
  outcomeIndex: index, conditionId, currentSize: index ? '5.000002' : '2', entryCostUsdc: index ? '2.4' : '0.7',
  status: 'REDEEMABLE', redeemable: true, negativeRisk: false, ...changes,
} as unknown as sdk.Position);
const evidence = (index: number, amount: string): timeline.RedeemEvidence => ({
  wallet: owner.wallet, conditionId, transactionHash: hash, timestamp: Date.now(), outcomeIndex: index, amount,
} as timeline.RedeemEvidence);
async function fixture(payouts = [250000, 750000], status = 'resolved') {
  const sdkClient = sdk.createPublicClient({ fetch: async req => {
    const path = new URL(req instanceof Request ? req.url : req).pathname;
    if (path === '/events/21') return Response.json(raw);
    assert.equal(path, '/v2/resolutions');
    return Response.json({ data: [{ ...resolutionRow, status, payouts }] });
  } });
  const event = await sdkClient.fetchEvent({ id: '21' });
  const line = event.markets[0];
  const market = rules.contractRules(line, event);
  const resolution = await rules.readResolution(market, new AbortController().signal, sdkClient);
  const input: Parameters<typeof claim.reviewClaim>[0] = {
    checked: Date.now(), rules: market, target, owner, walletType: sdk.WalletType.DEPOSIT_WALLET, negRisk: false,
    rows: [holding(1), holding(0)], orders: [], balances: [2_000_000n, 5_000_002n], resolution,
  };
  const review = claim.reviewClaim(input);
  const saved = new Map<string, string>();
  const storage = {
    async getItem(k: string) { return saved.get(k) ?? null; },
    async setItem(k: string, v: string) { saved.set(k, v); },
  };
  const journal = guard.createOperationGuard(storage, yes);
  const state = { account: { ...owner, walletType: input.walletType }, submissions: 0, credited: false,
    evidence: [evidence(0, '0.50'), evidence(1, '3.750001')], paid: 4_250_001n };
  const session = { owner, client: { account: state.account } as unknown as sdk.SecureClient };
  const api: claim.ClaimControl = {
    review: async () => claim.reviewClaim(input),
    submit: async () => {
      state.submissions++;
      const [row] = await journal.list(owner);
      assert.equal(row.state, 'pending');
      assert.equal(row.claim?.legs.length, 2);
      return { transactionId: 'id', transactionHash: null, wait: async () => {
        assert.equal((await journal.list(owner))[0].transactionId, 'id');
        return { transactionId: 'id', transactionHash: hash };
      } } as unknown as sdk.TransactionHandle;
    },
    transaction: async id => ({ transactionId: id, transactionHash: hash, state: 'STATE_CONFIRMED' }),
    receipt: async () => ({ success: true, paid: state.paid, block: '0x21' }),
    redemptions: async () => state.evidence,
    reflected: async () => state.credited,
  };
  const work = (ctx: guard.DispatchContext) => claim.dispatchClaim(session, api, review, ctx);
  const start = (id: string | null = null) => journal.start(intent, id, yes, work);
  const check = async () => {
    const resumed = guard.createOperationGuard(storage, () => false);
    return resumed.check(intent, (await journal.list(owner))[0].id, yes,
      (row, current, save) => claim.recoverClaim(session, api, row, current, save));
  };
  return { input, event, line, session, storage, journal, state, api, review, work, start, check };
}

test('only the SDK payout vector settles shares, including confirmed zero and asymmetric splits', async () => {
  const { input, review } = await fixture();
  assert.equal(review.status, 'Split payout ready to collect');
  assert.equal(review.award?.settledAt, Date.parse(settled));
  assert.deepEqual(review.award?.legs.map(l => [l.label, l.gross]), [['Higher', '0.5'], ['Lower', '3.750001']]);
  assert.deepEqual(claim.claimTotals(review.award!), { gross: '4.250001', net: '1.150001' });
  assert.equal((await fixture([1000000, 0])).review.eligible, false);
  assert.match((await fixture([1000000, 0])).review.status, /without a payout/);
  assert.equal((await fixture([0, 1000000])).review.status, 'Ready to collect');
  assert.equal((await fixture([1000000, 1])).review.eligible, false);
  assert.equal((await fixture([0, 1000000], 'disputed')).review.status, 'Disputed');
  assert.equal((await fixture([0, 1000000], 'proposed')).review.status, 'Proposed');
  assert.equal(claim.reviewClaim({ ...input, resolution: null }).status, 'Closed, awaiting resolution');
  assert.equal(claim.reviewClaim({ ...input, walletType: sdk.WalletType.EOA }).eligible, false);
  assert.match(claim.reviewClaim({ ...input, rows: [], balances: [0n, 0n] }).status, /No remaining/);
  const missing = claim.reviewClaim({ ...input, rows: [holding(0, { entryCostUsdc: undefined }), holding(1)] });
  assert.equal(claim.claimTotals(missing.award!).net, null);
});

test('every leg needs exact owner, asset, index, on-chain balance, redemption eligibility and an unreserved snapshot', async () => {
  const { input } = await fixture();
  for (const patch of [{ wallet: owner.signer }, { assetId: '303' }, { conditionId: other }, { outcomeIndex: undefined },
    { outcomeIndex: 1 }, { currentSize: '2.000001' }, { outcome: 'Lower' }]) {
    assert.throws(() => claim.reviewClaim({ ...input, rows: [holding(0, patch), holding(1)] }));
  }
  assert.throws(() => claim.reviewClaim({ ...input, rows: [holding(1)] }));
  assert.throws(() => claim.reviewClaim({ ...input, balances: [0n, 5_000_002n] }));
  assert.equal(claim.reviewClaim({ ...input, rows: [holding(1), holding(0, { redeemable: false })] }).eligible, false);
  const sell = { id: 'l', side: 'SELL', original_size: '1', size_matched: '0', asset_id: '301' } as OpenOrder;
  assert.equal(claim.reviewClaim({ ...input, orders: [sell] }).eligible, false);
  assert.equal(claim.reviewClaim({ ...input, orders: Object.assign([], { incomplete: true }) }).eligible, false);
  const fresh = { ok: true };
  const r = claim.reviewClaim({ ...input, orders: Object.assign([], { current: () => fresh.ok }) });
  fresh.ok = false;
  assert.equal(r.current(), false);
});

test('simultaneous Wallet and detail claims use one condition lock across both outcomes and restart', async () => {
  const f = await fixture();
  const opposite = claim.claimIntent(owner, { ...target, side: 'yes', assetId: '301' });
  const detail = guard.createOperationGuard(f.storage, yes);
  const [row] = await Promise.all([f.start(), detail.start(opposite, null, yes, f.work)]);
  assert(row);
  assert.equal(row.state, 'pending');
  assert.equal(row.transactionHash, hash);
  assert.equal(errors.claimStatus(row), 'Confirmed, checking balance');
  assert.equal((await f.check())?.state, 'pending');
  await assert.rejects(detail.start(opposite, row.id, yes, f.work));
  f.state.credited = true;
  const credited = await f.check();
  assert(credited);
  assert.equal(errors.claimStatus(credited), 'Balance credited');
  assert.equal(credited.claim?.settledAt, Date.parse(settled));
  assert.equal((await f.check())?.claim?.creditedAt, credited.claim?.creditedAt);
  assert.equal(legacyConflict([credited], { claim: conditionId }), true);
  const stale = { positions: [pick], redeemablePositions: [pick] } as unknown as PortfolioData;
  assert.equal(claim.collectionOverlap([credited], stale), true);
  assert.equal(claim.collectionOverlap([row], stale), true);
  assert.equal(claim.collectionOverlap([credited], { ...stale, positions: [], redeemablePositions: [] }), false);
  assert.equal(claim.collectionOverlap([{ ...row, state: 'failed' }], stale), false);
  await assert.rejects(detail.start(opposite, row.id, yes, f.work));
  assert.equal(f.state.submissions, 1);
  const activity = f.state.evidence.map(r => ({ type: 'REDEEM', ...r, title: 'Question' } as unknown as sdk.Activity));
  const history = timeline.buildTimeline(owner, {
    activity: [...activity, ...activity], trades: [], closed: [], moves: [], attempts: [credited],
  });
  assert.deepEqual(history.items.map(item => [item.at, item.amount, item.status]),
    [[Date.parse(settled), '4.250001', 'Balance credited']]);
});

test('unrelated cash, unknown or mixed-index redemptions never become a verified credit', async () => {
  const f = await fixture();
  f.state.credited = true;
  f.state.paid = 0n;
  assert.equal((await f.start())?.state, 'pending');
  f.state.paid = 4_250_001n;
  const original = f.state.evidence;
  for (const change of [{ outcomeIndex: undefined }, { outcomeIndex: 0 }, { wallet: owner.signer },
    { transactionHash: other }, { amount: '3.7500010000001' }, { conditionId: other }]) {
    f.state.evidence = [original[0], { ...original[1], ...change } as timeline.RedeemEvidence];
    assert.equal((await f.check())?.state, 'pending');
  }
  f.state.evidence = original.slice().reverse();
  assert.equal((await f.check())?.state, 'completed');
  assert.equal(f.state.submissions, 1);
});

test('lost wait recovers the pinned relayer ID, while transport loss without either ID remains blocked', async () => {
  const f = await fixture();
  const send = f.api.submit;
  f.api.submit = async () => ({ ...await send(), wait: async () => { throw Error('lost'); } });
  const pending = await f.start();
  assert.equal(pending?.transactionId, 'id');
  assert.equal(pending?.transactionHash, undefined);
  f.state.credited = true;
  f.api.transaction = async () => ({ state: 'STATE_FAILED', transactionId: 'different', transactionHash: null });
  assert.equal((await f.check())?.state, 'pending');
  f.api.transaction = async id => ({ transactionId: id, transactionHash: hash, state: 'STATE_CONFIRMED' });
  assert.equal((await f.check())?.state, 'completed');
  const g = await fixture();
  g.api.submit = async () => { throw Error('dropped'); };
  const unknown = await g.start();
  assert.equal(unknown?.state, 'pending');
  g.state.credited = true;
  assert.equal((await g.check())?.state, 'pending');
  await assert.rejects(g.start(unknown!.id));
});

test('wallet changes prevent late reads and unsigned repeats. A proven revert permits only a new hold', async () => {
  const f = await fixture();
  const submit = f.api.submit;
  f.api.submit = async () => {
    const handle = await submit();
    f.state.account.wallet = owner.signer;
    return handle;
  };
  const result = await f.start();
  assert.equal(result?.state, 'pending');
  assert.equal(result?.transactionId, 'id');
  assert.equal((await f.journal.list(f.state.account)).length, 0);
  assert.equal((await f.check())?.state, 'pending');
  f.state.account.wallet = owner.wallet;
  f.api.receipt = async () => ({ success: false, paid: 0n, block: '0x21' });
  assert.equal((await f.check())?.state, 'failed');
  f.api.submit = submit;
  f.api.receipt = async () => ({ success: true, paid: f.state.paid, block: '0x21' });
  f.state.credited = true;
  await assert.rejects(f.start(null));
  const retried = await f.start(result!.id);
  assert.equal(retried?.state, 'completed');
  assert.equal(retried?.reviewedAfterId, result!.id);
  assert.equal(f.state.submissions, 2);
  const g = await fixture();
  g.input.rows = [holding(1), holding(0, { entryCostUsdc: '0.73' })];
  assert.equal((await g.start())?.state, 'failed');
  assert.equal(g.state.submissions, 0);
});

test('the SDK-backed adapter covers the losing-token read, exact transfer log, paging and current cash', async () => {
  const f = await fixture();
  const addr = permissions.permissionContracts;
  const ui = navigationFixture();
  const word = (n: bigint) => '0x' + n.toString(16).padStart(64, '0');
  const log = { address: addr.collateralToken, transactionHash: hash, data: word(f.state.paid), topics: [
    '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
    word(0n), word(BigInt(owner.wallet)),
  ] };
  const raw = { transactionHash: hash, status: '0x1', blockNumber: '0x21', logs: [log] };
  let empty = false, stale = false;
  const handled: string[] = [];
  const orders = Object.assign([], { current: () => !stale });
  const secure = Object.assign(f.session.client, {
    listPositions: (opts: { conditionId: string; status: string; filterAmount: number }) => ({
      firstPage: async () => {
        assert.equal(opts.conditionId, conditionId);
        assert.equal(opts.filterAmount, 0);
        handled.push(opts.status);
        return { items: empty || opts.status === 'REDEEMABLE_LOST' ? [] : f.input.rows, hasMore: false };
      },
    }),
    redeemPositions: async (params: Record<string, unknown>) => {
      assert.deepEqual({ ...params }, { conditionId });
      return f.api.submit();
    },
  });
  const modules = {
    '@polymarket/client': sdk,
    '@polymarket/client/actions': { fetchBalanceAllowance: async () => ({ balance: '10000000' }) },
    '@/lib/api': { fetchWithTimeout: async (url: string, init: { body: string }) => {
      assert.equal(url, 'test:polygon');
      const { method, params: [call, block] } = JSON.parse(init.body);
      if (method === 'eth_blockNumber') return Response.json({ id: 1, result: '0x22' });
      if (method === 'eth_getTransactionReceipt') {
        assert.equal(call, hash);
        return Response.json({ id: 1, result: raw });
      }
      assert.equal(method, 'eth_call');
      if (call.to === addr.collateralToken) {
        assert.equal(block, '0x22');
        return Response.json({ id: 1, result: word(10000000n) });
      }
      assert.equal(call.to, addr.positionManager);
      assert.ok(call.data.includes(owner.wallet.slice(2)));
      const index = Number(BigInt('0x' + call.data.slice(-64))) - 301;
      return Response.json({ id: 1, result: word(f.input.balances[index]) });
    } },
    '@/lib/rpc': { resolvePolygonRpcUrl: () => 'test:polygon' },
    './accountOverview': account, './activityTimeline': timeline,
    './catalog/marketRules': { ...rules, readResolution: async () => f.input.resolution },
    './claimRecovery': claim, './operationRecovery': recovery, './tradePermissions': permissions,
    './polymarket.api': {
      fetchOpenOrders: async () => orders,
      fetchHistoryActivityPage: async (_: unknown, __: unknown, cursor: string, ___: unknown, condition: string) => {
        assert.equal(condition, conditionId);
        return { items: [{ type: 'REDEEM', ...f.state.evidence[cursor ? 1 : 0] }], hasMore: !cursor, nextCursor: 'next' };
      },
    },
    './position/readExposure': { verifyMarket: async () => ({
      line: f.line, direct: f.line, root: f.event, event: f.event, link: target,
    }) },
  };
  const reads = ui.load('claimReads.ts', modules) as typeof import('./claimReads');
  const api = reads.claimReads({ ...f.session, client: secure }, pick);
  assert.equal((await api.review()).eligible, true);
  assert.deepEqual(handled, ['REDEEMABLE', 'REDEEMABLE_LOST']);
  assert.equal((await api.receipt(hash))?.paid, f.state.paid);
  assert.throws(() => reads.claimReceipt(raw, other, owner.wallet));
  assert.equal(reads.claimReceipt(raw, hash, owner.signer)?.paid, 0n);
  assert.throws(() => reads.claimReceipt({ ...raw, logs: [{ ...log, removed: true }] }, hash, owner.wallet));
  assert.equal((await api.redemptions(hash, conditionId)).length, 2);
  assert.equal(await api.reflected('0x21'), false);
  empty = true;
  assert.equal(await api.reflected('0x23'), false);
  assert.equal(await api.reflected('0x21'), true);
  stale = true;
  assert.equal(await api.reflected('0x21'), false);
  empty = false;
  stale = false;
  const result = await f.journal.start(intent, null, yes, ctx => claim.dispatchClaim(f.session, api, f.review, ctx));
  assert.equal(result?.state, 'pending');
  assert.equal(f.state.submissions, 1);
});

test('Wallet cards in both layouts and the detail panel open the same settlement sheet, never legacy redemption', async t => {
  const p = { ...pick, title: 'Question', currentValue: 3.75, outcome: 'Lower', size: 5, outcomeIndex: 1 } as PortfolioPosition;
  for (const compact of [false, true]) {
    const h = polymarketView(true, false, true);
    h.data.deposit = owner.wallet;
    h.data.client.account = { wallet: owner.wallet, signer: 'owner' } as typeof h.data.client.account;
    h.data.readPositions = async () => ({
      address: owner.wallet, positions: [p], openOutcomes: [], redeemablePositions: [p], closedPositions: [],
      activity: [], recentTrades: [], profile: null, portfolioValue: 3.75,
      summary: { totalPositionCount: 1, openPositions: 0, totalPnl: 0, totalsPartial: false, openValue: 0,
        collectibleCount: 1, readyToCollect: 3.75, cashOutNow: 3.75 },
    } as PortfolioData);
    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(React.createElement(h.PolymarketAppView, { compact, evm: owner.wallet, solana: 'solana' })); });
    t.after(() => act(() => tree.unmount()));
    const button = tree.root.findAllByType('Pressable' as never)
      .find(n => /^Collect review/.test(n.props.accessibilityLabel));
    assert(button && !button.props.disabled);
    await act(async () => button.props.onPress());
    assert.equal(tree.root.findByType('ClaimSheet' as never).props.pick.asset, pick.asset);
    assert.deepEqual(h.operations, []);
  }

  const ui = navigationFixture();
  const item = { id: 'one', rawPosition: p, status: 'ready_to_collect' };
  const { DetailPicksPanel } = ui.load('components/DetailPicksPanel.tsx', {
    '../ClaimSheet': { ClaimSheet: 'ClaimSheet' }, '../navigationSession': { isPolymarketPreviewEnabled: yes },
    '../position/positionLink': {}, '@/features/polymarket/polymarket.api': { redeemPosition: () => assert.fail() },
    '@/features/polymarket/components/PolymarketActivityDetailModal': { PolymarketActivityDetailModal: 'Details' },
    '@/features/polymarket/components/PolymarketActivityRow': { PolymarketActivityRow: 'Activity' },
    '@/features/polymarket/redeemErrors': errors,
    '@/features/polymarket/polymarketActivityState': {
      buildPolymarketActivityItems: () => [item], filterActivityByScope: () => [item], formatPolymarketFreshness: () => 'Fresh',
    },
  });
  let tree!: ReactTestRenderer;
  const render = (client: unknown) => React.createElement(DetailPicksPanel, { client, freshness: {}, allPositions: [],
    marketPositions: [], redeemablePositions: [p], activityItems: [], openOrders: [], closedPositions: [], marketSlug: 'slug' });
  await act(async () => { tree = create(render({ account: owner })); });
  t.after(() => act(() => tree.unmount()));
  await act(async () => tree.root.findByType('Activity' as never).props.onRedeem());
  assert.equal(tree.root.findByType('ClaimSheet' as never).props.pick.asset, pick.asset);
  await act(async () => tree.update(render(null)));
  assert.equal(tree.root.findAllByType('ClaimSheet' as never).length, 0);
});

test('mounted claim review supports retry, BConfirm and verified credit without a second hold', async t => {
  const f = await fixture();
  const ui = navigationFixture();
  let failed = true;
  let refreshed = 0;
  let closed = false;
  f.state.credited = true;
  const api = { ...f.api, review: async () => {
    if (failed) throw Error('offline');
    return f.api.review();
  } };
  const app = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
  const controls = ui.load('OperationConfirm.tsx', {
    './navigationSession': { isPolymarketPreviewEnabled: yes }, './operationGuard': guard,
    'react-native': { AppState: app, Text: 'Text', View: 'View', Pressable: 'Pressable', StyleSheet: { create: (x: unknown) => x } },
    '@/components/ui/HoldToConfirm': 'BConfirm', '@react-native-async-storage/async-storage': f.storage,
  }, { process: { env: { EXPO_PUBLIC_POLYMARKET_OPERATIONS: '1' } } });
  const { ClaimSheet } = ui.load('ClaimSheet.tsx', {
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({ client: f.session.client, isReady: true,
      canSignLocally: true, tradingAddress: owner.wallet, polygonAddress: owner.signer }) },
    './claimReads': { claimReads: () => api }, './claimRecovery': claim,
    './OperationConfirm': controls, './operationGuard': guard, './operationRecovery': recovery, './redeemErrors': errors,
  });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(ClaimSheet, { pick,
    changed: () => { refreshed++; }, close: () => { closed = true; } })); });
  t.after(() => act(() => tree.unmount()));
  const holds = () => tree.root.findAllByType('BConfirm' as never);
  assert.equal(holds().length, 0);
  failed = false;
  await act(async () => tree.root.findByProps({ accessibilityLabel: 'Retry settlement' }).props.onPress());
  assert.equal(holds()[0].props.eligible, true);
  const confirm = holds()[0].props.onConfirm;
  await act(async () => { confirm(); confirm(); });
  assert.equal(f.state.submissions, 1);
  assert.equal(refreshed, 1);
  assert.equal(holds().length, 0);
  assert.equal((await f.journal.list(owner))[0].state, 'completed');
  await act(async () => tree.root.findByType('Modal' as never).props.onRequestClose());
  assert(closed);
});
