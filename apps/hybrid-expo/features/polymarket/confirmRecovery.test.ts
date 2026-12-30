import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { CancelledSigningError, RequestRejectedError, SignatureType, WalletType, type SecureClient } from '@polymarket/client';
import { resolvePolygonRpcUrl } from '@/lib/rpc';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { navigationFixture } from './navigationSession.fixture';
import { polymarketView } from '../wallet/app-view/polymarket-view.fixture';
import * as guard from './operationGuard';
import * as navigation from './polymarket.navigation';
import * as singleFlight from './singleFlight';
import * as accessReturn from './accessReturn';
import * as recovery from './operationRecovery';
import * as permissions from './tradePermissions';
import * as market from './marketBuy';
import * as limit from './limitBuy';
import * as math from './orderUnits';

const owner = { signer: '0xaa', wallet: '0xbb' };
const target = { eventId: '23', rootEventId: '23', marketId: '25', side: 'yes' as const,
  conditionId: '0x' + 'c'.repeat(64), assetId: '127', version: 'v2' as const };
const buy = guard.orderIntent(owner, 'buy', target);
const yes = () => true;
function store() {
  const saved = new Map<string, string>();
  return {
    saved,
    getItem: async (key: string) => saved.get(key) ?? null,
    setItem: async (key: string, data: string) => { saved.set(key, data); },
  };
}
function wait() {
  let end!: () => void;
  return { promise: new Promise<void>(resolve => { end = resolve; }), finish: () => end() };
}

test('pre-dispatch crash, broken protection, default-off release and cross-wallet reads fail closed', async () => {
  const disk = store();
  const key = guard.operationKey(owner);
  const disabled = guard.createOperationGuard(disk, () => false);
  let sends = 0;
  const submit = async (attempt: guard.DispatchContext) => {
    await attempt.beforeDispatch();
    sends++;
    return 'accepted' as const;
  };
  await assert.rejects(disabled.start(buy, null, yes, submit));
  const guarded = guard.createOperationGuard(disk, yes);
  const original = disk.setItem;
  disk.setItem = async (k, value) => {
    if (JSON.parse(value).rows[0].state === 'pending') throw Error('disk full');
    await original(k, value);
  };
  assert.equal((await guarded.start(buy, null, yes, submit))?.state, 'failed');
  assert.equal(sends, 0);
  const crash = JSON.parse(disk.saved.get(key)!);
  crash.rows[0].state = 'prepared';
  disk.saved.set(key, JSON.stringify(crash));
  const restored = guard.createOperationGuard(disk, yes);
  assert.equal((await restored.check(buy, crash.rows[0].id, yes, async () => assert.fail()))?.state, 'failed');
  const other = { ...owner, signer: '0xcc' };
  assert.deepEqual(await restored.list(other), []);
  disk.saved.set(guard.operationKey(other), disk.saved.get(key)!);
  await assert.rejects(restored.list(other));
  disk.saved.set(key, '{}');
  await assert.rejects(restored.start(buy, null, yes, submit));
  assert.equal(sends, 0);
});

test('single flight precedes all awaits. Lost ACK blocks a changed quote and a restart without trusting empty pages', async () => {
  const disk = store();
  const journal = guard.createOperationGuard(disk, yes);
  let sends = 0;
  const dispatched = wait();
  const release = wait();
  const work = async (attempt: guard.DispatchContext) => {
    await attempt.beforeDispatch();
    assert.equal((await journal.list(owner))[0].state, 'pending');
    sends++;
    dispatched.finish();
    await release.promise;
    throw Error('connection lost');
  };
  const submitting = journal.start(buy, null, yes, work);
  assert.equal(await journal.start(buy, null, yes, work), undefined);
  await dispatched.promise;
  const during = (await journal.list(owner))[0];
  assert.equal(await journal.check(buy, during.id, yes, async () => 'failed'), undefined);
  release.finish();
  const unknown = await submitting;
  assert.equal(unknown?.state, 'pending');
  const restart = guard.createOperationGuard(disk, yes);
  const verify = (row: guard.OperationAttempt) => recovery.recoverOrder({ account: owner } as SecureClient, owner, row, yes);
  assert.equal((await restart.check(buy, during.id, yes, verify))?.state, 'pending');
  await assert.rejects(restart.start(guard.orderIntent(owner, 'buy', { ...target }), during.id, yes, work));
  assert.equal(sends, 1);
});

test('known IDs survive a delayed private event. Only exact owner, order, condition, asset and side resolve it', async () => {
  const disk = store();
  const journal = guard.createOperationGuard(disk, yes);
  const result = await journal.start(buy, null, yes, async ctx => {
    await ctx.beforeDispatch();
    await ctx.recordIds({ orderId: 'accepted', tradeIds: ['trade'], signature: 'SECRET' } as guard.OperationIds);
    throw Error('interrupted before status read');
  });
  assert(result);
  assert.equal(result.orderId, 'accepted');
  assert.equal(result.state, 'pending');
  assert.doesNotMatch([...disk.saved.values()].join(), /SECRET/);
  const resumed = guard.createOperationGuard(disk, () => false); // reads do not require trading release
  let page = false;
  let same = true;
  const row = { conditionId: target.conditionId, assetId: target.assetId, makerAddress: owner.wallet, side: 'BUY' };
  const secure = {
    account: owner,
    fetchOrder: async () => null,
    async *listAccountTrades() {
      yield { items: [] };
      const confirmed = { ...row, status: 'CONFIRMED', traderSide: 'TAKER', takerOrderId: 'accepted' };
      yield { items: [{ ...confirmed, takerOrderId: 'unrelated' }, { ...confirmed, assetId: '999' },
        { ...confirmed, makerAddress: 'other' }, { ...confirmed, status: 'MATCHED' },
        { ...confirmed, conditionId: '0x0' }, { ...confirmed, side: 'SELL' }, ...(page ? [confirmed] : [])] };
    },
  } as unknown as SecureClient;
  const check = () => resumed.check(buy, result.id, yes, snapshot => recovery.recoverOrder(secure, owner, snapshot, () => same));
  assert.equal((await check())?.state, 'pending');
  page = true;
  same = false;
  assert.equal((await check())?.state, 'pending');
  same = true;
  assert.equal((await check())?.state, 'accepted');
  assert.equal((await resumed.list(owner)).length, 1);
});

test('SDK approval calls are scoped to the correct protocol and include both neg-risk adapter permissions', async () => {
  const contracts = permissions.permissionContracts;
  const wallet = '0x' + 'a'.repeat(40);
  const reads: string[] = [];
  const read: Parameters<typeof permissions.hasPermission>[2] = async (url, init) => {
    assert.equal(url, resolvePolygonRpcUrl());
    assert.match(String(url), /\/rpc\/polygon$/);
    const { method, params: [{ to, data }, block] } = JSON.parse(String(init?.body));
    assert.equal(method, 'eth_call');
    assert.equal(block, 'latest');
    const spender = '0x' + data.slice(-40);
    reads.push(spender);
    const adapter = spender === contracts.negRiskAdapter.toLowerCase();
    const result = adapter ? 0n : to === contracts.collateralToken ? 2n ** 256n - 1n : 1n;
    return Response.json({ id: 1, result: '0x' + result.toString(16).padStart(64, '0') });
  };
  assert.equal((await permissions.missingPermissions(wallet, 'v1', read)).length, 0);
  assert.equal((await permissions.missingPermissions(wallet, 'v2', read)).length, 0);
  const grants = await permissions.missingPermissions(wallet, 'v1-neg-risk', read);
  assert.deepEqual(grants.map(g => g.standard), ['erc20', 'erc1155']);
  assert.ok(grants.every(g => g.spender === contracts.negRiskAdapter));
  assert.deepEqual(new Set(reads), new Set([contracts.standardExchange, contracts.exchangeV3, contracts.negRiskExchange,
    contracts.negRiskAdapter].map(x => x.toLowerCase())));
  reads.length = 0;
  const onlyCash: typeof read = async (url, init) => {
    assert.equal(JSON.parse(String(init?.body)).params[0].to, contracts.collateralToken);
    return read(url, init);
  };
  assert.deepEqual(await permissions.missingBuyPermissions(wallet, 'v1', onlyCash), []);
  assert.deepEqual(await permissions.missingBuyPermissions(wallet, 'v2', onlyCash), []);
  assert.deepEqual(await permissions.missingBuyPermissions(wallet, 'v1-neg-risk', onlyCash), [grants[0]]);
  assert.deepEqual(reads, [contracts.standardExchange, contracts.exchangeV3, contracts.negRiskExchange,
    contracts.negRiskAdapter].map(x => x.toLowerCase()));
  assert.throws(() => permissions.permission('erc20:' + contracts.collateralToken + ':' + contracts.perpsDepositContract));
  assert.throws(() => permissions.permission('erc1155:' + contracts.positionManager + ':' + contracts.autoRedeemOperator));
  await assert.rejects(permissions.hasPermission(wallet, grants[0].subject, async () => Response.json({ id: 2 })));
});

test('setup approves exactly one verified grant, checkpoints before waiting and leaves buying for a fresh hold', async () => {
  const disk = store();
  const journal = guard.createOperationGuard(disk, yes);
  const contracts = permissions.permissionContracts;
  const setup: guard.OperationIntent = { owner, kind: 'setup', target,
    subject: 'erc20:' + contracts.collateralToken + ':' + contracts.exchangeV3 };
  let calls = 0;
  let granted = true;
  const requests: string[] = [];
  const secure = {
    account: { ...owner, walletType: WalletType.EOA },
    secureClob: {
      getWorkflow: async (path: string, { params }: { params: URLSearchParams }) => {
        assert.equal((await journal.list(owner))[0].transactionHash, 'hash');
        assert.equal(granted, true);
        requests.push(path + '?' + params.toString());
      },
      get: async (path: string) => { requests.push(path); },
    },
    approveErc20: async (request: unknown) => {
      assert.deepEqual(request, { tokenAddress: contracts.collateralToken, spenderAddress: contracts.exchangeV3, amount: 'max' });
      calls++;
      if (calls === 1) throw new CancelledSigningError('cancelled');
      return { transactionId: 'relayer-id', transactionHash: null, wait: async () => {
        assert.equal((await journal.list(owner))[0].transactionId, 'relayer-id');
        granted = true;
        return { transactionId: 'relayer-id', transactionHash: 'hash' };
      } };
    },
  } as unknown as SecureClient;
  const grantAccess = (ctx: guard.DispatchContext) => recovery.approveTrading(secure, owner, setup.subject, ctx,
    async () => true, target, async () => granted);
  const changed = await journal.start(setup, null, yes, grantAccess);
  assert.equal(changed?.state, 'failed');
  assert.equal(calls, 0);
  granted = false;
  const rejected = await journal.start(setup, changed!.id, yes, grantAccess);
  assert.equal(rejected?.state, 'failed');
  await assert.rejects(journal.start(setup, changed!.id, yes, grantAccess));
  assert.equal((await journal.start(setup, rejected!.id, yes, grantAccess))?.state, 'completed');
  assert.equal(calls, 2);
  assert.deepEqual(requests, ['/balance-allowance/update?asset_type=COLLATERAL&signature_type=0', '/balance-allowance']);
  assert.equal((await journal.list(owner))[0].transactionHash, 'hash');
  assert.equal(guard.latestAttempt(await journal.list(owner), buy), undefined);
  assert.doesNotMatch([...disk.saved.values()].join(), /Allowance|ERC-20|spender|amount|max/);
});


test('a confirmed share grant recovers only its exact conditional cache, never another grant or order', async () => {
  const contracts = permissions.permissionContracts;
  for (const version of ['v1', 'v2'] as const) {
    const selected = { ...target, version, assetId: version === 'v2' ? '127' : '219' };
    const token = version === 'v2' ? contracts.positionManager : contracts.conditionalTokens;
    const operator = version === 'v2' ? contracts.exchangeV3 : contracts.negRiskAdapter;
    const setup: guard.OperationIntent = { owner, kind: 'setup', target: selected, subject: 'erc1155:' + token + ':' + operator };
    const disk = store();
    const journal = guard.createOperationGuard(disk, yes);
    const updates: string[] = [];
    let grants = 0;
    let approved = false;
    let offline = true;
    const secure = {
      account: { ...owner, walletType: WalletType.EOA },
      approveErc1155ForAll: async (args: unknown) => {
        assert.deepEqual(args, { tokenAddress: token, operatorAddress: operator, approved: true });
        grants++;
        return { transactionId: 'grant', wait: async () => {
          approved = true;
          return { transactionId: 'grant', transactionHash: 'hash' };
        } };
      },
      secureClob: {
        getWorkflow: async (_path: string, { params }: { params: URLSearchParams }) => {
          updates.push(params.toString());
          if (offline) throw new RequestRejectedError('Unavailable', { status: 503 });
          if (version === 'v1') throw new RequestRejectedError('Unsupported', { status: 404 });
        },
        get: async () => ({}),
      },
    } as unknown as SecureClient;
    const check = async () => approved;
    const dispatch = (ctx: guard.DispatchContext) => recovery.approveTrading(secure, owner, setup.subject, ctx,
      async () => true, selected, check);
    const pending = await journal.start(setup, null, yes, dispatch);
    assert.equal(pending?.state, 'pending');
    assert.equal(pending?.transactionHash, 'hash');
    const restarted = guard.createOperationGuard(disk, yes);
    await assert.rejects(restarted.start(setup, pending!.id, yes, dispatch));
    offline = false;
    const done = await restarted.check({ ...setup, target }, pending!.id, yes,
      (row, current) => recovery.recoverApproval(secure, owner, row, current, check));
    assert.equal(done?.state, 'completed');
    const query = 'asset_type=' + (version === 'v2' ? 'CONDITIONAL-V2' : 'CONDITIONAL') +
      '&token_id=' + selected.assetId + '&signature_type=0';
    assert.deepEqual(updates, [query, query]);
    assert.equal(grants, 1);
    assert.equal((await restarted.list(owner)).length, 1);
  }
});

test('approval sync stops on changed review or owner, and unsupported errors must come from the SDK', async () => {
  const contracts = permissions.permissionContracts;
  const subject = 'erc20:' + contracts.collateralToken + ':' + contracts.exchangeV3;
  const row: guard.OperationAttempt = { kind: 'setup', id: 'a', subject, state: 'pending', createdAt: 1, target };
  let active = true;
  let updates = 0;
  const account = { ...owner, walletType: WalletType.EOA };
  const secure = { account, secureClob: { getWorkflow: async () => { updates++; throw { status: 404 }; } } } as unknown as SecureClient;
  const current = () => active;
  const check = (read: () => Promise<boolean>) => recovery.recoverApproval(secure, owner, row, current, read);
  assert.equal(await check(async () => { active = false; return true; }), 'pending');
  active = true;
  assert.equal(await check(async () => { account.wallet = 'another'; return true; }), 'pending');
  account.wallet = owner.wallet;
  assert.equal(await check(async () => false), 'pending');
  const mismatched = { ...row, target: { ...target, version: 'v1' as const } };
  assert.equal(await recovery.recoverApproval(secure, owner, mismatched, current, async () => true), 'pending');
  const historic = { ...row, subject: 'erc1155:' + contracts.positionManager + ':' + contracts.exchangeV3, target: undefined };
  assert.equal(await recovery.recoverApproval(secure, owner, historic, current, async () => true), 'completed');
  assert.equal(updates, 0);
  assert.equal(await check(async () => true), 'pending');
  assert.equal(updates, 1);
});

test('setup hold rejects any fresh condition or permission scope different from the reviewed selection', async t => {
  const f = navigationFixture();
  const account = { account: owner };
  const original = { ...target, version: 'v1' };
  const fresh = { target: original, permissionScope: 'v1', access: { fresh: true, approved: false, venue: 'open' } };
  const { SetupConfirmation } = f.load('TradingConfirmation.tsx', {
    './accessReads': { readDraft: async (selection: unknown) => { assert.equal(selection, original); return fresh; } },
    './accessReturn': accessReturn, './operationGuard': guard, './marketBuy': market, './limitBuy': limit,
    './orderUnits': math, './OperationConfirm': { OperationConfirm: 'Confirm' }, './polymarket.api': {},
    './tradePermissions': { missingBuyPermissions: async () => [{ subject: 'selected', standard: 'erc20' }] },
    './operationRecovery': { ...recovery, approveTrading: async (_client: unknown, _owner: unknown, subject: string,
      _attempt: unknown, allowed: () => Promise<boolean>, selected: unknown) => {
      assert.equal(subject, 'selected');
      assert.equal(selected, original);
      return allowed();
    } },
  });
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(React.createElement(SetupConfirmation, { client: account, owner, target: original, scope: 'v1' }));
  });
  t.after(async () => { await act(() => tree.unmount()); });
  const confirm = tree.root.findByType('Confirm' as never).props;
  assert.equal(confirm.intent.target, original);
  const complete = confirm.dispatch;
  fresh.target = { ...original, conditionId: '0x' + 'd'.repeat(64) };
  assert.equal(await complete(), false);
  fresh.target = original;
  fresh.permissionScope = 'v1-neg-risk';
  assert.equal(await complete(), false);
  fresh.permissionScope = 'v1';
  assert.equal(await complete(), true);
});

function protectedSdk(t: TestContext) {
  for (const name of ['@/lib/api', './polymarket.signing']) {
    const id = require.resolve(name);
    const previous = require.cache[id];
    require.cache[id] = { loaded: true, exports: { POLYMARKET_BUILDER_CODE: 'fixture' } } as NodeModule;
    t.after(() => {
      if (previous) require.cache[id] = previous;
      else delete require.cache[id];
    });
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./polymarket.api') as typeof import('./polymarket.api');
}

test('rollback exposes unresolved operations only to their owner and permits checks with no submit control', async t => {
  const f = navigationFixture();
  const disk = store();
  const service = guard.createOperationGuard(disk, yes);
  const wallet = { signer: 'owner', wallet: 'deposit' };
  await service.start({ ...buy, owner: wallet }, null, yes, async ctx => {
    await ctx.beforeDispatch({ orderType: 'FOK' });
    return 'pending';
  });
  await service.start({ owner: wallet, kind: 'cancel', subject: 'order-7' }, null, yes, async ctx => {
    await ctx.beforeDispatch({ orderId: 'order-7' });
    return 'pending';
  });
  const native = { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
    Pressable: 'Pressable', View: 'View', Text: 'Text', StyleSheet: { create: (x: unknown) => x } };
  const confirm = f.load('OperationConfirm.tsx', {
    './navigationSession': { isPolymarketPreviewEnabled: () => false }, './operationGuard': guard, 'react-native': native,
    '@/components/ui/HoldToConfirm': 'Hold', '@react-native-async-storage/async-storage': disk,
  }, { process: { env: { EXPO_PUBLIC_POLYMARKET_OPERATIONS: '1' } } });
  let canceled = false;
  const { ProfileOperations } = f.load('TradingConfirmation.tsx', {
    './accessReads': {}, './accessReturn': accessReturn, './operationGuard': guard, './operationRecovery': recovery,
    './marketBuy': market, './limitBuy': limit, './orderUnits': math, './tradePermissions': permissions,
    './OperationConfirm': confirm, './OrderReceiptSheet': { OrderReceipts: 'Receipts' },
    './polymarket.api': { reconciledOrders: async () => ({
      current: yes, closedOrders: [{ id: canceled ? 'order-7' : 'unrelated' }],
    }) },
  });
  const h = polymarketView(false, false, false, ProfileOperations);
  let tree!: ReactTestRenderer;
  const render = async () => act(async () => {
    const screen = React.createElement(h.PolymarketAppView, { evm: h.data.deposit, solana: 'solana' });
    if (tree) tree.update(screen);
    else tree = create(screen);
  });
  await render();
  t.after(() => act(() => tree.unmount()));
  const checks = () => tree.root.findAllByProps({ accessibilityLabel: 'Check status' });
  assert.equal(tree.root.findByType('Receipts' as never).props.recoveryOnly, true);
  assert.equal(checks().length, 2);
  assert.equal(tree.root.findAllByType('Hold' as never).length, 0);
  canceled = true;
  await act(async () => { for (const node of checks()) node.props.onPress(); });
  assert.equal(checks().length, 1);
  assert.deepEqual((await service.list(wallet)).map(row => row.state), ['completed', 'pending']);
  h.data.deposit = 'other-wallet';
  await render();
  assert.equal(checks().length, 0);
  assert.equal(tree.root.findByType('Receipts' as never).props.rows.length, 0);
  assert.deepEqual(h.operations, []);
});

function legacySdk(t: TestContext) {
  const api = protectedSdk(t);
  const disk = store();
  const key = require.resolve('@react-native-async-storage/async-storage');
  const previous = require.cache[key];
  require.cache[key] = { loaded: true, exports: { default: disk } } as NodeModule;
  t.after(() => { if (previous) require.cache[key] = previous; else delete require.cache[key]; });
  const journal = guard.createOperationGuard(disk, yes);
  return { api, journal, disk };
}

test('a pending setup prevents legacy FOK and GTC allowance recovery until the grant is verified', async t => {
  const { api, journal, disk } = legacySdk(t);
  const setup = { owner, kind: 'setup' as const, subject: 'allowance', target };
  const submitted = await journal.start(setup, null, yes, async request => {
    await request.beforeDispatch({ transactionId: 'approval' });
    return 'pending';
  });
  assert(submitted);
  const writes: string[] = [];
  const client = {
    account: owner, estimateMarketPrice: async () => .5,
    placeMarketOrder: async () => { writes.push('market'); return { ok: true, status: 'matched' }; },
    placeLimitOrder: async () => { writes.push('limit'); return { ok: true, status: 'live' }; },
    waitForOrderFillSettlement: async () => {},
  } as unknown as SecureClient;
  const fok = { tokenID: target.assetId, side: 'BUY' as const, price: .5, amount: 3, orderType: 'FOK' as const };
  const gtc = { tokenID: 'different-asset', side: 'SELL' as const, price: .5, size: 6, orderType: 'GTC' as const };
  assert.equal((await api.placeBet(client, fok)).code, 'RECOVERY_REQUIRED');
  assert.equal((await api.placeBet(client, gtc)).code, 'RECOVERY_REQUIRED');
  assert.deepEqual(writes, []);
  const rollback = guard.createOperationGuard(disk, () => false);
  await rollback.check(setup, submitted.id, yes, async () => 'completed');
  assert.deepEqual(writes, [], 'a successful status check cannot trigger a submission');
  assert.equal((await api.placeBet(client, fok)).success, true);
  assert.equal((await api.placeBet(client, gtc)).success, true);
  assert.deepEqual(writes, ['market', 'limit']);
});

test('legacy API rejects a lost FOK, exact cancellation and claim after rollback, including missing or corrupt storage', async t => {
  const { api, journal, disk } = legacySdk(t);
  await journal.start(buy, null, yes, async ctx => {
    await ctx.beforeDispatch({ orderType: 'FOK' });
    throw Error('lost ACK');
  });
  const writes: string[] = [];
  const account = { ...owner };
  const client = {
    account, estimateMarketPrice: async () => .5,
    placeMarketOrder: async () => { writes.push('market'); return { ok: true, status: 'matched' }; },
    placeLimitOrder: async () => { writes.push('limit'); return { ok: true, status: 'live' }; },
    waitForOrderFillSettlement: async () => {},
    cancelOrder: async ({ orderId }: { orderId: string }) => { writes.push(orderId); return { canceled: [orderId] }; },
    transferErc20: async () => { writes.push('transfer'); },
    redeemPositions: async () => { writes.push('claim'); return { wait: async () => ({ transactionHash: 'ok' }) }; },
  } as unknown as SecureClient;
  const order = { tokenID: target.assetId, side: 'BUY' as const, price: .5, amount: 3, orderType: 'FOK' as const };
  const claim = { conditionId: target.conditionId };
  assert.equal((await api.placeBet(client, order)).code, 'RECOVERY_REQUIRED');
  assert.equal((await api.placeBet(client, { ...order, side: 'SELL', orderType: 'GTC', size: 6 })).code, 'RECOVERY_REQUIRED');
  await journal.start({ owner, kind: 'cancel', subject: 'resting' }, null, yes, async ctx => {
    await ctx.beforeDispatch({ orderId: 'resting' });
    return 'pending';
  });
  await journal.start({ owner, kind: 'claim', subject: target.conditionId }, null, yes, async ctx => {
    await ctx.beforeDispatch();
    return 'pending';
  });
  assert.equal((await api.cancelOrder(client, 'resting')).code, 'RECOVERY_REQUIRED');
  assert.equal((await api.redeemPosition(client, claim)).code, 'RECOVERY_REQUIRED');
  assert.deepEqual(writes, []);
  assert.equal((await api.cancelOrder(client, 'other')).ok, true);
  account.wallet = 'wallet-with-unverified-refund';
  await journal.start({ owner: account, kind: 'move', subject: 'wallet' }, null, yes, async ctx => {
    await ctx.beforeDispatch({ runId: 'bridge' });
    return 'pending';
  });
  await assert.rejects(api.preparePolymarketWithdrawal(client, { amount: 3, solanaAddress: 'fixture' }), /previous Polymarket/);
  await assert.rejects(api.submitPreparedWithdrawal(client, {} as never), /previous Polymarket/);
  account.wallet = owner.wallet;
  account.signer = 'another-signer';
  assert.equal((await api.placeBet(client, order)).success, true);
  assert.equal((await api.redeemPosition(client, claim)).ok, true);
  disk.saved.set(guard.operationKey(account), '{bad');
  assert.equal((await api.placeBet(client, order)).code, 'RECOVERY_REQUIRED');
  disk.getItem = async () => { account.signer = owner.signer; return null; };
  assert.equal((await api.placeBet(client, order)).code, 'RECOVERY_REQUIRED');
  disk.getItem = async () => { throw Error('storage offline'); };
  assert.equal((await api.cancelOrder(client, 'other')).code, 'RECOVERY_REQUIRED');
  assert.deepEqual(writes, ['other', 'market', 'claim']);
});

test('live review path revalidates around the signer, preserves FOK/GTD terms and records acknowledgement before later reads', async t => {
  const api = protectedSdk(t);
  const f = navigationFixture();
  const deadline = Math.ceil(Date.now() / 1_000) + 900;
  const rules = { question: 'Match total 2.5', cutoff: deadline * 1000, sports: false, target: null };
  const context: market.BuyContext = {
    target, event: 'Liverpool vs Everton', question: rules.question, termsKey: JSON.stringify([rules, 'v2']),
    accountKey: 'signed-in', eligible: true, cash: 3, cutoff: rules.cutoff, checked: Date.now(),
    reference: null, exposure: null, fees: { rate: 0, exponent: 1, maker: 0, builder: 0, builderCode: 'fixture', tickSize: .01 },
  };
  const book = { ...target, asks: [{ price: .3, size: 10 }], bids: [], spread: null,
    lastPrice: null, stale: false, tickSize: .01, minOrderSize: 5 };
  let availableCash = 3;
  const { submitBuy } = f.load('TradingConfirmation.tsx', {
    './operationGuard': guard, './operationRecovery': recovery, './marketBuy': market, './accessReturn': accessReturn,
    './limitBuy': limit, './orderUnits': math, './OperationConfirm': {}, './tradePermissions': permissions,
    './polymarket.api': { postReviewedOrder: api.postReviewedOrder, fetchOrderbook: async () => book },
    './accessReads': { readDraft: async () => ({ ...context, title: context.event, rules, permissionScope: 'v2',
      access: { venue: 'open', fresh: true, approved: true, availableCash } }) },
  });
  for (const mode of ['market', 'limit'] as const) {
    const quote = mode === 'market' ? market.marketBuy(context, { ...target, book }, 3, Date.now())
      : limit.limitBuy(context, { ...target, book }, 3, '30', Date.now());
    assert(quote.ok);
    let sent = 0;
    const disk = store();
    const journal = guard.createOperationGuard(disk, yes);
    const signed = { maker: owner.wallet, side: 'BUY', tokenId: target.assetId, makerAmount: '3000000', takerAmount: '10000000',
      signer: owner.wallet, signatureType: SignatureType.POLY_1271,
      expiration: mode === 'limit' ? deadline : 0, orderType: mode === 'limit' ? 'GTD' : 'FOK',
      builder: 'fixture', signature: 'SECRET' };
    const requests: unknown[] = [];
    let update = () => { availableCash = 1; };
    const sign = async (request: unknown) => { requests.push(request); update(); return signed; };
    const client = {
      account: { ...owner, walletType: WalletType.DEPOSIT_WALLET }, createMarketOrder: sign, createLimitOrder: sign,
      postOrder: async (order: unknown) => {
        sent++;
        assert.equal(order, signed);
        assert.equal((await journal.list(owner))[0].state, 'pending');
        return { ok: true, orderId: 'ack', tradeIds: ['fill-1', 'fill-2'] };
      },
    };
    const run = (id: string | null) => journal.start(buy, id, yes,
      ctx => submitBuy({ client, owner, context, quote, limitInput: '30', amount: '3' }, ctx));
    const stale = await run(null);
    assert.equal(stale?.state, 'failed');
    assert.equal(sent, 0);
    availableCash = 3;
    update = () => {};
    signed.takerAmount = '9999999';
    const drift = await run(stale!.id);
    assert.equal(drift?.state, 'failed');
    assert.equal(sent, 0);
    signed.takerAmount = '10000000';
    const result = await run(drift!.id);
    assert.equal(result?.state, 'accepted');
    assert.equal(sent, 1);
    const common = { assetId: target.assetId, side: 'BUY', builderCode: 'fixture' };
    assert.deepEqual(requests.at(-1), mode === 'market'
      ? { ...common, orderType: 'FOK', maxSpend: 3, maxPrice: .3, amount: 3 }
      : { ...common, size: 10, price: .3, expiration: deadline });
    const [latest] = await journal.list(owner);
    assert.equal(latest.orderId, 'ack');
    assert.deepEqual(latest.tradeIds, ['fill-1', 'fill-2']);
    assert.doesNotMatch([...disk.saved.values()].join(), /SECRET/);
  }
});

test('reviewed orders bind the SDK signature type and signer to the original account kind', async t => {
  const { postReviewedOrder } = protectedSdk(t);
  for (const [walletType, signatureType] of [
    [WalletType.DEPOSIT_WALLET, SignatureType.POLY_1271],
    [WalletType.POLY_PROXY, SignatureType.POLY_PROXY],
    [WalletType.GNOSIS_SAFE, SignatureType.POLY_GNOSIS_SAFE],
    [WalletType.EOA, SignatureType.EOA],
  ] as const) {
    const account = { ...owner, walletType, wallet: walletType === WalletType.EOA ? owner.signer : owner.wallet };
    const expectedSigner = walletType === WalletType.DEPOSIT_WALLET ? account.wallet : account.signer;
    const params = { side: 'BUY' as const, orderType: 'FOK' as const, tokenID: target.assetId, amount: 3, maxSpend: 3, price: .3 };
    let posted = 0;
    const invoke = async (signer: string, type: SignatureType, change = false) => {
      const journal = guard.createOperationGuard(store(), yes);
      const client = {
        account: { ...account, walletType: walletType as WalletType },
        createMarketOrder: async () => {
          if (change) client.account.walletType = walletType === WalletType.EOA ? WalletType.POLY_PROXY : WalletType.EOA;
          return { ...params, maker: account.wallet, tokenId: target.assetId, expiration: 0, signer, signatureType: type,
            builder: 'fixture', makerAmount: '3000000', takerAmount: '10000000' };
        },
        postOrder: async () => { posted++; return { ok: true, orderId: 'fresh' }; },
      };
      return (await journal.start(guard.orderIntent(account, 'buy', target), null, yes, ctx =>
        postReviewedOrder(client as unknown as SecureClient, account, params, {
          maker: 3_000_000n, taker: 10_000_000n, builder: 'fixture', expires: Date.now() + 15_000,
        }, ctx, async () => true)))?.state;
    };
    assert.equal(await invoke(expectedSigner === owner.wallet ? owner.signer : owner.wallet, signatureType), 'failed');
    assert.equal(await invoke(expectedSigner, signatureType === SignatureType.EOA ? SignatureType.POLY_1271 : SignatureType.EOA), 'failed');
    assert.equal(await invoke(expectedSigner, signatureType, true), 'failed');
    assert.equal(posted, 0);
    assert.equal(await invoke(expectedSigner.toUpperCase(), signatureType), 'accepted');
    assert.equal(posted, 1);
  }
});

test('placement cancellation is definitive, unknown responses remain pending', async t => {
  const { postReviewedOrder } = protectedSdk(t);
  for (const code of ['unknown', 'new_code', 'fok_not_filled', 'canceled']) {
    const journal = guard.createOperationGuard(store(), yes);
    const params = { side: 'BUY' as const, orderType: 'FOK' as const, tokenID: target.assetId, amount: 3, maxSpend: 3, price: .3 };
    const client = {
      account: { ...owner, walletType: WalletType.DEPOSIT_WALLET },
      createMarketOrder: async () => ({ ...params, maker: owner.wallet, tokenId: target.assetId, expiration: 0,
        signer: owner.wallet, signatureType: SignatureType.POLY_1271,
        builder: 'fixture', makerAmount: '3000000', takerAmount: '10000000' }),
      postOrder: async () => ({ ok: false, code }),
    } as unknown as SecureClient;
    const result = await journal.start(buy, null, yes, ctx => postReviewedOrder(client, owner, params, {
      maker: 3_000_000n, taker: 10_000_000n, builder: 'fixture', expires: Date.now() + 15_000,
    }, ctx, async () => true));
    assert.equal(result?.state, code === 'fok_not_filled' || code === 'canceled' ? 'failed' : 'pending');
  }
});


test('native 1300 ms hold cancels on early release, blur, lost eligibility or changed quote. Accessible repeat is single flight', async t => {
  const f = navigationFixture();
  const disk = store();
  const jobs: { run: () => void; ms: number }[] = [];
  const subs = new Set<(s: string) => void>();
  const AppState = {
    currentState: 'active',
    addEventListener(_event: string, callback: (s: string) => void) {
      subs.add(callback);
      return { remove: () => { subs.delete(callback); } };
    },
  };
  const state = (s: string) => { AppState.currentState = s; subs.forEach(listener => listener(s)); };
  const native = { AppState, Pressable: 'Pressable', View: 'View', Text: 'Text', StyleSheet: { create: (x: unknown) => x } };
  const hold = f.load('../../components/ui/HoldToConfirm/index.tsx', {
    'react-native': native,
    'react-native-reanimated': {
      __esModule: true, default: { View: 'AnimatedView' }, Easing: { linear: (x: number) => x },
      ReduceMotion: { Never: 'never' }, useSharedValue: (value: number) => React.useRef({ value }).current,
      useReducedMotion: () => true, useAnimatedStyle: (fn: () => unknown) => fn(),
      withRepeat: (v: number) => v, withTiming: (v: number) => v,
    },
  }, { setTimeout(run: () => void, ms: number) { jobs.push({ run, ms }); return jobs.length; }, clearTimeout() {} });
  const env: Record<string, string> = {};
  let preview = false;
  const { OperationConfirm, operationsEnabled } = f.load('OperationConfirm.tsx', {
    './navigationSession': { isPolymarketPreviewEnabled: () => preview },
    './operationGuard': guard, 'react-native': native,
    '@/components/ui/HoldToConfirm': { __esModule: true, default: hold.default },
    '@react-native-async-storage/async-storage': disk,
  }, { process: { env } });
  assert.equal(operationsEnabled(), false);
  env.EXPO_PUBLIC_POLYMARKET_OPERATIONS = '1';
  assert.equal(operationsEnabled(), false);
  preview = true;
  assert.equal(operationsEnabled(), true);
  let sent = 0;
  const release = wait();
  const props = {
    intent: buy, label: 'Hold to buy', secondaryText: '3 pUSD', reviewKey: 'first', eligible: true,
    verify: async () => 'pending',
    dispatch: async (ctx: guard.DispatchContext) => {
      await ctx.beforeDispatch();
      sent++;
      await release.promise;
      return 'pending';
    },
  };
  const element = () => React.createElement(OperationConfirm, props);
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(element()); });
  t.after(async () => { await act(() => tree.unmount()); });
  const button = (accessibilityLabel = 'Hold to buy') => tree.root.findByProps({ accessibilityLabel }).props;
  const update = async () => { await act(() => tree.update(element())); };
  const press = async () => { await act(() => button().onPressIn()); };
  const activate = (label?: string) => button(label).onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
  await press();
  assert.equal(jobs[0].ms, 1300);
  await act(() => button().onPressOut());
  await press();
  f.screenFocused = false;
  await update();
  f.screenFocused = true;
  await update();
  await press();
  props.reviewKey = 'different';
  await update();
  await press();
  props.eligible = false;
  await update();
  props.eligible = true;
  await update();
  await press();
  await act(() => state('background'));
  await act(() => state('active'));
  await act(() => { jobs.forEach(job => job.run()); });
  assert.equal(sent, 0);
  await act(() => activate());
  assert.equal(sent, 0);
  await act(async () => { activate('Confirm buy'); activate('Confirm buy'); });
  assert.equal(sent, 1);
  await act(() => state('background'));
  await act(async () => release.finish());
  await act(() => state('active'));
  assert.ok(button('Check status'));
  await act(async () => button('Check status').onPress());
  assert.ok(button('Check status'));
  assert.equal(sent, 1);
});


test('timeout after dispatch stays blocked, late IDs land on the original wallet and no status lookup can hang forever', async () => {
  const jobs: (() => void)[] = [];
  const isolated = navigationFixture().load('operationGuard.ts', {
    './polymarket.navigation': navigation, './singleFlight': singleFlight,
  }, { setTimeout(fn: () => void) { jobs.push(fn); return jobs.length; }, clearTimeout() {} });
  const disk = store();
  const journal: ReturnType<typeof guard.createOperationGuard> = isolated.createOperationGuard(disk, yes);
  const sent = wait();
  const ack = wait();
  const recorded = wait();
  let active = true;
  const submission = journal.start(buy, null, () => active, async ctx => {
    await ctx.beforeDispatch();
    sent.finish();
    await ack.promise;
    await ctx.recordIds({ orderId: 'late' });
    recorded.finish();
    return 'accepted';
  });
  await sent.promise;
  active = false;
  jobs.shift()!();
  const pending = await submission;
  assert.equal(pending?.state, 'pending');
  ack.finish();
  await recorded.promise;
  assert.equal((await journal.list(owner))[0].orderId, 'late');
  assert.equal((await journal.list({ ...owner, wallet: 'new' })).length, 0);
  await assert.rejects(journal.start(buy, pending!.id, yes, async () => assert.fail()));
  const checking = wait();
  let stillChecking = () => true;
  const lookup = journal.check(buy, pending!.id, yes, (_row, current) => {
    stillChecking = current;
    checking.finish();
    return new Promise(() => {});
  });
  await checking.promise;
  jobs.shift()!();
  assert.equal((await lookup)?.state, 'pending');
  assert.equal(stillChecking(), false);
  assert.equal((await journal.check(buy, pending!.id, yes, async () => 'accepted'))?.state, 'accepted');
});
