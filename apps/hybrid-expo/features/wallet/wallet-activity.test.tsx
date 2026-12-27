import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import type {
  WalletActivityEvent,
  WalletActivityPage,
  WalletHistorySource,
} from '@myboon/shared/wallet-summary';
import * as walletHistory from './wallet-history';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = (name: string) => {
  const Host = React.forwardRef<unknown, Record<string, unknown>>((props, ref) =>
    React.createElement(name, { ...props, ref }, props.children as React.ReactNode),
  );
  Host.displayName = `Stub${name}`;
  return Host;
};
const noon = new Date(2026, 11, 18, 12).getTime();
const now = new Date(noon - 3600000);
const FixtureDate = new Proxy(Date, {
  construct: (target, args) => Reflect.construct(target, args.length ? args : [noon]),
  get: (target, key) => (key === 'now' ? () => noon : Reflect.get(target, key)),
});
const day = (offset: number) => {
  const d = new Date(now);
  d.setDate(d.getDate() + offset);
  return d.toISOString();
};
const row = (id: string, at: string, tx: string): WalletActivityEvent => ({
  id,
  at,
  kind: 'swap',
  action: 'Swap',
  status: 'confirmed',
  tx,
  sources: ['Phoenix'],
  venue: 'Phoenix',
  trade: true,
  legs: [
    {
      assetKey: 'solana:native:So11111111111111111111111111111111111111112',
      deltaRaw: '-1250000000',
      decimals: 9,
    },
  ],
});
function compile(path: string) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  return ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
}
const activityCode = compile('./components/WalletActivity.tsx');
const readerCode = compile('./components/WalletRead.tsx');
const trayCode = compile('../../components/ui/ActionTray/index.tsx');
type FakePage = Partial<WalletActivityPage>;
type Read = (query: URLSearchParams) => FakePage | Promise<FakePage> | undefined;

function loadActivity(read?: Read, width = 390) {
  const requests: string[] = [];
  const trayProps: Record<string, unknown>[] = [];
  const focus: string[] = [];
  const eventsByAddress = new Map<string, WalletActivityEvent[]>();
  const native = {
    useWindowDimensions: () => ({ width, height: 800, fontScale: 2 }),
    Keyboard: { addListener: () => ({ remove() {} }) },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    findNodeHandle: (node: { label: string } | null) => node?.label,
    AccessibilityInfo: { setAccessibilityFocus: (label: string) => focus.push(label) },
    Animated: {
      View: host('TrayPanel'),
      Value: class { stopAnimation() {} },
      timing: () => ({ start() {}, stop() {} }),
    },
    StyleSheet: { create: (styles: unknown) => styles },
    Modal: host('Modal'),
    Pressable: host('Pressable'),
    ScrollView: host('ScrollView'),
    Text: host('Text'),
    TextInput: host('TextInput'),
    View: host('View'),
  };
  const theme = {
    swapTheme: {
      navy: '#031F2C',
      border: '#185A70',
      card: '#083D50',
      gold: '#FFD166',
      dim: '#9CB8C2',
      text: '#F5FAFC',
    },
  };
  const fetchWithTimeout = async (url: string) => {
    requests.push(url);
    const params = new URLSearchParams(url.split('?')[1]);
    const address = params.get('solana') ?? params.get('evm') ?? '';
    const source = params.get('source') as WalletHistorySource;
    const from = params.get('from')!;
    const to = params.get('to')!;
    const page: WalletActivityPage = {
      source,
      events: (eventsByAddress.get(address) ?? []).filter(
        (event) =>
          event.sources.some((name) => (name === 'Helius' ? 'spot' : name.toLowerCase()) === source) &&
          Date.parse(event.at) >= Date.parse(from) &&
          Date.parse(event.at) < Date.parse(to),
      ),
      coverage: 'complete',
      gaps: [],
      nextCursor: null,
      attribution: 'fixture',
      asOf: new Date(noon).toISOString(),
      from,
      to,
      ...(await read?.(params)),
    };
    return { ok: true, json: async () => page };
  };
  const vectorIcons = { __esModule: true, default: host('Icon') };
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': native,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@expo/vector-icons/MaterialIcons': vectorIcons,
    '@/features/swap/swap.theme': theme,
    'react-native-reanimated': { useReducedMotion: () => true },
    '@/theme': { tokens: { colors: { walletCore: '#031F2C' } } },
    '@/lib/api': { fetchWithTimeout, resolveApiBaseUrl: () => '' },
    '@/lib/api-client-session': { apiClientSessionHeaders: () => ({}) },
    '../wallet-history': {
      ...walletHistory,
      monthWindows: (month: Date) => walletHistory.monthWindows(month, noon),
    },
  };
  function run(code: string) {
    const exports: Record<string, unknown> = {};
    runInNewContext(code, {
      exports, React, URLSearchParams, AbortController, Date: FixtureDate,
      requestAnimationFrame: (run: () => void) => run(),
      require: (name: string) => mocks[name],
    });
    return exports;
  }
  const Tray = run(trayCode).ActionTray as React.ComponentType<Record<string, unknown>>;
  mocks['@/components/ui/ActionTray'] = {
    ActionTray: (props: Record<string, unknown>) => {
      trayProps.push(props);
      return React.createElement(Tray, props);
    },
  };
  mocks['./WalletRead'] = run(readerCode);
  const exports = run(activityCode);
  return {
    Component: exports.WalletActivity as React.ComponentType<{
      solana?: string | null;
      evm?: string | null;
      hidden: boolean;
      onClose: () => void;
    }>,
    requests,
    eventsByAddress,
    trayProps,
    focus,
  };
}
function textNodes(renderer: ReturnType<typeof create>) {
  return renderer.root
    .findAllByType('Text' as never)
    .map((node) => node.children.join(''))
    .join('|');
}

test('activity groups disclose independently, keeps modal back close and hides amounts', async () => {
  const { Component, eventsByAddress } = loadActivity();
  eventsByAddress.set('wallet-a', [
    row('today', now.toISOString(), 'same-signature'),
    row('yesterday', day(-1), 'other'),
  ]);
  let closed = 0;
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(Component, {
        solana: 'wallet-a',
        evm: null,
        hidden: true,
        onClose: () => {
          closed += 1;
        },
      }),
    );
  });
  const modal = renderer.root.findByType('Modal' as never);
  assert.equal(modal.props.visible, true);
  assert.equal(
    renderer.root.findByProps({ accessibilityViewIsModal: true }).props.accessibilityViewIsModal,
    true,
  );
  assert.match(textNodes(renderer), /•••• SOL/);
  assert.doesNotMatch(textNodes(renderer), /−1\.25/);
  const headings = renderer.root
    .findAllByType('Pressable' as never)
    .filter((node) =>
      node
        .findAllByType('Text' as never)
        .some((text) => ['Today', 'Yesterday'].includes(text.props.children as string)),
    );
  assert.equal(headings.length, 2);
  const yesterdayWasExpanded = headings[1].props.accessibilityState.expanded;
  await act(async () => {
    headings[0].props.onPress();
  });
  const after = renderer.root
    .findAllByType('Pressable' as never)
    .filter((node) =>
      node
        .findAllByType('Text' as never)
        .some((text) => ['Today', 'Yesterday'].includes(text.props.children as string)),
    );
  assert.equal(after[0].props.accessibilityState.expanded, false);
  assert.equal(after[1].props.accessibilityState.expanded, yesterdayWasExpanded);
  await act(async () => {
    modal.props.onRequestClose();
  });
  assert.equal(closed, 1);
});

test('account changes replace loaded activity and previous month can load beyond an empty current month', async () => {
  const { Component, requests, eventsByAddress } = loadActivity();
  eventsByAddress.set('wallet-a', []);
  eventsByAddress.set('wallet-b', [row('new-account-event', now.toISOString(), 'new-tx')]);
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(Component, { solana: 'wallet-a', evm: null, hidden: false, onClose: () => {} }),
    );
  });
  assert.match(textNodes(renderer), /No activity this month/);
  const previous = renderer.root.findByProps({ accessibilityLabel: 'Previous month' });
  await act(async () => {
    previous.props.onPress();
  });
  const older = requests
    .filter((url) => url.includes('wallet-a'))
    .map((url) => new URLSearchParams(url.split('?')[1]));
  const current = now;
  const monthStart = new Date(current.getFullYear(), current.getMonth() - 1, 1).getTime();
  const monthEnd = new Date(current.getFullYear(), current.getMonth(), 1).getTime();
  const ranges = [
    ...new Map(
      older.map((query) => [
        `${query.get('from')}|${query.get('to')}`,
        [Date.parse(query.get('from')!), Date.parse(query.get('to')!)] as const,
      ]),
    ).values(),
  ]
    .filter(([from, to]) => from >= monthStart && to <= monthEnd)
    .sort((a, b) => a[0] - b[0]);
  assert.ok(ranges.every(([from, to]) => to > from && to - from <= 30 * 86400000));
  assert.equal(ranges[0][0], monthStart);
  assert.equal(ranges.at(-1)![1], monthEnd);
  for (let index = 1; index < ranges.length; index += 1) assert.equal(ranges[index - 1][1], ranges[index][0]);
  await act(async () => {
    renderer.update(
      React.createElement(Component, { solana: 'wallet-b', evm: null, hidden: false, onClose: () => {} }),
    );
  });
  assert.match(textNodes(renderer), /Swap/);
  assert.doesNotMatch(textNodes(renderer), /No activity this month/);
});

test('same-signature confirmed fills remain separate while duplicate event IDs merge once', () => {
  const events = [
    row('fill-a', day(0), 'signature'),
    row('fill-b', day(0), 'signature'),
    row('fill-a', day(0), 'signature'),
  ];
  const groups = walletHistory.activityDays(events, 'Trades', '', false);
  assert.equal([...groups.values()].flat().length, 2);
});

test('receipt tray shows only verified event evidence, fee once, and back closes only receipt', async () => {
  const { Component, eventsByAddress, requests, trayProps } = loadActivity();
  const first = { ...row('fill-a', now.toISOString(), 'shared-signature'), executionId: 'action-a' };
  const second = {
    ...row('fill-b', new Date(now.getTime() - 60_000).toISOString(), 'shared-signature'),
    executionId: 'action-b',
  };
  const fee: WalletActivityEvent = {
    ...row('shared-signature:fee', now.toISOString(), 'shared-signature'),
    sources: ['Helius'],
    venue: 'Solana',
    kind: 'fee',
    action: 'Network fee',
    trade: false,
    legs: [{ assetKey: first.legs[0].assetKey, deltaRaw: '-5000', decimals: 9 }],
  };
  const venueOnly: WalletActivityEvent = {
    ...row('venue-only', now.toISOString(), ''),
    kind: 'unknown',
    action: 'Collateral adjustment',
    tx: undefined,
    executionId: undefined,
    legs: [],
  };
  const ambiguous: WalletActivityEvent = {
    ...row('ambiguous', now.toISOString(), 'uncertain'),
    status: 'ambiguous',
  };
  eventsByAddress.set('wallet-a', [first, second, fee, venueOnly, ambiguous]);
  let closed = 0;
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(Component, {
        solana: 'wallet-a',
        evm: null,
        hidden: false,
        onClose: () => {
          closed += 1;
        },
      }),
    );
  });
  const before = new Set(requests).size;
  const firstRow = renderer.root.findByProps({
    accessibilityLabel: `Swap · Phoenix · ${new Date(first.at).toLocaleString()}`,
  });
  await act(async () => {
    firstRow.props.onPress();
  });
  assert.equal(trayProps.at(-1)?.visible, true);
  const restoreFocusRef = trayProps.at(-1)?.restoreFocusRef;
  assert.ok(restoreFocusRef, 'receipt keeps a stable origin ref for focus restoration');
  assert.match(textNodes(renderer), /confirmed.*Phoenix/);
  assert.match(textNodes(renderer), /Network fee/);
  assert.match(textNodes(renderer), /Transaction/);
  assert.match(textNodes(renderer), /shared-signature/);
  assert.match(textNodes(renderer), /action-a/);
  assert.doesNotMatch(textNodes(renderer), /action-b|uncertain|USD/);
  assert.equal(new Set(requests).size, before, 'opening a receipt issues no transaction request');
  assert.ok(requests.every((request) => request.startsWith('/wallet/activity?')));
  await act(async () => {
    renderer.update(
      React.createElement(Component, {
        solana: 'wallet-a',
        evm: null,
        hidden: true,
        onClose: () => {
          closed += 1;
        },
      }),
    );
  });
  assert.doesNotMatch(textNodes(renderer), /shared-signature|action-a|−1\.25/);
  assert.match(textNodes(renderer), /•••• SOL/);
  const modal = renderer.root.findByType('Modal' as never);
  await act(async () => {
    modal.props.onRequestClose();
  });
  assert.equal(renderer.root.findAllByType('TrayPanel' as never).length, 0);
  assert.equal(
    trayProps.at(-1)?.restoreFocusRef,
    restoreFocusRef,
    'the tray retains the same focus ref while dismissing',
  );
  assert.equal(closed, 0, 'the Activity screen stays open after receipt back');
  await act(async () => {
    renderer.update(
      React.createElement(Component, {
        solana: 'wallet-a',
        evm: null,
        hidden: false,
        onClose: () => {
          closed += 1;
        },
      }),
    );
  });
  const secondRow = renderer.root.findByProps({
    accessibilityLabel: `Swap · Phoenix · ${new Date(second.at).toLocaleString()}`,
  });
  await act(async () => {
    secondRow.props.onPress();
  });
  assert.ok(renderer.root.findByType('TrayPanel' as never));
  assert.match(textNodes(renderer), /action-b/);
  await act(async () => {
    renderer.update(
      React.createElement(Component, {
        solana: 'wallet-b',
        evm: null,
        hidden: false,
        onClose: () => {
          closed += 1;
        },
      }),
    );
  });
  assert.equal(renderer.root.findAllByType('TrayPanel' as never).length, 0);
  await act(async () => {
    renderer.root.findByType('Modal' as never).props.onRequestClose();
  });
  assert.equal(closed, 1, 'account change clears receipt and subsequent back closes Activity');
  assert.doesNotMatch(textNodes(renderer), /action-b/);
});

test('Home history action is beside notifications and uses a visible icon on the dark Wallet header', () => {
  const source = readFileSync(new URL('../home/HomeScreen.tsx', import.meta.url), 'utf8');
  assert.match(
    source,
    /accessibilityLabel="Wallet activity"[\s\S]*?name="history" size=\{20\} color=\{semantic\.text\.primary\}/,
  );
  assert.match(source, /name="history"[\s\S]*?name="notifications-none"/);
  assert.match(source, /WalletActivity solana=\{walletAddress\} evm=\{summaryEvm\} hidden=\{hidden\}/);
});

function transfer(id: string, offset: number, deltaRaw: string): WalletActivityEvent {
  const event = row(id, day(offset), 'synthetic-' + id);
  return {
    ...event,
    kind: 'transfer',
    action: 'Transfer',
    trade: false,
    sources: ['spot'],
    venue: 'Solana',
    executionId: 'execution-' + id,
    legs: [{ ...event.legs[0], deltaRaw }],
  };
}
const firstTransfer = transfer('alpha', -1, '2345678901');
const secondTransfer = transfer('beta', -2, '-1234567890');

async function mountActivity(events: WalletActivityEvent[], read?: Read, width?: number) {
  const { Component, requests, eventsByAddress, focus } = loadActivity(read, width);
  eventsByAddress.set('wallet-a', events);
  const scrolls: number[] = [];
  const screen = (solana: string, hidden = false) =>
    React.createElement(Component, { solana, hidden, onClose: () => {} });
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(screen('wallet-a'), {
      createNodeMock: (element) => element.type === 'ScrollView'
        ? { scrollTo: (options: { y: number }) => scrolls.push(options.y) }
        : { label: (element.props as { accessibilityLabel?: string }).accessibilityLabel },
    });
  });
  const buttons = () => renderer.root.findAllByType('Pressable' as never);
  const button = (label: string) => {
    const match = buttons().find(
      (b) => b.props.accessibilityLabel === label ||
        b.findAllByType('Text' as never).some((t) => t.props.children === label),
    );
    assert.ok(match, 'Missing control ' + label);
    return match.props;
  };
  const input = () => renderer.root.findByType('TextInput' as never).props;
  return {
    requests, eventsByAddress, scrolls, focus,
    panel: () => renderer.root.findAllByType('TrayPanel' as never)[0],
    receipt: () => renderer.root.findByType('TrayPanel' as never)
      .findAllByType('Text' as never).map((node) => node.children.join('')).join('|'),
    background: () => renderer.root.findAllByType('ScrollView' as never)[0].props,
    text: () => textNodes(renderer),
    button,
    input,
    spoken: () => buttons().map((b) => b.props.accessibilityLabel).join('|'),
    transfers: () => buttons().filter((b) => b.props.accessibilityLabel?.startsWith('Transfer · Solana')).length,
    press: (label: string) => act(async () => { button(label).onPress(); }),
    search: (text: string) => act(async () => { input().onChangeText(text); }),
    back: () => act(async () => { renderer.root.findByType('Modal' as never).props.onRequestClose(); }),
    drag: () => renderer.root.findAllByType('View' as never).find((v) => v.props.onResponderGrant)!.props,
    update: (address: string, hidden = false) => act(async () => { renderer.update(screen(address, hidden)); }),
  };
}

test('search reveals matches, preserves independent disclosure through Back and masks private matches', async () => {
  const ui = await mountActivity([firstTransfer, secondTransfer, row('swap', day(0), 'swap-only')]);
  await ui.press('Transfers');
  await ui.press('Search activity');
  assert.equal(ui.button('Search activity').accessibilityState.expanded, true);
  const month = now.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  for (const term of ['sol', 'sol transfer', 'TRANSFER  sol', month.split(' ')[0], month]) {
    await ui.search(term);
    assert.equal(ui.transfers(), 2, term);
  }
  await ui.search('sol');
  await ui.press('Yesterday');
  const scrollCount = ui.scrolls.length;
  await ui.press('Transfers');
  await ui.search(' SOL  ');
  assert.equal(ui.transfers(), 1);
  assert.equal(ui.button('Yesterday').accessibilityState.expanded, false);
  assert.equal(ui.button(new Date(secondTransfer.at).toDateString()).accessibilityState.expanded, true);
  await ui.press(`Transfer · Solana · ${new Date(secondTransfer.at).toLocaleString()}`);
  await ui.back();
  assert.equal(ui.scrolls.length, scrollCount);
  assert.equal(ui.button('Yesterday').accessibilityState.expanded, false);
  await ui.search('sol transfer');
  assert.deepEqual(ui.scrolls.slice(scrollCount), [0]);
  assert.equal(ui.transfers(), 2);
  assert.equal(ui.button('Yesterday').accessibilityState.expanded, true);
  await ui.press('Yesterday');
  await ui.press('All');
  assert.equal(ui.transfers(), 2);
  await ui.press('Transfers');
  await ui.search('synthetic-alpha');
  assert.equal(ui.transfers(), 1);
  await ui.update('wallet-a', true);
  for (const term of ['synthetic-alpha', 'execution-beta', '+2.345678901']) {
    await ui.search(term);
    assert.equal(ui.transfers(), 0);
    assert.match(ui.text(), /No matching loaded records/);
    assert.doesNotMatch(ui.text(), /Yesterday/);
  }
  await ui.press('Search activity');
  assert.equal(ui.button('Transfers').accessibilityState.selected, true);
  assert.equal(ui.transfers(), 2);
  assert.doesNotMatch(ui.text() + ui.spoken(), /synthetic-|execution-|2\.345678901|1\.23456789|Swap/);
  assert.equal(ui.requests.length, 4);
});

function pendingPage() {
  let resolve!: (page: FakePage) => void;
  const promise = new Promise<FakePage>((done) => { resolve = done; });
  return { promise, resolve };
}

const removal: WalletActivityEvent = {
  ...row('remove', day(-1), 'same-signature'),
  kind: 'unknown', trade: false, action: 'Liquidity · remove', executionId: 'remove-position',
  sources: ['meteora'], venue: 'meteora',
};
const claim: WalletActivityEvent = {
  ...removal, id: 'claim', action: 'Claim LP fees', executionId: 'claim-position', legs: [],
};
const charge: WalletActivityEvent = {
  id: 'same-signature:fee', tx: removal.tx, at: removal.at, status: 'confirmed', kind: 'fee',
  venue: 'Solana', sources: ['Helius'], legs: [{ ...removal.legs[0], deltaRaw: '-5000' }],
};
const label = (event: WalletActivityEvent) =>
  `${event.action ?? 'Network fee'} · ${event.venue} · ${new Date(event.at).toLocaleString()}`;

test('late filtered-out fees update the selected LP action in place, with private updates masked', async () => {
  for (const hide of [false, true]) {
    const late = pendingPage();
    const ui = await mountActivity([removal, claim], (q) => q.get('source') === 'spot' ? late.promise : undefined);
    await ui.press('Search activity');
    await ui.search('meteora');
    await ui.press(label(removal));
    assert.match(ui.receipt(), /Changes\|−1\.25 SOL.*remove-position.*History may be incomplete/);
    assert.doesNotMatch(ui.receipt(), /Network fee|claim-position/);
    assert.equal(ui.background().importantForAccessibility, 'no-hide-descendants');
    if (hide) await ui.update('wallet-a', true);
    await act(async () => { late.resolve({ events: [charge, { ...charge }] }); });
    if (hide) {
      assert.match(ui.receipt(), /Changes\|•••• SOL\|Network fee\|•••• SOL\|Transaction\|••••\|Event\|••••/);
      assert.doesNotMatch(ui.text() + ui.spoken(), /1\.25|0\.000005|same-signature|remove-position/);
      assert.equal(ui.panel().findAllByProps({ selectable: true }).length, 0);
      await ui.update('wallet-a');
    }
    assert.match(ui.receipt(), /Changes\|−1\.25 SOL\|Network fee\|−0\.000005 SOL\|Transaction\|same-signature/);
    assert.doesNotMatch(ui.receipt(), /History may be incomplete|claim-position/);
    assert.deepEqual(ui.panel().findAllByType('Text' as never).filter((t) => t.props.selectable)
      .map((t) => t.children.join('')), ['same-signature', 'remove-position']);
    await ui.press('Done');
    assert.equal(ui.focus.at(-1), label(removal));
    assert.equal(ui.background().accessibilityElementsHidden, false);
    assert.equal(ui.input().value, 'meteora');
    await ui.press(label(claim));
    assert.match(ui.receipt(), /Exact changes unavailable\|Network fee\|−0\.000005 SOL.*claim-position/);
    assert.doesNotMatch(ui.receipt(), /remove-position|1\.25 SOL/);
    await ui.press('Close'); // backdrop is the first close control in the native tray
    assert.equal(ui.focus.at(-1), label(claim));
    await ui.search('');
    await ui.press(label(charge));
    assert.equal(ui.receipt().split('−0.000005 SOL').length, 2);
    assert.doesNotMatch(ui.receipt(), /\|Network fee\|/);
    await ui.back();
    assert.equal(ui.focus.at(-1), label(charge));
    assert.equal(ui.requests.length, 4);
  }
});

test('overlapping charges stay suppressed through replay until restart, in either arrival order', async () => {
  const other = { ...charge, legs: [{ ...charge.legs[0], deltaRaw: '-9000' }] };
  for (const [first, second] of [[charge, other], [other, charge]]) {
    const late = pendingPage();
    let attempts = 0;
    const ui = await mountActivity([removal], (q) => {
      if (q.get('source') !== 'spot') return;
      attempts++;
      if (attempts === 1) return { events: [first], coverage: 'partial', nextCursor: 'second' };
      if (attempts === 2) return late.promise;
      if (attempts === 3) return { events: [first], coverage: 'partial', nextCursor: 'expired' };
      if (attempts === 4) throw new Error('CURSOR_EXPIRED');
      return { events: [charge] };
    });
    await ui.press('Load more');
    await ui.press(label(removal));
    assert.match(ui.receipt(), /Network fee\|−0\.00000[59] SOL.*History may be incomplete/);
    await act(async () => { late.resolve({ events: [second], coverage: 'partial', nextCursor: 'replay' }); });
    assert.match(ui.receipt(), /Network fee unavailable/);
    assert.doesNotMatch(ui.text(), /0\.00000[59] SOL/);
    await ui.press('Done');
    await ui.press('Load more');
    await ui.press('Load more');
    await ui.press(label(removal));
    assert.match(ui.receipt(), /Network fee unavailable.*History may be incomplete/);
    assert.doesNotMatch(ui.receipt(), /0\.00000[59] SOL/);
    await ui.back();
    await ui.press('Restart history');
    await ui.press(label(removal));
    assert.match(ui.receipt(), /Network fee\|−0\.000005 SOL/);
    assert.doesNotMatch(ui.receipt(), /History may be incomplete/);
  }
});

test('failed spot reads, explicit gaps, retry and loss of confirmation keep only verified detail', async () => {
  let attempts = 0;
  const late = pendingPage();
  const ui = await mountActivity([removal], (q) => {
    if (q.get('source') === 'meteora') {
      return q.has('cursor') ? late.promise : { coverage: 'partial', nextCursor: 'more' };
    }
    if (q.get('source') !== 'spot') return;
    if (++attempts === 1) throw new Error('offline');
    if (attempts === 2) return { coverage: 'partial', gaps: ['Network fee unavailable'] };
    return { events: [charge] };
  });
  await ui.press(label(removal));
  assert.match(ui.receipt(), /−1\.25 SOL.*History may be incomplete/);
  assert.doesNotMatch(ui.receipt(), /Network fee/);
  await ui.back();
  await ui.press('Retry');
  await ui.press(label(removal));
  assert.match(ui.receipt(), /Network fee unavailable/);
  await ui.back();
  await ui.press('Retry');
  await ui.press('Load more');
  await ui.press(label(removal));
  assert.match(ui.receipt(), /−1\.25 SOL.*−0\.000005 SOL.*History may be incomplete/);
  await act(async () => { late.resolve({ events: [{ ...removal, status: 'unverified' }] }); });
  assert.equal(ui.panel(), undefined);
  assert.doesNotMatch(ui.text(), /remove-position|−1\.25 SOL/);
});

test('retry replaces only the refreshed cursor without retaining removed charges or rows', async () => {
  const send = { ...firstTransfer, tx: charge.tx, sources: ['Helius'] };
  for (const result of ['covered', 'gap', 'removed', 'failed']) {
    const late = pendingPage();
    let attempts = 0;
    const ui = await mountActivity([], (q) => {
      if (q.get('source') !== 'spot') return;
      if (++attempts === 1) return { coverage: 'partial', nextCursor: 'older', events: [secondTransfer] };
      if (attempts === 2) return { coverage: 'partial', gaps: ['Trade labels unavailable'], events: [send, charge] };
      return late.promise;
    });
    await ui.press('Load more');
    await ui.press('Retry');
    await ui.press(label(send));
    assert.match(ui.receipt(), /−0\.000005 SOL.*History may be incomplete/);
    await act(async () => {
      late.resolve({
        coverage: result === 'failed' ? 'unavailable' : result === 'gap' ? 'partial' : 'complete',
        gaps: result === 'gap' ? ['Network fee unavailable'] : [],
        events: result === 'removed' || result === 'failed' ? [] : [send],
      });
    });
    assert.match(ui.text(), /−1\.23456789 SOL/, 'preserves the previous cursor');
    if (result === 'failed') {
      assert.match(ui.receipt(), /−0\.000005 SOL.*History may be incomplete/);
      continue;
    }
    assert.doesNotMatch(ui.text(), /−0\.000005 SOL/);
    if (result === 'removed') {
      assert.equal(ui.panel(), undefined);
      assert.equal(ui.focus.length, 0);
    } else if (result === 'gap') {
      assert.match(ui.receipt(), /Network fee unavailable.*History may be incomplete/);
    } else {
      assert.doesNotMatch(ui.receipt(), /Network fee|History may be incomplete/);
    }
  }
});

test('a conflicting standalone fee dismisses without restoring focus to its removed row', async () => {
  const late = pendingPage();
  const ui = await mountActivity([], (q) => {
    if (q.get('source') !== 'spot') return;
    if (q.has('cursor')) return late.promise;
    return { coverage: 'partial', nextCursor: 'more', events: [charge] };
  });
  await ui.press('Load more');
  await ui.press(label(charge));
  assert.match(ui.receipt(), /−0\.000005 SOL/);
  await act(async () => {
    late.resolve({ events: [{ ...charge, legs: [{ ...charge.legs[0], deltaRaw: '-9000' }] }] });
  });
  assert.equal(ui.panel(), undefined);
  assert.equal(ui.focus.length, 0);
  assert.doesNotMatch(ui.text(), /0\.00000[59] SOL/);
});

test('privacy can hide the origin row without dismissing the masked receipt or focusing a stale row', async () => {
  const ui = await mountActivity([firstTransfer]);
  await ui.press('Search activity');
  await ui.search('synthetic-alpha');
  await ui.press(label(firstTransfer));
  await ui.update('wallet-a', true);
  assert.equal(ui.transfers(), 0);
  assert.match(ui.receipt(), /Transaction\|••••/);
  await ui.back();
  assert.equal(ui.focus.length, 0);
});

test('a later cursor cannot resolve an earlier fee gap, a fresh read can', async () => {
  let attempts = 0;
  const ui = await mountActivity([removal], (q) => {
    if (q.get('source') !== 'spot') return;
    if (++attempts === 1) return { coverage: 'partial', nextCursor: 'more', gaps: ['Network fee unavailable'] };
    return { events: attempts === 2 ? [] : [charge] };
  });
  await ui.press('Load more');
  await ui.press(label(removal));
  assert.match(ui.receipt(), /Network fee unavailable.*History may be incomplete/);
  await ui.back();
  assert.match(ui.text(), /Network fee unavailable/);
  await ui.press('Restart history');
  await ui.press(label(removal));
  assert.match(ui.receipt(), /Network fee\|−0\.000005 SOL/);
  assert.doesNotMatch(ui.receipt(), /History may be incomplete|Network fee unavailable/);
});

test('source restart removes selection, and a prior month response cannot repopulate a receipt', async () => {
  const late = pendingPage();
  const ui = await mountActivity([firstTransfer], (q) => {
    if (q.get('source') === 'meteora' && q.get('to') === new Date(noon).toISOString()) return late.promise;
    if (q.get('source') !== 'spot') return;
    if (q.has('cursor')) throw new Error('CURSOR_EXPIRED');
    return { coverage: 'partial', nextCursor: 'more' };
  });
  await ui.press('Load more');
  await ui.press(label(firstTransfer));
  assert.match(ui.receipt(), /History may be incomplete/);
  await ui.press('Restart history');
  assert.equal(ui.panel(), undefined);
  await ui.press(label(firstTransfer));
  await ui.press('Previous month');
  await act(async () => { late.resolve({ events: [removal] }); });
  assert.equal(ui.panel(), undefined);
  assert.doesNotMatch(ui.text(), /Liquidity|synthetic-alpha/);
});

test('distinct Move legs keep exact changes and readable compact tray gutters at both widths', async () => {
  const send = { ...firstTransfer, action: 'Sent SOL', tx: 'sent-' + 'x'.repeat(88),
    legs: [{ ...firstTransfer.legs[0], deltaRaw: '-100000000000000000001' }] };
  const receive = { ...secondTransfer, action: 'Received', legs: [
    { ...secondTransfer.legs[0], assetKey: 'solana:spl:unknown-1', deltaRaw: '1' },
    { ...secondTransfer.legs[0], assetKey: 'solana:spl:unknown-2', deltaRaw: 'invalid' },
  ] };
  const fee = { ...charge, tx: send.tx, id: send.tx + ':fee' };
  for (const width of [320, 390]) {
    const ui = await mountActivity([send, receive, fee], undefined, width);
    await ui.press('Transfers');
    await ui.press(label(send));
    assert.match(ui.receipt(), /−100000000000\.000000001 SOL.*−0\.000005 SOL/);
    assert.ok(ui.receipt().includes(send.tx));
    assert.doesNotMatch(ui.receipt(), /synthetic-beta|unknown-/);
    const panel = ui.panel();
    const header = panel.findAllByType('View' as never).find((v) => v.props.style?.paddingHorizontal);
    const scroll = panel.findByType('ScrollView' as never);
    const body = scroll.findAllByType('View' as never)[0];
    assert.ok(header && header.props.style.paddingHorizontal > 0);
    assert.equal(Object.assign({}, ...body.props.style).paddingHorizontal, header.props.style.paddingHorizontal);
    assert.ok(body.findAllByType('Text' as never).some((t) => t.props.children === 'Done'));
    assert.ok(body.findAllByType('Text' as never).every((t) => !t.props.numberOfLines));
    await ui.back();
    await ui.press(label(receive));
    assert.match(ui.receipt(), /\+0\.000000001 unknown-1\n— unknown-2/);
    assert.doesNotMatch(ui.receipt(), /Network fee|sent-|100000000000/);
  }
});

test('month preview stays local, cancel preserves disclosure, release and arrows commit scoped results', async () => {
  const late = pendingPage();
  const november = transfer('nov', -30, '4000000000');
  const ui = await mountActivity([firstTransfer, november], (q) =>
    q.get('source') === 'meteora' && q.get('to') === new Date(noon).toISOString() ? late.promise : undefined,
  );
  await ui.press('Transfers');
  await ui.press('Search activity');
  await ui.search('sol transfer');
  await ui.press('Yesterday');
  const swipe = () => {
    ui.drag().onResponderGrant({ nativeEvent: { pageX: 20 } });
    ui.drag().onResponderMove({ nativeEvent: { pageX: 70 } });
  };
  await act(async () => { swipe(); });
  assert.ok(ui.text().includes(new Date(november.at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })));
  assert.equal(ui.button('Yesterday').accessibilityState.expanded, false);
  assert.doesNotMatch(ui.text(), /\+4 SOL/);
  await act(async () => { ui.drag().onResponderTerminate(); });
  assert.equal(ui.button('Yesterday').accessibilityState.expanded, false);
  assert.equal(ui.requests.length, 4);
  await act(async () => {
    swipe();
    ui.drag().onResponderRelease();
  });
  assert.match(ui.text(), /\+4 SOL/);
  await act(async () => { late.resolve({ events: [secondTransfer] }); });
  assert.equal(ui.transfers(), 1);
  assert.equal(ui.input().value, 'sol transfer');
  assert.equal(ui.button('Transfers').accessibilityState.selected, true);
  const prior = ui.requests.slice(4);
  await ui.press('Next month');
  assert.equal(ui.button('Yesterday').accessibilityState.expanded, true);
  assert.match(ui.text(), /\+2\.345678901 SOL/);
  assert.deepEqual(ui.requests.slice(-4), ui.requests.slice(0, 4));
  await ui.press('Previous month');
  assert.deepEqual(ui.requests.slice(4 + prior.length + 4), prior);
});

test('partial pages honor current filters, merge duplicates, and preserve collapsed counts', async () => {
  const next = pendingPage();
  const another = transfer('gamma', -1, '-3500000000');
  const ui = await mountActivity([firstTransfer], (q) => {
    if (q.get('source') !== 'spot') return;
    if (q.has('cursor')) return next.promise;
    return { coverage: 'partial', nextCursor: 'older', gaps: ['older records missing'] };
  });
  await ui.press('Search activity');
  await ui.search('unmatched');
  assert.match(ui.text(), /History may be incomplete.*older records missing/s);
  await ui.press('Load more');
  await ui.search('sol transfer');
  await ui.press('Yesterday');
  await act(async () => {
    next.resolve({ events: [firstTransfer, another, secondTransfer, row('extra', day(0), 'other')] });
  });
  assert.equal(ui.button('Yesterday').accessibilityState.expanded, false);
  assert.match(ui.text(), /Yesterday\|2 ⌄/);
  assert.equal(ui.transfers(), 1);
  assert.doesNotMatch(ui.text(), /Swap|History may be incomplete/);
  await ui.press('Yesterday');
  assert.equal(ui.transfers(), 3);
  assert.equal(ui.requests.length, 5);
  assert.match(ui.requests[4], /source=spot.*cursor=older/);
});

test('empty results retain source retry, expired cursor restart and clear without resetting other sources', async () => {
  let attempts = 0;
  const ui = await mountActivity([firstTransfer, row('other', day(0), 'other')], (q) => {
    if (q.get('source') !== 'spot') return;
    attempts++;
    if (attempts === 1) throw new Error('unavailable');
    if (q.has('cursor')) throw new Error('CURSOR_EXPIRED');
    if (attempts === 2) return { coverage: 'partial', nextCursor: 'again' };
  });
  await ui.press('Transfers');
  await ui.press('Search activity');
  await ui.search('missing');
  await ui.press('Retry');
  await ui.press('Load more');
  assert.match(ui.text(), /No matching loaded records.*History expired/s);
  await ui.press('Restart history');
  await ui.press('Clear filters');
  assert.equal(ui.button('All').accessibilityState.selected, true);
  assert.equal(ui.input().value, '');
  assert.equal(ui.transfers(), 1);
  assert.match(ui.text(), /Swap/);
  assert.equal(ui.requests.length, 7);
  assert.equal(ui.requests[4], ui.requests[0]);
  assert.equal(ui.requests[6], ui.requests[0]);
});

test('late pages from a previous account cannot repopulate the current wallet', async () => {
  const late = pendingPage();
  const ui = await mountActivity([], (q) =>
    q.get('solana') === 'wallet-a' && q.get('source') === 'spot' ? late.promise : undefined,
  );
  await ui.press('Search activity');
  await ui.search('   ');
  assert.doesNotMatch(ui.text(), /Clear filters|No matching/);
  ui.eventsByAddress.set('wallet-b', [secondTransfer]);
  await ui.update('wallet-b');
  await act(async () => { late.resolve({ events: [firstTransfer] }); });
  assert.equal(ui.transfers(), 1);
  assert.match(ui.text(), /−1\.23456789 SOL/);
  assert.doesNotMatch(ui.text(), /Yesterday/);
  assert.equal(ui.requests.length, 8);
});
