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
import { activityDays } from './wallet-history';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = (name: string) => {
  const Host = React.forwardRef<unknown, Record<string, unknown>>((props, ref) =>
    React.createElement(name, { ...props, ref }, props.children as React.ReactNode),
  );
  Host.displayName = `Stub${name}`;
  return Host;
};
const now = new Date();
const day = (offset: number) => {
  const d = new Date();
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
function loadActivity() {
  const source = readFileSync(new URL('./components/WalletActivity.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: Record<string, unknown> = {};
  const requests: string[] = [];
  const trayProps: Record<string, unknown>[] = [];
  const pageCache = new Map<string, WalletActivityPage>();
  const eventsByAddress = new Map<string, WalletActivityEvent[]>();
  const native = {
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
  const s = { row: {}, note: {}, entry: {}, title: {}, body: {}, panel: {}, link: {}, action: {} };
  const walletRead = {
    Action: ({ label, onPress }: { label: string; onPress: () => void }) =>
      React.createElement(
        'Pressable',
        { accessibilityRole: 'button', accessibilityLabel: label, onPress },
        React.createElement('Text', null, label),
      ),
    s,
    useWalletRead: (_key: string, url: string) => {
      requests.push(url);
      if (!pageCache.has(url)) {
        const params = new URLSearchParams(url.split('?')[1]);
        const address = params.get('solana') ?? params.get('evm') ?? '';
        const sourceName = params.get('source') ?? 'spot';
        pageCache.set(url, {
          source: sourceName as WalletHistorySource,
          events: (eventsByAddress.get(address) ?? []).filter(
            (event) =>
              event.sources.some((source) => source.toLowerCase() === sourceName) &&
              Date.parse(event.at) >= Date.parse(params.get('from') ?? '') &&
              Date.parse(event.at) < Date.parse(params.get('to') ?? ''),
          ),
          coverage: 'complete',
          gaps: [],
          nextCursor: null,
          attribution: 'fixture',
          asOf: new Date().toISOString(),
          from: params.get('from') ?? '',
          to: params.get('to') ?? '',
        } as WalletActivityPage);
      }
      return { data: pageCache.get(url), error: null, loading: false, retry: () => {} };
    },
  };
  const actionTray = {
    ActionTray: ({ children, visible, ...props }: Record<string, unknown>) => {
      trayProps.push({ ...props, visible });
      return visible
        ? React.createElement('ActionTray', { ...props, visible }, children as React.ReactNode)
        : null;
    },
  };
  const walletHistory = {
    activityDays,
    matchingFee: (event: WalletActivityEvent, events: WalletActivityEvent[]) =>
      event.tx && event.kind !== 'fee' && event.status === 'confirmed'
        ? events.find(
            (fee) =>
              fee.status === 'confirmed' && fee.kind === 'fee' && fee.tx === event.tx && fee.id !== event.id,
          )
        : undefined,
    assetName: (key: string) => (key.includes('native') ? 'SOL' : key),
    activityTitle: (event: WalletActivityEvent) => event.action ?? 'Activity',
    mergeHistory: <T extends { id: string; at: string }>(before: T[], page: T[]) =>
      [...new Map([...before, ...page].map((event) => [event.id, event])).values()].sort(
        (a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id),
      ),
    monthWindows: (month: Date) => {
      const start = new Date(month.getFullYear(), month.getMonth(), 1).getTime();
      const end = Math.min(new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime(), Date.now());
      const windows: { from: string; to: string }[] = [];
      for (let to = end; to > start; ) {
        const from = Math.max(start, to - 30 * 86400000);
        windows.push({ from: new Date(from).toISOString(), to: new Date(to).toISOString() });
        to = from;
      }
      return windows;
    },
    quantity: (raw: string) => raw,
  };
  const vectorIcons = { __esModule: true, default: host('Icon') };
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': native,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@expo/vector-icons/MaterialIcons': vectorIcons,
    '@/features/swap/swap.theme': theme,
    '@/components/ui/ActionTray': actionTray,
    './WalletRead': walletRead,
    '../wallet-history': walletHistory,
  };
  runInNewContext(
    code,
    { exports, React, URLSearchParams, Date, require: (name: string) => mocks[name] },
    { filename: 'WalletActivity.fixture.js' },
  );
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
    .map((node) => String(node.props.children ?? ''))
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
  const current = new Date();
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
  const groups = activityDays(events, 'Trades', '', false);
  assert.equal([...groups.values()].flat().length, 2);
});

test('receipt tray shows only verified event evidence, fee once, and back closes only receipt', async () => {
  const { Component, eventsByAddress, requests, trayProps } = loadActivity();
  const first = { ...row('fill-a', now.toISOString(), 'shared-signature'), executionId: 'action-a' };
  const second = {
    ...row('fill-b', new Date(Date.now() - 60_000).toISOString(), 'shared-signature'),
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
