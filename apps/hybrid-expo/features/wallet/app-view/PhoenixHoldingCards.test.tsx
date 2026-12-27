import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as summary from '@myboon/shared/wallet-summary';
import { fixture, protectedFixture, precision } from '../../perps/profile/fixtures';
import * as model from '../../perps/profile/model';
import * as draft from '../../perps/trade/draft';
import { tokens } from '../../../theme/tokens';
import { semantic } from '../../../theme/semantic';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
type Account = ReturnType<typeof fixture>;
const cache = new Map<string, string>();
async function harness(make: (key: string) => Account = fixture, fail = false) {
  let now = 100000,
    owner = 'A',
    session = 'one',
    active = true,
    hidden = false,
    epoch = 0,
    canMove = true;
  let read = async (key: string) => {
    if (fail) throw Error();
    return make(key);
  };
  let mark = 100,
    age = 0;
  let missing: string | undefined;
  let noPrecision = false;
  const paths: string[] = [],
    pushes: unknown[] = [],
    scroll: number[] = [],
    focused: number[] = [];
  const calls = { moves: 0, catalogs: 0 };
  const signals: AbortSignal[] = [];
  const listeners = new Set<(state: string) => void>();
  const intervals = new Set<() => void>(),
    timers = new Set<() => void>(),
    frames = new Set<() => void>();
  const state = {
    currentState: 'active',
    addEventListener: (_: string, f: (s: string) => void) => {
      listeners.add(f);
      return { remove: () => listeners.delete(f) };
    },
  };
  const native = {
    AppState: state,
    Modal: 'Modal',
    ScrollView: 'ScrollView',
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    StyleSheet: { create: (x: unknown) => x },
    useWindowDimensions: () => ({ width: 320, fontScale: 1.3 }),
    Platform: { OS: 'android' },
    findNodeHandle: (v: number) => v,
    AccessibilityInfo: { setAccessibilityFocus: (n: number) => focused.push(n) },
  };
  const modules: Record<string, unknown> = {
    react: React,
    'react-native': native,
    '@/theme': { tokens, semantic },
    'expo-router': { useRouter: () => ({ push: (v: unknown) => pushes.push(v) }) },
    '@react-navigation/native': { useNavigation: () => ({ isFocused: () => active }) },
    '@myboon/shared/wallet-summary': summary,
    '@/features/swap/swap.theme': { swapTheme: { positive: 'green', error: 'red', dim: 'muted' } },
    '@/components/TokenIcon': { TokenIcon: 'TokenIcon' },
    '@/features/perps/profile/model': model,
    './model': model,
    '@/features/perps/trade/draft': draft,
    './meteora-positions-view': {},
    '@/lib/format': {},
    '@/lib/api': {
      resolveApiBaseUrl: () => '',
      fetchWithTimeout: async (path: string, options: { signal: AbortSignal; method: string }) => {
        paths.push(path);
        signals.push(options.signal);
        assert.equal(options.method, 'GET');
        const value = await read(path.split('/').at(-1)!);
        return { ok: true, status: 200, json: () => value };
      },
    },
    '../discovery/useDiscovery': {
      requestCatalog: async () => {
        calls.catalogs++;
        return {
          catalogAsOfMs: now,
          markets: ['X', 'Y'].map((name) => ({
            marketId: 'phoenix:key' + name,
            venueSymbol: name,
            symbol: name + '-PERP',
            latestMark: mark,
            statsAsOfMs: now - age,
          })),
        };
      },
    },
    '../phoenix.api': {
      PHOENIX_API_PATH: '/perps/phoenix',
      fetchPhoenixMarket: async (route: string) => {
        const name = route.split('-')[0];
        if (name === missing) throw Error();
        await waitMarket?.();
        return {
          symbol: route,
          venueSymbol: name,
          metadata: { marketPubkey: 'key' + name },
          precision: noPrecision ? {} : precision,
        };
      },
    },
  };
  let waitMarket: (() => Promise<void>) | undefined;
  function load(name: string, path: string) {
    if (!cache.has(path))
      cache.set(
        path,
        ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
          compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.CommonJS,
            jsx: ts.JsxEmit.React,
          },
        }).outputText,
      );
    const exports = {};
    modules[name] = exports;
    runInNewContext(
      cache.get(path)!,
      {
        React,
        exports,
        AbortController,
        Date: { now: () => now },
        setTimeout: (f: () => void) => timers.add(f) && f,
        clearTimeout: (f: () => void) => timers.delete(f),
        setInterval: (f: () => void) => intervals.add(f) && f,
        clearInterval: (f: () => void) => intervals.delete(f),
        requestAnimationFrame: (f: () => void) => frames.add(f) && f,
        cancelAnimationFrame: (f: () => void) => frames.delete(f),
        require: (id: string) => {
          if (!(id in modules)) throw Error('Unexpected dependency ' + id);
          return modules[id];
        },
      },
      { filename: path },
    );
    return exports;
  }
  load('../discovery/model', '../../perps/discovery/model.ts');
  modules['./discovery/model'] = modules['../discovery/model'];
  load('../detail', '../../perps/detail.ts');
  load('@/features/perps/profile/reads', '../../perps/profile/reads.ts');
  load('@/features/perps/profile/ui', '../../perps/profile/ui.tsx');
  load('@/components/ui/RangeIndicator', '../../../components/ui/RangeIndicator/index.tsx');
  load('./HoldingCards', './HoldingCards.tsx');
  const { useWalletProfileLauncher } = load(
    '@/features/perps/profile/launcher',
    '../../perps/profile/launcher.ts',
  ) as typeof import('../../perps/profile/launcher');
  const { PhoenixHoldingCards } = load(
    './PhoenixHoldingCards',
    './PhoenixHoldingCards.tsx',
  ) as typeof import('./PhoenixHoldingCards');
  const scrollTo = (offset: number) => scroll.push(offset);
  function Wallet() {
    const profile = useWalletProfileLauncher({
      identity: owner + session,
      active,
      selected: true,
      blocked: false,
      hidden,
      offset: () => 125,
      scrollTo,
    });
    return hidden ? null : (
      <PhoenixHoldingCards
        solana={owner}
        active={active}
        session={session}
        epoch={epoch}
        profile={profile}
        canMove={canMove}
        move={() => calls.moves++}
        links={(count) => React.createElement('View', { ref: profile.positions, orderCount: count })}
      />
    );
  }
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<Wallet />, { createNodeMock: (el) => (el.type === 'Pressable' ? 55 : 42) });
  });
  const update = () => act(async () => tree.update(<Wallet />));
  const nodes = () => tree.root.findAllByType('Text' as never);
  const text = () =>
    nodes()
      .map((n) => n.children.join(''))
      .join('|');
  const card = (name: string) =>
    tree.root.find(
      (n) => String(n.type) === 'Pressable' && n.props.accessibilityLabel?.startsWith(name + '-PERP'),
    );
  const action = (label: string) => nodes().find((n) => n.children.join('') === label)!.parent!.props;
  const framesRun = () =>
    act(() => {
      for (const f of [...frames]) {
        frames.delete(f);
        f();
      }
    });
  return {
    tree,
    paths,
    signals,
    calls,
    pushes,
    scroll,
    focused,
    framesRun,
    text,
    nodes,
    card,
    action,
    update,
    count: () => tree.root.find((n) => String(n.type) === 'View' && 'orderCount' in n.props).props.orderCount,
    dots: () =>
      tree.root
        .findAll((n) => String(n.type) === 'View' && n.props.style?.[0]?.height === 13)
        .map((n) => n.props.style[1].left),
    press: async (label: string) =>
      act(async () => {
        action(label).onPress();
      }),
    open: async (name: string) =>
      act(async () => {
        card(name).props.onPress();
      }),
    refresh: async () => {
      epoch++;
      await update();
    },
    become: async (key: string) => {
      owner = key;
      await update();
    },
    replace: async () => {
      session += '!';
      await update();
    },
    hide: async (value: boolean) => {
      hidden = value;
      await update();
    },
    focus: async (value: boolean) => {
      active = value;
      await update();
    },
    background: async (value: boolean) =>
      act(async () => {
        state.currentState = value ? 'background' : 'active';
        for (const f of listeners) f(state.currentState);
      }),
    setMove: async (value: boolean) => {
      canMove = value;
      await update();
    },
    source: (fn: typeof read) => {
      read = fn;
    },
    market: (price: number, ageMs = 0, absent?: string, omit = false, wait?: () => Promise<void>) => {
      mark = price;
      age = ageMs;
      missing = absent;
      noPrecision = omit;
      waitMarket = wait;
    },
    advance: async (ms: number) =>
      act(async () => {
        now += ms;
        for (const f of [...intervals]) f();
      }),
    poll: async () =>
      act(async () => {
        for (const f of [...timers]) {
          timers.delete(f);
          f();
        }
      }),
    idle: () => {
      assert.equal(timers.size + intervals.size, 0);
    },
    end: () => act(() => tree.unmount()),
  };
}

test('single V2 read and one accessible rail per position, signed P&L matches Profile for both trigger families', async () => {
  for (const source of [fixture, protectedFixture]) {
    const h = await harness(source);
    assert.deepEqual(h.paths, ['/perps/phoenix/v2/accounts/A']);
    assert.equal(h.count(), 5);
    assert.match(
      h.card('Y').props.accessibilityLabel,
      /Y-PERP · Short.*Isolated 2.*\+\$10.00.*Mark \$100.*TP \$80.*SL \$110/,
    );
    assert.match(h.card('X').props.accessibilityLabel, /X-PERP · Long.*Cross.*\+\$15.00.*SL \$90.*TP \$120/);
    assert.equal(h.card('X').props.style[1].width, '100%');
    for (const [label, color] of [
      ['TP $80', 'green'],
      ['SL $110', 'red'],
      ['SL $90', 'red'],
      ['TP $120', 'green'],
    ]) {
      const nodes = h.nodes().filter((n) => n.children.join('') === label);
      assert.equal(nodes.length, 1);
      assert.equal(nodes[0].props.style[1].color, color);
    }
    assert.equal(h.dots().length, 2);
    assert.equal(
      h.tree.root.findAll((n) => n.props.accessibilityRole === 'summary' && n.props.accessible).length,
      0,
    );
    await h.open('Y');
    assert.match(h.text(), /Isolated 2 · 2 Y.*Entry \$105.*Est. liquidation \$125/);
    await h.update();
    assert.match(h.text(), /Manage in Profile/);
    h.market(120);
    await h.poll();
    assert.match(h.text(), /−\$30.00/);
    assert.deepEqual(h.dots(), ['100%', '100%']);
    await h.press('Done');
    h.framesRun();
    assert.deepEqual(h.focused, [55]);
    await h.open('X');
    act(() => h.tree.root.findByType('Modal' as never).props.onRequestClose());
    assert.doesNotMatch(h.text(), /Manage in Profile/);
    await h.open('Y');
    act(() => h.tree.root.findByProps({ accessibilityLabel: 'Dismiss' }).props.onPress());
    assert.doesNotMatch(h.text(), /Manage in Profile/);
    h.end();
    h.idle();
  }
});

test('verified market and guarded Profile visits retire old handlers and restore the Wallet offset', async () => {
  for (const market of [false, true]) {
    const h = await harness();
    await h.open('X');
    const launch = h.action(market ? 'View market ↗' : 'Manage in Profile ↗').onPress;
    act(() => {
      launch();
      launch();
    });
    assert.equal(h.pushes.length, 1);
    assert.deepEqual(
      JSON.parse(JSON.stringify(h.pushes[0])),
      market
        ? { pathname: '/markets/phoenix/[symbol]', params: { symbol: 'X-PERP', marketId: 'phoenix:keyX' } }
        : { pathname: '/markets/phoenix/profile', params: {} },
    );
    assert.doesNotMatch(h.text(), /Manage in Profile/);
    await h.focus(false);
    h.idle();
    await h.focus(true);
    h.framesRun();
    assert.deepEqual(h.scroll, [125]);
    assert.deepEqual(h.focused, [42]);
    act(() => launch());
    assert.equal(h.pushes.length, 1);
    assert.equal(h.paths.length, 2);
    h.end();
  }
});

test('cold failure and retry are independent from eligible Move and Profile access', async () => {
  const h = await harness(fixture, true);
  assert.match(h.text(), /Positions unavailable/);
  assert.equal(h.count(), undefined);
  await h.press('Move USDC');
  assert.equal(h.calls.moves, 1);
  await h.setMove(false);
  assert.equal(h.action('Move USDC').onPress, undefined);
  assert.equal(h.action('Move USDC').accessibilityState.disabled, true);
  h.source(async (owner) => fixture(owner));
  await h.press('Retry');
  assert.equal(h.count(), 5);
  assert.equal(h.paths.length, 2);
  assert.equal(h.action('Move USDC').onPress, undefined);
  await h.open('Y');
  await h.press('Manage in Profile ↗');
  assert.equal(h.pushes.length, 1);
  assert.equal(h.calls.moves, 1);
  h.end();
});

test('a stale summary retires the Move handler without interrupting the current Profile read', async () => {
  const h = await harness();
  const prior = h.action('Move USDC').onPress;
  await h.setMove(false);
  act(() => prior());
  assert.equal(h.calls.moves, 0);
  assert.equal(h.action('Move USDC').onPress, undefined);
  assert.equal(h.count(), 5);
  await h.setMove(true);
  await h.press('Move USDC');
  assert.equal(h.calls.moves, 1);
  assert.equal(h.paths.length, 1);
  h.end();
});

test('missing children never give a false empty state and only a confirmed account reports zero', async () => {
  const h = await harness();
  for (const status of ['unregistered', 'activation_required', 'restricted', 'ready'] as const) {
    h.source(async (owner) => ({ ...fixture(owner), accounts: undefined, status }));
    await h.refresh();
    assert.doesNotMatch(h.text(), /No open positions/);
    assert.equal(h.count(), undefined);
    if (status === 'restricted') assert.match(h.text(), /Trading restricted/);
    else if (status !== 'ready') assert.match(h.text(), /Finish setup in Profile/);
  }
  const a = fixture('A');
  a.status = 'restricted';
  h.source(async () => a);
  await h.refresh();
  await h.open('X');
  assert.doesNotMatch(h.text(), /Manage in Profile|View market/);
  a.status = 'ready';
  a.pending = { kind: 'setup', expiry: 42 };
  await h.refresh();
  assert.match(h.text(), /Account update pending/);
  assert.doesNotMatch(h.text(), /Manage in Profile/);
  a.pending = null;
  for (const child of a.accounts!) {
    child.positions = [];
    child.triggers = [];
  }
  await h.refresh();
  assert.match(h.text(), /No open positions/);
  assert.equal(h.count(), 1);
  a.accounts![1].orders[0].orders[0].status = 'closed';
  await h.refresh();
  assert.equal(h.count(), 0);
  h.end();
});

test('sequence and child isolate same-symbol positions and keep exits scoped across order changes', async () => {
  const a = protectedFixture('A');
  const [y, x] = a.accounts!;
  for (const g of [...x.positions, ...x.triggers, ...x.orders]) g.symbol = 'Y';
  const h = await harness(() => structuredClone(a));
  const cards = () =>
    h.tree.root.findAll(
      (n) => String(n.type) === 'Pressable' && n.props.accessibilityLabel?.startsWith('Y-PERP'),
    );
  assert.equal(cards().length, 2);
  assert.match(cards()[0].props.accessibilityLabel, /Isolated 2.*TP \$80.*SL \$110/);
  assert.match(cards()[1].props.accessibilityLabel, /Cross.*SL \$90.*TP \$120/);
  act(() => cards()[1].props.onPress());
  assert.match(h.text(), /Cross · 3 Y/);
  const old = h.action('Manage in Profile ↗').onPress;
  x.positions[0].positionSequenceNumber = '2';
  await h.refresh();
  assert.doesNotMatch(h.text(), /Manage in Profile/);
  act(() => old());
  assert.equal(h.pushes.length, 0);
  y.triggers[0].conditionalTakeProfitTriggers[0].trigger.triggerPriceTicks = '319';
  await h.refresh();
  assert.match(cards()[0].props.accessibilityLabel, /TP uncertain/);
  assert.equal(h.count(), undefined);
  for (const group of [y.triggers[0], y.positions[0]]) {
    group.conditionalTakeProfitTriggers[0].trigger.triggerPriceTicks = '320';
    group.conditionalTakeProfitTriggers[0].trigger.attachedOrderSequenceNumber = '1';
    group.conditionalStopLossTriggers[0].trigger.side = 'ask';
  }
  await h.refresh();
  assert.match(cards()[0].props.accessibilityLabel, /TP uncertain.*SL uncertain/);
  assert.equal(h.count(), 5);
  for (const group of [x.triggers[0], x.positions[0]]) {
    const exits = group.conditionalTakeProfitTriggers;
    exits.push({ ...exits[0], conditionalTakeProfitId: '8' });
  }
  await h.refresh();
  assert.match(cards()[1].props.accessibilityLabel, /TP uncertain/);
  assert.equal(h.count(), 6);
  h.end();
});

test('missing, equal, crossed and out-of-bounds triggers keep label order and safe geometry', async () => {
  const a = fixture('A');
  const [y, x] = a.accounts!;
  const set = (shortTp?: string, shortSl?: string) => {
    for (const g of [y.positions[0], y.triggers[0]]) {
      if (shortTp) g.takeProfitTriggers[0].trigger.triggerPriceTicks = shortTp;
      else g.takeProfitTriggers = [];
      if (shortSl) g.stopLossTriggers[0].trigger.triggerPriceTicks = shortSl;
      else g.stopLossTriggers = [];
    }
  };
  set('450', '440');
  const h = await harness(() => structuredClone(a));
  assert.match(h.card('Y').props.accessibilityLabel, /SL \$110.*TP \$112.5.*Range uncertain/);
  assert.equal(h.dots().length, 1);
  set('440', '440');
  await h.refresh();
  assert.match(h.card('Y').props.accessibilityLabel, /TP \$110.*SL \$110/);
  assert.equal(h.dots()[0], '50%');
  set('320');
  await h.refresh();
  assert.match(h.card('Y').props.accessibilityLabel, /TP \$80.*SL unset/);
  assert.equal(h.dots()[0], '50%');
  assert.equal(h.nodes().find((n) => n.children.join('') === 'SL unset')!.props.style[1].color, 'muted');
  set();
  await h.refresh();
  assert.match(h.card('Y').props.accessibilityLabel, /TP unset.*SL unset/);
  h.market(65);
  await h.poll();
  assert.deepEqual(h.dots(), ['50%', '0%']);
  x.positions[0].basePositionLots = '0';
  await h.refresh();
  assert.equal(h.dots().length, 1);
  assert.equal(h.count(), 3);
  h.end();
});

test('zero, stale, rejected, missing and unscaled inputs do not invent prices, P&L or market routes', async () => {
  const a = fixture('A');
  const h = await harness(() => structuredClone(a));
  h.market(95);
  await h.poll();
  assert.match(h.card('X').props.accessibilityLabel, /P&L \$0.00/);
  h.market(100, 31000);
  await h.poll();
  assert.match(h.text(), /Mark \$100 \(31s ago\)/);
  assert.doesNotMatch(h.text(), /\+\$/);
  assert.equal(h.dots().length, 0);
  for (const age of [120001, -1]) {
    h.market(100, age);
    await h.poll();
    assert.match(h.text(), /Mark unavailable/);
    assert.equal(h.dots().length, 0);
  }
  h.market(100, 0, undefined, true);
  await h.poll();
  assert.match(h.card('X').props.accessibilityLabel, /P&L —.*SL uncertain.*TP uncertain/);
  a.accounts![1].positions[0].basePositionUnits = '3.1234';
  a.accounts![1].positions[0].entryPriceUsd = '99';
  await h.refresh();
  assert.match(h.card('X').props.accessibilityLabel, /P&L \+\$3.1234/);
  h.market(100, 0, 'Y');
  await h.poll();
  await h.open('Y');
  assert.doesNotMatch(h.text(), /View market/);
  assert.match(h.card('X').props.accessibilityLabel, /P&L \+\$3.1234/);
  h.end();
});

test('renew before expiry, retire superseded reads and suppress stale controls until independent retry', async () => {
  const h = await harness();
  await h.open('Y');
  let late!: (a: Account) => void;
  h.source(
    () =>
      new Promise((resolve) => {
        late = resolve;
      }),
  );
  await h.advance(19999);
  assert.equal(h.paths.length, 1);
  await h.advance(1);
  assert.equal(h.paths.length, 2);
  assert.match(h.text(), /Manage in Profile/);
  assert.equal(h.count(), 5);
  const manage = h.action('Manage in Profile ↗').onPress;
  await h.advance(10000);
  assert.doesNotMatch(h.text(), /Manage in Profile|View market|\+\$/);
  assert.match(h.text(), /Positions may be stale/);
  assert.equal(h.dots().length, 0);
  assert.equal(h.count(), undefined);
  act(() => manage());
  assert.equal(h.pushes.length, 0);
  h.source(async () => {
    throw Error();
  });
  await h.refresh();
  assert.ok(h.signals[1].aborted);
  await act(async () => late(fixture('A')));
  assert.doesNotMatch(h.text(), /Manage in Profile|View market|\+\$/);
  await h.advance(30000);
  assert.equal(h.paths.length, 3);
  h.source(async () => fixture('A'));
  await h.press('Retry');
  assert.equal(h.count(), 5);
  assert.match(h.text(), /Manage in Profile/);
  h.end();
  h.idle();
});

test('owner, session, privacy, blur and background retire both transports and all private handlers', async () => {
  const h = await harness();
  await h.open('X');
  const old = h.action('Manage in Profile ↗').onPress;
  const pending: ((a: Account) => void)[] = [];
  h.source(() => new Promise((resolve) => pending.push(resolve)));
  await h.refresh();
  await h.become('B');
  await h.replace();
  assert.match(h.text(), /Loading positions/);
  assert.doesNotMatch(h.text(), /Isolated|Cross|Manage in Profile/);
  await act(async () => pending[2](fixture('B')));
  await act(async () => {
    pending[0](fixture('A'));
    pending[1]({ ...fixture('B'), status: 'restricted' });
  });
  assert.doesNotMatch(h.text(), /restricted/);
  assert.equal(h.count(), 5);
  act(() => old());
  assert.equal(h.pushes.length, 0);
  const waits: (() => void)[] = [];
  h.market(500, 0, undefined, false, () => new Promise((resolve) => waits.push(resolve)));
  await h.poll();
  await h.hide(true);
  h.idle();
  assert.equal(h.text(), '');
  h.source(async (key) => fixture(key));
  h.market(100);
  await h.hide(false);
  await act(async () => {
    for (const complete of waits) complete();
  });
  assert.match(h.text(), /Mark \$100/);
  assert.doesNotMatch(h.text(), /Mark \$500/);
  await h.background(true);
  h.idle();
  assert.equal(h.text(), '');
  const reads = h.paths.length,
    catalogs = h.calls.catalogs;
  await h.advance(60000);
  await h.poll();
  assert.equal(h.paths.length, reads);
  assert.equal(h.calls.catalogs, catalogs);
  await h.background(false);
  assert.equal(h.paths.length, reads + 1);
  await h.focus(false);
  h.idle();
  assert.equal(h.text(), '');
  await h.focus(true);
  assert.equal(h.paths.length, reads + 2);
  h.end();
  h.idle();
});

test('failed identity checks stay unavailable and do not request markets', async () => {
  for (const change of [
    (a: Account) => (a.authority = 'B'),
    (a: Account) => (a.traderPdaIndex = 9),
    (a: Account) => (a.slot = 3),
    (a: Account) => (a.accounts![0].subaccountIndex = 0),
    (a: Account) => (a.accounts![1].positions[0].positionSequenceNumber = ''),
  ]) {
    const h = await harness((key) => {
      const a = fixture(key);
      change(a);
      return a;
    });
    assert.match(h.text(), /Positions unavailable/);
    assert.equal(h.calls.catalogs, 0);
    assert.doesNotMatch(h.text(), /No open positions/);
    h.end();
  }
});

test('one catalog per manual refresh with no position cap', async () => {
  const a = fixture('A');
  const copy = a.accounts![1];
  for (let i = 3; i < 8; i++) {
    a.accounts!.push({ ...structuredClone(copy), subaccountIndex: i, mode: 'isolated' });
  }
  const h = await harness(() => structuredClone(a));
  assert.equal(h.dots().length, 7);
  assert.equal(h.calls.catalogs, 1);
  await h.refresh();
  assert.equal(h.calls.catalogs, 2);
  assert.equal(h.paths.length, 2);
  assert.equal(h.dots().length, 7);
  h.end();
});

test('contradictory position signs and zeroes reject the snapshot and allow a sound retry', async () => {
  for (const [lots, units] of [
    ['-200', '2'],
    ['-200', '0'],
    ['0', '-2'],
    ['200', '-2'],
  ]) {
    const a = fixture('A');
    Object.assign(a.accounts![0].positions[0], { basePositionLots: lots, basePositionUnits: units });
    a.accounts![1].positions[0].basePositionUnits = '0';
    const h = await harness(() => a);
    assert.match(h.text(), /Positions unavailable/);
    assert.doesNotMatch(h.text(), /No open positions|Long|Short/);
    assert.equal(h.calls.catalogs, 0);
    h.source(async (key) => {
      const valid = fixture(key);
      valid.accounts![0].positions[0].basePositionUnits = 'malformed';
      valid.accounts![1].positions[0].basePositionUnits = '3';
      return valid;
    });
    await h.press('Retry');
    assert.match(h.card('Y').props.accessibilityLabel, /Short.*\+\$10.00/);
    assert.match(h.card('X').props.accessibilityLabel, /Long.*\+\$15.00/);
    h.end();
  }
});

test('only verified whole-position exits can bound a position or enable editing', async () => {
  const a = protectedFixture('A');
  const y = a.accounts![0];
  const h = await harness(() => structuredClone(a));
  for (const fillableSizeLots of ['-1', 'abc', '0', undefined, '1.5', '5']) {
    for (const group of [y.positions[0], y.triggers[0]])
      Object.assign(group.conditionalTakeProfitTriggers[0].trigger, { usePercent: false, fillableSizeLots });
    await h.refresh();
    const card = h.card('Y').props.accessibilityLabel;
    assert.match(card, /TP uncertain/);
    assert.match(card, /SL \$110/);
  }
  y.triggers[0].conditionalTakeProfitTriggers[0].trigger.fillableSizeLots = '4';
  await h.refresh();
  assert.match(h.card('Y').props.accessibilityLabel, /TP uncertain/);
  for (const [maxSizeLots, filledSizeLots] of [
    ['3', '0'],
    ['5', '0'],
    ['5', '5'],
    ['5', '-1'],
    ['25', '2'],
  ]) {
    for (const group of [y.positions[0], y.triggers[0]]) {
      Object.assign(group.conditionalTakeProfitTriggers[0].trigger, {
        fillableSizeLots: '5',
        maxSizeLots,
        filledSizeLots,
      });
    }
    await h.refresh();
    assert.match(h.card('Y').props.accessibilityLabel, /TP uncertain/);
  }
  const markets = new Map([['Y', { precision } as model.Listing]]);
  for (const amount of ['5', '200']) {
    for (const group of [y.positions[0], y.triggers[0]]) {
      Object.assign(group.conditionalTakeProfitTriggers[0].trigger, {
        maxSizeLots: amount, fillableSizeLots: amount, filledSizeLots: '0',
      });
    }
    await h.refresh();
    const full = amount === '200';
    const position = model.rows([y], markets).positions[0];
    assert.equal(model.canEditPosition(position), full);
    assert.match(h.card('Y').props.accessibilityLabel, full ? /TP \$80/ : /TP uncertain/);
    assert.equal(h.count(), 5);
  }
  h.end();
});

test('zero remaining lots never contribute to the count, even before precision is available', async () => {
  const a = fixture('A');
  a.accounts![1].orders[0].orders[0].sizeRemainingLots = '0';
  const h = await harness(() => structuredClone(a));
  assert.equal(h.count(), 4);
  h.market(100, 0, undefined, true);
  await h.poll();
  assert.equal(h.count(), 4);
  a.accounts![1].orders[0].orders[0].sizeRemainingLots = '1';
  await h.refresh();
  assert.equal(h.count(), 5);
  h.end();
});
