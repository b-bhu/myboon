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
function compile(component: string) {
  const source = readFileSync(new URL(`./components/${component}.tsx`, import.meta.url), 'utf8');
  return ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
}
const activityCode = compile('WalletActivity');
const readerCode = compile('WalletRead');
type FakePage = Partial<WalletActivityPage>;
type Read = (query: URLSearchParams) => FakePage | Promise<FakePage> | undefined;

function loadActivity(read?: Read) {
  const requests: string[] = [];
  const trayProps: Record<string, unknown>[] = [];
  const eventsByAddress = new Map<string, WalletActivityEvent[]>();
  const native = {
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
          event.sources.some((name) => name.toLowerCase() === source) &&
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
  const actionTray = {
    ActionTray: ({ children, visible, ...props }: Record<string, unknown>) => {
      trayProps.push({ ...props, visible });
      return visible
        ? React.createElement('ActionTray', { ...props, visible }, children as React.ReactNode)
        : null;
    },
  };
  const vectorIcons = { __esModule: true, default: host('Icon') };
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': native,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@expo/vector-icons/MaterialIcons': vectorIcons,
    '@/features/swap/swap.theme': theme,
    '@/components/ui/ActionTray': actionTray,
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
      require: (name: string) => mocks[name],
    });
    return exports;
  }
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
    ...row('network-fee', now.toISOString(), 'shared-signature'),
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
  let tray = renderer.root.findByType('ActionTray' as never);
  assert.equal(tray.props.visible, true);
  const restoreFocusRef = tray.props.restoreFocusRef;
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
  assert.equal(renderer.root.findAllByType('ActionTray' as never).length, 0);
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
  tray = renderer.root.findByType('ActionTray' as never);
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
  assert.equal(renderer.root.findAllByType('ActionTray' as never).length, 0);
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

async function mountActivity(events: WalletActivityEvent[], read?: Read) {
  const { Component, requests, eventsByAddress } = loadActivity(read);
  eventsByAddress.set('wallet-a', events);
  const scrolls: number[] = [];
  const screen = (solana: string, hidden = false) =>
    React.createElement(Component, { solana, hidden, onClose: () => {} });
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(screen('wallet-a'), {
      createNodeMock: (element) => element.type === 'ScrollView'
        ? { scrollTo: (options: { y: number }) => scrolls.push(options.y) }
        : null,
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
    requests, eventsByAddress, scrolls,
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
