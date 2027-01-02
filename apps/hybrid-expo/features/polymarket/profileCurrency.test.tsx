import assert from 'node:assert/strict';
import test from 'node:test';
import { URL as NodeURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { polymarketView } from '../wallet/app-view/polymarket-view.fixture';
import type { PortfolioData, PortfolioPosition } from './polymarket.api';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const KEY = 'predict-profile-currency-format';
const SIX_HOURS = 21600000;
type Currency = 'USD' | 'INR';
type Amount = number | null | undefined;
type ProfileMoney = {
  amount: (value: Amount) => string;
  signed: (value: Amount) => string;
};
type Settings = {
  currencyFormat: Currency;
  selectCurrencyFormat: (value: Currency) => void;
  openSettings: () => void;
  setSettingsView: (value: 'currency') => void;
  open: boolean;
  quickAmounts: number[];
  profileMoney?: ProfileMoney;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

type ResponseValue = { ok: boolean; json: () => Promise<unknown> };
function environment(initial: Currency = 'USD') {
  const store = new Map<string, string>([[KEY, initial]]);
  const reads: string[] = [];
  const requests: ReturnType<typeof deferred<ResponseValue>>[] = [];
  const urls: string[] = [];
  const timers = new Map<number, { at: number; period: number; fire: () => void }>();
  let sequence = 0;
  let now = 1800000000000;
  class Clock extends Date { static now() { return now; } }
  const schedule = (fire: () => void, ms: number, repeat: boolean) => {
    assert.ok(Number.isFinite(ms) && ms > 0);
    const id = ++sequence;
    timers.set(id, { at: now + ms, period: repeat ? ms : 0, fire });
    return id;
  };
  const storage = {
    getItem: async (key: string) => { reads.push(key); return store.get(key) ?? null; },
    setItem: async (key: string, value: string) => { store.set(key, value); },
  };
  const shortcuts = [5, 10, 25];
  const modules = new Map<string, unknown>([
    ['react', React],
    ['@react-native-async-storage/async-storage', { __esModule: true, default: storage }],
    ['@/features/polymarket/usePolymarketQuickAmounts', {
      usePolymarketQuickAmounts: () => ({ quickAmounts: shortcuts, setQuickAmounts: async () => {} }),
    }],
    ['@/features/polymarket/portfolio/profile-portfolio-state', {
      remainingOrderCost: () => { throw new Error('Unexpected order calculation'); },
    }],
  ]);
  const load = (file: string) => {
    const source = readFileSync(new NodeURL(file, import.meta.url), 'utf8');
    const js = ts.transpileModule(source, { fileName: file, compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
    } }).outputText;
    const exports: Record<string, unknown> = {};
    runInNewContext(js, {
      exports, module: { exports }, Date: Clock,
      require: (id: string) => {
        if (!modules.has(id)) throw new Error(`Unexpected import ${id}`);
        return modules.get(id);
      },
      fetch: (url: string) => {
        urls.push(url);
        const request = deferred<ResponseValue>();
        requests.push(request);
        return request.promise;
      },
      setInterval: (fn: () => void, ms: number) => schedule(fn, ms, true),
      setTimeout: (fn: () => void, ms: number) => schedule(fn, ms, false),
      clearInterval: (id: number) => timers.delete(id),
      clearTimeout: (id: number) => timers.delete(id),
    }, { filename: file });
    return exports;
  };
  const money = load('./formatPolymarketMoney.ts');
  modules.set('@/features/polymarket/formatPolymarketMoney', money);
  const format = load('../portfolio/polymarket/polymarket.format.ts');
  modules.set('@/features/portfolio/polymarket/polymarket.format', format);
  modules.set('./polymarket.format', format);
  const useSettings = load('../portfolio/polymarket/usePolymarketSettings.ts').usePolymarketSettings as
    (options: { privyDisconnect: () => Promise<void> }) => Settings;
  const disconnect = async () => {};
  let current!: Settings;
  let tree: ReactTestRenderer | undefined;
  const mount = async (child?: (settings: Settings) => React.ReactElement) => {
    function Probe() {
      current = useSettings({ privyDisconnect: disconnect });
      return child ? child(current) : null;
    }
    await act(async () => { tree = create(React.createElement(Probe)); });
    return tree!;
  };
  const close = async () => {
    await act(async () => { tree?.unmount(); });
    tree = undefined;
  };
  const select = async (currency: Currency) => {
    await act(async () => { current.openSettings(); });
    await act(async () => { current.setSettingsView('currency'); });
    assert.equal(current.open, true);
    await act(async () => { current.selectCurrencyFormat(currency); });
    assert.equal(current.open, false);
    assert.equal(current.currencyFormat, currency);
  };
  const display = () => {
    assert.ok(current.profileMoney, 'Mounted settings must expose the Profile display formatters');
    assert.equal(typeof current.profileMoney.amount, 'function');
    assert.equal(typeof current.profileMoney.signed, 'function');
    return current.profileMoney;
  };
  const answer = async (index: number, rate: unknown, ok = true, metadata: Record<string, unknown> = {}) => {
    assert.ok(requests[index], `Missing provider request ${index}`);
    assert.equal(urls[index], 'https://open.er-api.com/v6/latest/USD');
    await act(async () => {
      requests[index].resolve({ ok, json: async () => ({
        rates: { INR: rate }, result: 'success', base_code: 'USD',
        time_last_update_unix: Math.floor(now / 1000), time_next_update_unix: Math.floor(now / 1000) + 86400,
        ...metadata,
      }) });
    });
  };
  const fail = async (index: number) => {
    assert.ok(requests[index]);
    await act(async () => { requests[index].reject(new Error('Offline')); });
  };
  const advance = async (ms: number) => {
    const end = now + ms;
    let count = 0;
    while (true) {
      const next = [...timers.entries()].filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      assert.ok(++count < 100, 'Unexpected timer loop');
      const [id, timer] = next;
      now = timer.at;
      if (timer.period) timer.at += timer.period;
      else timers.delete(id);
      await act(async () => { timer.fire(); });
    }
    now = end;
  };
  return { mount, close, select, display, answer, fail, advance, store, reads, requests, timers,
    settings: () => current, storage, now: () => Math.floor(now / 1000) };
}

function native(text: string, amount: string) {
  assert.deepEqual(text.match(/[+\-]?\$[\d,.]+/g), [amount]);
  assert.match(text, /pUSD/);
}
function nativeOnly(text: string, amount: string) {
  native(text, amount);
  assert.doesNotMatch(text, /₹|\bINR\b/);
}
function equivalent(text: string, amount: string, rupees: string) {
  native(text, amount);
  assert.deepEqual(text.match(/[+\-]?₹[\d,.]+[KL]?/g), [rupees]);
}

test('Profile settings change live amounts in both directions and restore the saved denomination', async () => {
  const h = environment();
  try {
    await h.mount();
    assert.equal(h.settings().currencyFormat, 'USD');
    await h.answer(0, 80);
    const values = [8.75, 3.25, 5.5];
    const render = () => values.map(value => h.display().amount(value));
    const dollars = render();
    nativeOnly(dollars[0], '$8.75');
    nativeOnly(dollars[1], '$3.25');
    nativeOnly(dollars[2], '$5.50');
    await h.select('INR');
    assert.equal(h.store.get(KEY), 'INR');
    const converted = render();
    equivalent(converted[0], '$8.75', '₹700');
    equivalent(converted[1], '$3.25', '₹260');
    equivalent(converted[2], '$5.50', '₹440');
    await h.select('USD');
    assert.deepEqual(render(), dollars);
    assert.equal(h.store.get(KEY), 'USD');
    assert.equal(h.requests.length, 1);
    await h.close();
    await h.mount();
    assert.equal(h.settings().currencyFormat, 'USD');
    await h.answer(1, 80);
    assert.deepEqual(render(), dollars);
    await h.select('INR');
    await h.close();
    await h.mount();
    assert.equal(h.settings().currencyFormat, 'INR');
    assert.deepEqual(h.reads, [KEY, KEY, KEY]);
    nativeOnly(render()[0], '$8.75');
    await h.answer(2, 80);
    assert.deepEqual(render(), converted);
  } finally { await h.close(); }
});

test('Verified Profile equivalents preserve profit direction, exact zero and missing figures', async () => {
  const h = environment('INR');
  try {
    await h.mount();
    await h.answer(0, 80);
    const f = h.display();
    equivalent(f.amount(9.25), '$9.25', '₹740');
    equivalent(f.amount(2.125), '$2.12', '₹170');
    equivalent(f.amount(2.119), '$2.11', '₹170');
    equivalent(f.signed(-1.25), '-$1.25', '-₹100');
    equivalent(f.signed(0.75), '+$0.75', '+₹60');
    equivalent(f.amount(0), '$0.00', '₹0');
    equivalent(f.signed(0), '$0.00', '₹0');
    assert.doesNotMatch(f.signed(0), /[+\-]/);
    for (const missing of [null, undefined, NaN, Infinity, -Infinity]) {
      assert.equal(f.amount(missing), '--');
      assert.equal(f.signed(missing), '--');
    }
    await h.select('USD');
    nativeOnly(h.display().signed(-1.25), '-$1.25');
    assert.equal(h.display().signed(null), '--');
  } finally { await h.close(); }
});

test('Profile expires quotes, rejects failed and late reads and recovers from the next verified response', async () => {
  const h = environment('INR');
  const fallback = () => {
    nativeOnly(h.display().amount(2.5), '$2.50');
    nativeOnly(h.display().signed(-0.5), '-$0.50');
    assert.equal(h.settings().currencyFormat, 'INR');
  };
  try {
    await h.mount();
    fallback();
    await h.answer(0, null);
    fallback();
    await h.advance(SIX_HOURS);
    await h.answer(1, 80);
    equivalent(h.display().amount(2.5), '$2.50', '₹200');
    await h.advance(SIX_HOURS - 1);
    equivalent(h.display().amount(2.5), '$2.50', '₹200');
    await h.advance(1);
    fallback();
    await h.fail(2);
    fallback();
    for (const rate of [0, -82, Infinity, 'invalid']) {
      await h.advance(SIX_HOURS);
      await h.answer(h.requests.length - 1, rate);
      fallback();
    }
    await h.advance(SIX_HOURS);
    await h.answer(7, 82, false);
    fallback();
    await h.advance(SIX_HOURS);
    await h.advance(SIX_HOURS);
    await h.answer(9, 84);
    equivalent(h.display().amount(2.5), '$2.50', '₹210');
    await h.answer(8, 70);
    equivalent(h.display().signed(-0.5), '-$0.50', '-₹42');
    await h.advance(SIX_HOURS);
    fallback();
    await h.close();
    assert.equal(h.timers.size, 0);
    await h.mount();
    await h.answer(10, 100);
    fallback();
    await h.answer(11, 90);
    equivalent(h.display().amount(2.5), '$2.50', '₹225');
    assert.equal(h.store.get(KEY), 'INR');
  } finally { await h.close(); }
});

test('A delayed stored preference cannot replace a more recent user selection', async () => {
  const h = environment();
  const stored = deferred<string>();
  h.storage.getItem = async () => stored.promise;
  try {
    await h.mount();
    await h.select('USD');
    await act(async () => stored.resolve('INR'));
    assert.equal(h.settings().currencyFormat, 'USD');
  } finally { await h.close(); }
});

test('Profile respects provider freshness and recovers on receipt of a valid quote', async () => {
  const h = environment('INR');
  try {
    await h.mount();
    for (const invalid of [
      { result: 'error' }, { base_code: 'EUR' }, { time_last_update_unix: undefined },
      { time_next_update_unix: null }, { time_last_update_unix: h.now() + 10 * 86400 },
      { time_next_update_unix: h.now() - 1 }, { time_last_update_unix: h.now() - 86400 },
    ]) {
      await h.answer(h.requests.length - 1, 80, true, invalid);
      nativeOnly(h.display().amount(1), '$1.00');
      await h.advance(SIX_HOURS);
    }
    await h.answer(h.requests.length - 1, 80, true, { time_next_update_unix: h.now() + 5 });
    equivalent(h.display().amount(1), '$1.00', '₹80');
    await h.advance(5000);
    nativeOnly(h.display().amount(1), '$1.00');
    await h.answer(h.requests.length - 1, 90);
    equivalent(h.display().amount(1), '$1.00', '₹90');
  } finally { await h.close(); }
});

test('Changing Profile units leaves the live sale review and native position precision intact', async () => {
  const h = environment();
  const app = polymarketView(true, false, false, undefined, h.settings);
  const cash = 7.119375;
  const position: PortfolioPosition = {
    asset: '101', conditionId: 'one', proxyWallet: 'deposit', title: 'Live', outcome: 'Yes',
    outcomeIndex: 0, negativeRisk: false, avgPrice: 0.4, currentValue: 2, size: 4, curPrice: 0.5,
    cashPnl: 0.4, percentPnl: 25, icon: null, slug: 'live', eventSlug: '', endDate: null,
  };
  const winner = { ...position, asset: '102', conditionId: 'two', title: 'Won', currentValue: 4, curPrice: 1 };
  const original = { ...position };
  const portfolio: PortfolioData = {
    address: 'deposit', portfolioValue: 6, positions: [position, winner], openOutcomes: [position],
    redeemablePositions: [winner], activity: [], recentTrades: [], profile: null, closedPositions: [],
    summary: { openPositions: 1, totalPnl: 0, totalsPartial: false, totalPositionCount: 2,
      collectibleCount: 1, openValue: 2, readyToCollect: 4, cashOutNow: 6 },
  };
  app.data.readPositions = async () => portfolio;
  app.data.readCash = async () => ({ balance: cash });
  try {
    const tree = await h.mount(() => React.createElement(app.PolymarketAppView, {
      compact: false, suspended: false, evm: 'deposit', solana: 'solana',
    }));
    const text = () => tree.root.findAllByType('Text' as never).map(n => n.props.children).join('|');
    assert.match(text(), /\$1\.60/);
    assert.doesNotMatch(text(), /\$2\.00/);
    await h.answer(0, 80);
    nativeOnly(h.display().amount(portfolio.portfolioValue), '$6.00');
    const withdrawal = () => {
      const nodes = tree.root.findAllByType('Withdraw' as never);
      assert.equal(nodes.length, 1, 'Expected the actual withdrawal component boundary');
      assert.equal(nodes[0].props.cashBalance, 7.119375);
    };
    withdrawal();
    const button = tree.root.findAllByType('Pressable' as never).find(node =>
      /Cash out Live/.test(String(node.props.accessibilityLabel)) && typeof node.props.onPress === 'function');
    assert.ok(button, 'The live holding must offer an actionable sale review');
    act(() => { button.props.onPress(); });
    const review = () => tree.root.findByType(app.CashOutConfirmModal).props;
    assert.equal(review().visible, true);
    assert.deepEqual(review().position, original);
    const book = JSON.stringify(review().orderbook);
    assert.ok(review().orderbook);
    const shortcuts = [...h.settings().quickAmounts];
    const unchanged = () => {
      withdrawal();
      assert.match(text(), /\$1\.60/);
      assert.equal(review().visible, true);
      assert.deepEqual(review().position, original);
      assert.equal(JSON.stringify(review().orderbook), book);
      assert.deepEqual(app.data.quoted, ['101']);
      assert.deepEqual(position, original);
      assert.equal(portfolio.portfolioValue, 6);
      assert.equal(portfolio.summary.openValue, 2);
      assert.equal(portfolio.summary.readyToCollect, 4);
      assert.equal(portfolio.summary.cashOutNow, 6);
      assert.deepEqual(h.settings().quickAmounts, shortcuts);
      assert.deepEqual(app.operations, []);
    };
    unchanged();
    await h.select('INR');
    assert.equal(tree.root.findByType('Settings' as never).props.currencyFormat, 'INR');
    equivalent(h.display().amount(portfolio.portfolioValue), '$6.00', '₹480');
    equivalent(h.display().amount(cash), '$7.11', '₹570');
    unchanged();
    await h.advance(SIX_HOURS);
    nativeOnly(h.display().amount(cash), '$7.11');
    unchanged();
    await h.fail(1);
    nativeOnly(h.display().amount(cash), '$7.11');
    unchanged();
    await h.advance(SIX_HOURS);
    await h.answer(2, 90);
    equivalent(h.display().amount(cash), '$7.11', '₹641');
    equivalent(h.display().amount(portfolio.portfolioValue), '$6.00', '₹540');
    unchanged();
    await h.select('USD');
    assert.equal(tree.root.findByType('Settings' as never).props.currencyFormat, 'USD');
    nativeOnly(h.display().amount(portfolio.portfolioValue), '$6.00');
    nativeOnly(h.display().amount(cash), '$7.11');
    unchanged();
  } finally { await h.close(); }
});
test('Preview renders native cash, mark and signed P&L with current INR equivalents only', async () => {
  const h = environment();
  const app = polymarketView(true, false, true, undefined, h.settings);
  const position: PortfolioPosition = {
    asset: '101', conditionId: 'one', proxyWallet: 'deposit', title: 'Live', outcome: 'Yes',
    outcomeIndex: 0, negativeRisk: false, avgPrice: 0.75, currentValue: 2, size: 4, curPrice: 0.5,
    cashPnl: -1, percentPnl: -33, icon: null, slug: 'live', eventSlug: '', endDate: null,
  };
  app.data.orders = [];
  app.data.readPositions = async () => ({
    address: 'deposit', portfolioValue: 2, positions: [position], openOutcomes: [position],
    redeemablePositions: [], activity: [], recentTrades: [], profile: null, closedPositions: [],
    summary: { openPositions: 1, totalPnl: -1, totalsPartial: false, totalPositionCount: 1,
      collectibleCount: 0, openValue: 2, readyToCollect: 0, cashOutNow: 2 },
  });
  try {
    const tree = await h.mount(() => React.createElement(app.PolymarketAppView, {
      compact: false, suspended: false, evm: 'deposit', solana: 'solana',
    }));
    const amounts = () => tree.root.findAllByType('Text' as never).map(n => n.props.children);
    await h.answer(0, 80);
    assert.ok(amounts().includes('$5.00 pUSD'), amounts().join('|'));
    assert.doesNotMatch(amounts().join('|'), /₹/);
    await h.select('INR');
    for (const expected of ['$5.00 pUSD · ₹400', '$3.00 pUSD · ₹240', '-$1.00 pUSD · -₹80']) {
      assert.ok(amounts().includes(expected), amounts().join('|'));
    }
    assert.equal(amounts().filter(t => t === '$2.00 pUSD · ₹160').length, 2);
    await h.advance(SIX_HOURS);
    assert.doesNotMatch(amounts().join('|'), /₹/);
    await h.answer(1, 90);
    assert.ok(amounts().includes('$5.00 pUSD · ₹450'));
    await h.select('USD');
    assert.doesNotMatch(amounts().join('|'), /₹/);
    assert.deepEqual(app.operations, []);
  } finally { await h.close(); }
});
