import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import * as sdk from '@polymarket/client';
import * as actions from '@polymarket/client/actions';
import * as summary from '@myboon/shared/wallet-summary';
import ts from 'typescript';

// Exercise the Expo adapters with the installed ESM SDK. Native modules,
// signing and transport are fixtures. No account, server or real keys needed.
const base = 'https://myboon.invalid';
const owner = '0x' + '1'.repeat(40);
const condition = '0x' + 'a'.repeat(64);
function load(file, mocks = {}) {
  const source = readFileSync(new URL('./' + file + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  const modules = {
    '@polymarket/client': sdk,
    '@polymarket/client/actions': actions,
    '@/lib/api': { resolveApiBaseUrl: () => base },
    '@/lib/rpc': { resolvePolygonRpcUrl: () => base + '/rpc' },
    ...mocks,
  };
  runInNewContext(outputText, {
    exports, process: { env: {} }, require(id) {
      assert.ok(Object.hasOwn(modules, id), 'Unexpected import ' + id);
      return modules[id];
    },
  });
  return exports;
}

const api = load('polymarket.api', {
  '@/lib/app-availability': load('../../lib/app-availability'),
  './legacyDispatch': { legacyAllowed: async () => true },
  './catalog/search': {},
  './catalog/feed': {},
  './catalog/crypto': {},
  './catalog/reads': { fetchSportMarketDetail: async (sport, slug) => ({ slug, sport }) },
  './polymarket.signing': { POLYMARKET_BUILDER_CODE: '0x' + '0'.repeat(64) },
  './polymarket.errors': load('polymarket.errors'),
  './datedOrder': load('datedOrder'),
  './withdraw-impact': {},
  '@myboon/shared/wallet-summary': summary,
});

test('cricket opens SDK winner contracts instead of a first-market detail', async () => {
  const slug = 'crint-aus-nzl-2026-12-25';
  assert.equal((await api.fetchSportMarketDetail('cricket', slug)).slug, slug);
});

test('Expo secure client restores the existing wallet through builder, relayer and CLOB proxies', async () => {
  const authorizations = [];
  const checks = [];
  let nextId = 0;
  const transport = async (request, options) => {
    const url = new URL(request.url ?? request);
    assert.equal(url.origin, base);
    switch (url.pathname) {
      case '/clob/builder/sign': {
        assert.equal(options.headers.get('X-Predict-Address'), owner);
        assert.equal(options.headers.get('X-Predict-Signature'), 'fixture-proof');
        assert.equal(options.headers.get('X-Predict-Request-ID'), String(authorizations.length + 1));
        authorizations.push(JSON.parse(options.body).path);
        return Response.json({
          POLY_BUILDER_API_KEY: 'fixture', POLY_BUILDER_TIMESTAMP: '1',
          POLY_BUILDER_PASSPHRASE: 'fixture', POLY_BUILDER_SIGNATURE: 'fixture',
        });
      }
      case '/clob/relayer-proxy/deployed':
        checks.push(url.searchParams.get('address'));
        return Response.json({ deployed: true });
      case '/clob/proxy/auth/api-keys':
        return Response.json({ apiKeys: ['fixture'] });
      case '/clob/proxy/book':
        assert.equal(url.searchParams.get('token_id'), '123');
        return Response.json({
          asset_id: '123', market: condition, timestamp: '1767000701200',
          bids: [], asks: [], min_order_size: '5', tick_size: '0.01', neg_risk: false,
        });
      default: throw Error('Unexpected request ' + url.pathname);
    }
  };
  const signing = load('polymarket.signing', {
    'expo-crypto': { randomUUID: () => String(++nextId) },
    '@polymarket/client': {
      ...sdk,
      createSecureClient: options => sdk.createSecureClient({ ...options, fetch: transport }),
    },
  });
  const signer = { getAddress: async () => owner, signMessage: async () => 'fixture-proof' };
  const client = await signing.createPolymarketSecureClient(signer, owner, {
    key: 'fixture', secret: 'Zml4dHVyZQ==', passphrase: 'fixture',
  });
  assert.deepEqual(authorizations, ['/deployed', '/auth/api-keys', '/deployed']);
  assert.deepEqual(checks, [client.account.wallet, client.account.wallet]);
  assert.equal(client.account.walletType, sdk.WalletType.DEPOSIT_WALLET);
  assert.equal((await client.fetchOrderBook({ assetId: '123' })).assetId, '123');
  await assert.rejects(signing.createPolymarketSecureClient(signer, 'another-owner'), /signer changed/i);
});

test('order estimate, placement, open orders and account trades all use the same exchange asset', async () => {
  const submitted = [];
  const row = { id: 'order', assetId: '123', conditionId: condition, sizeMatched: '2', makerOrders: [] };
  const client = {
    account: { signer: owner, wallet: owner },
    estimateMarketPrice: async params => { submitted.push(params); return 0.5; },
    placeMarketOrder: async params => {
      submitted.push(params);
      return { ok: true, status: 'matched', orderId: 'order', makingAmount: '10', takingAmount: '20', tradeIds: ['fill'] };
    },
    waitForOrderFillSettlement: async () => {},
    fetchOrder: async () => row,
    listAccountTrades: () => ({ firstPage: async () => ({ items: [row] }) }),
  };
  const result = await api.placeBet(client, {
    tokenID: '123', price: 0.5, amount: 10, orderType: 'FOK', side: 'BUY',
  });
  assert.equal(result.status, 'filled');
  assert.equal(result.shares, 20);
  assert.deepEqual(submitted.map(p => p.assetId), ['123', '123']);
  assert.equal(submitted[1].maxSpend, 10);
  const order = await api.fetchOpenOrder(client, 'order');
  assert.equal(order.asset_id, '123');
  assert.equal(order.size_matched, '2');
  assert.equal((await api.fetchRecentAccountTrades(client))[0].tokenId, '123');
});

test('cancellation at placement is a definitive no-fill without a resting order', async () => {
  const client = {
    account: { signer: owner, wallet: owner },
    placeLimitOrder: async () => ({
      ok: false, code: sdk.OrderResponseErrorCode.CANCELED, message: 'Order canceled at placement',
    }),
  };
  const result = await api.placeBet(client, {
    tokenID: '123', price: 0.5, size: 10, orderType: 'GTC', side: 'SELL',
  });
  assert.equal(result.success, false);
  assert.equal(result.status, 'not_filled');
  assert.equal(result.code, 'canceled');
  assert.equal(result.orderID, undefined);
  assert.match(result.error, /cancelled/);
});

test('unknown and unlabeled combo activities remain visible without fabricating a market', async () => {
  const client = {
    async *listActivity() {
      yield { items: [
        { type: 'FUTURE_TYPE', timestamp: 123000 },
        { type: 'REDEEM', isCombo: true, amount: '5', title: undefined, slug: undefined },
      ] };
    },
  };
  const [unknown, combo] = await api.fetchActivity(client);
  assert.equal(unknown.type, 'FUTURE_TYPE');
  assert.equal(unknown.timestamp, 123);
  assert.equal(combo.title, 'Account activity');
  assert.equal(combo.slug, '');
  assert.equal(combo.usdcSize, 5);
});

const live = {
  wallet: owner, assetId: '101', conditionId: condition, currentSize: '4', avgPrice: '0.4',
  currentPrice: '0.5', currentValue: '2', unrealizedPnl: '0.4', percentPnl: '25', title: 'Live',
  outcome: 'Yes', outcomeIndex: 0, negativeRisk: false, status: 'OPEN', redeemable: false,
};
const won = {
  ...live, assetId: '102', conditionId: '0x' + 'b'.repeat(64), currentPrice: '1', currentValue: '4',
  unrealizedPnl: '2.4', percentPnl: '150', title: 'Won', status: 'REDEEMABLE', redeemable: true,
};
async function* walk(rows) {
  for (let i = 0; i < rows.length; i++) yield { items: rows[i], hasMore: i < rows.length - 1 };
}
function holdings(open, winners = []) {
  return api.fetchPortfolio({
    account: { wallet: owner },
    listPositions: ({ status }) => walk(status === 'OPEN' ? open : status === 'REDEEMABLE' ? winners : [[]]),
    listActivity: () => walk([[]]),
    fetchPortfolioValue: async () => ({ value: '6' }),
    fetchPublicProfile: async () => null,
    listAccountTrades: () => ({ firstPage: async () => ({ items: [] }) }),
  });
}

test('verified held union separates live and settled outcomes across walks before capping', async () => {
  for (const snapshot of [
    await holdings([[live, won]], [[won]]),
    await holdings([[won], [live, live]], [[won], [won]]),
    await holdings([[won, live]]),
  ]) {
    assert.equal(snapshot.positions.length, 2);
    assert.deepEqual(Array.from(snapshot.openOutcomes, p => p.asset), ['101']);
    assert.deepEqual(Array.from(snapshot.redeemablePositions, p => p.asset), ['102']);
    assert.equal(snapshot.summary.openValue, 2);
    assert.equal(snapshot.summary.readyToCollect, 4);
    assert.equal(snapshot.summary.cashOutNow, 6);
    assert.equal(snapshot.summary.openPositions, 1);
    assert.equal(snapshot.summary.collectibleCount, 1);
  }
  const opposite = { ...live, outcome: 'No', outcomeIndex: 1, assetId: '103', currentPrice: '0', currentValue: '0' };
  const dust = { ...won, currentValue: '0.009' };
  const both = await holdings([[live, opposite]], [[dust]]);
  assert.equal(both.positions.length, 3);
  assert.equal(both.openOutcomes.length, 2);
  assert.equal(both.openOutcomes[1].curPrice, 0);
  assert.equal(both.redeemablePositions.length, 0);
  assert.equal(both.summary.readyToCollect, 0);
  assert.equal((await holdings([[]])).summary.openValue, 0);
});

test('wrong wallets, mismatched states and invalid marks cannot supply a Wallet snapshot', async () => {
  for (const changed of [
    { wallet: '0x' + 'f'.repeat(40) }, { assetId: '' }, { conditionId: ' ' },
    { currentPrice: null }, { currentPrice: '0.5bad' }, { avgPrice: '2' },
    { currentValue: 'NaN' }, { currentValue: '-1' }, { currentSize: '0' },
    { redeemable: true }, { status: 'CLOSED' },
  ]) await assert.rejects(holdings([[{ ...live, ...changed }]]), /verify/);
  for (const changed of [
    { currentValue: '5' }, { conditionId: condition }, { currentSize: '5' },
    { status: 'OPEN', redeemable: false }, { outcomeIndex: 1 },
  ]) await assert.rejects(holdings([[{ ...won, ...changed }]], [[won]]), /verify/);
  await assert.rejects(holdings([[]], [[live]]), /verify/);
});

test('held walk covers hidden rows and respects the 20-page boundary', async () => {
  const opens = Array.from({ length: 106 }, (_, i) => ({ ...live, assetId: 'open' + i }));
  const winners = Array.from({ length: 61 }, (_, i) => ({ ...won, assetId: 'won' + i }));
  const snapshot = await holdings([opens], [winners]);
  assert.equal(snapshot.positions.length, 100);
  assert.equal(snapshot.openOutcomes.length, 100);
  assert.equal(snapshot.redeemablePositions.length, 50);
  assert.equal(snapshot.summary.openPositions, 106);
  assert.equal(snapshot.summary.openValue, 212);
  assert.equal(snapshot.summary.collectibleCount, 61);
  assert.equal(snapshot.summary.readyToCollect, 244);
  const partial = await holdings(opens.map(row => [row]));
  assert.equal(partial.summary.openPositions, 20);
  assert.equal(partial.summary.totalsPartial, true);
});
