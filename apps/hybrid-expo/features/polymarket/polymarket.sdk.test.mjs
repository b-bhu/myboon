import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import * as sdk from '@polymarket/client';
import * as actions from '@polymarket/client/actions';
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
  './catalog/search': {},
  './catalog/feed': {},
  './catalog/crypto': {},
  './catalog/reads': { fetchSportMarketDetail: async (sport, slug) => ({ slug, sport }) },
  './polymarket.signing': { POLYMARKET_BUILDER_CODE: '0x' + '0'.repeat(64) },
  './polymarket.errors': load('polymarket.errors'),
  './withdraw-impact': {},
  '@myboon/shared/wallet-summary': {},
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
