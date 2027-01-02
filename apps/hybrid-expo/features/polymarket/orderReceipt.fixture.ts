import assert from 'node:assert/strict';
import { type TestContext } from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as model from './catalog/model';
import { navigationFixture } from './navigationSession.fixture';
import * as operations from './operationGuard';
import * as recovery from './operationRecovery';
import * as receipts from './orderReceipt';
import { type OrderEvidence } from './orderReceipt';
import * as navigation from './polymarket.navigation';
import * as positions from './position/positionLink';

export function mountedReceipt(t: TestContext, owner: operations.OperationOwner, attempt: operations.OperationAttempt, initial: OrderEvidence) {
  const target = attempt.target!;
  const f = navigationFixture();
  const native = {
    Modal: 'Modal', View: 'View', Text: 'Text', ScrollView: 'ScrollView', Pressable: 'Pressable',
    StyleSheet: { create: (s: unknown) => s }, AppState: {
      currentState: 'active', addEventListener: () => ({ remove() {} }),
    },
    AccessibilityInfo: { setAccessibilityFocus() {} }, findNodeHandle: () => null,
  };
  const activity = f.load('polymarketActivityState.ts', {
    '@/features/polymarket/formatPolymarketMoney': {}, '@/features/polymarket/formatPolymarketTitle': {},
    '@/features/polymarket/positionSellQuotes': {}, '@/features/polymarket/polymarketActivityStatus': {},
  });
  const details = f.load('components/PolymarketActivityDetailModal.tsx', {
    'react-native': native, '@/features/polymarket/polymarketActivityState': activity,
    '@/features/polymarket/formatPolymarketMoney': {},
  });
  const event = {
    id: target.eventId, parentEventId: target.rootEventId, markets: [{ id: target.marketId, version: 'v2',
      conditionId: target.conditionId, question: 'Liverpool goals over 2.5?', outcomes: {
        yes: { positionId: '111', label: 'Over' }, no: { positionId: target.assetId, label: 'Under' },
      } }],
  };
  const client = { account: { ...owner } };
  const harness = {
    client, event, f, rows: [attempt],
    read: async (_entry: operations.OperationAttempt, _signal: AbortSignal) => initial,
    onEvent: (_event: unknown) => {}, resync: () => {},
  };
  const sheets = f.load('OrderReceiptSheet.tsx', {
    'react-native': native,
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({ client, tradingAddress: client.account.wallet,
      signer: { descriptor: { address: client.account.signer } } }) },
    './catalog/client': { client: { fetchEvent: async () => event } }, './catalog/model': model,
    './components/PolymarketActivityDetailModal': details, './operationGuard': operations,
    './operationRecovery': recovery, './orderReceipt': receipts,
    './polymarket.api': {
      fetchOrderEvidence: (_: unknown, user: operations.OperationOwner, row: operations.OperationAttempt, signal: AbortSignal) => {
        assert.equal(user.wallet, owner.wallet);
        return harness.read(row, signal);
      },
    },
    './polymarket.navigation': navigation, './polymarketActivityState': activity, './position/positionLink': positions,
    './usePolymarketUserStream': {
      usePolymarketUserStream: (current: unknown, onEvent: typeof harness.onEvent, resync: typeof harness.resync) => {
        if (current) { harness.onEvent = onEvent; harness.resync = resync; }
      },
    },
  });
  let tree!: ReactTestRenderer;
  const profile = () => React.createElement(sheets.OrderReceipts, { client, owner, rows: harness.rows });
  const text = () => JSON.stringify(tree.toJSON());
  const mount = (element: React.ReactElement = profile()) => act(async () => { tree = create(element); });
  const update = (element: React.ReactElement = profile()) => act(async () => tree.update(element));
  const find = (type: string) => tree.root.findByType(type as never);
  const press = (label: string | boolean) => act(async () => {
    const button = tree.root.findAllByType('Pressable' as never).find(({ props, children }) =>
      typeof label === 'boolean' ? props.accessibilityState?.expanded === label :
        props.accessibilityLabel?.startsWith(label) || children.some(node =>
          typeof node !== 'string' && node.children.includes(label)));
    assert(button, 'Missing button ' + label);
    button.props.onPress();
  });
  t.after(async () => { if (tree) await act(() => tree.unmount()); });
  return Object.assign(harness, { sheets, text, mount, update, find, press });
}
