import assert from 'node:assert/strict';
import test from 'node:test';
import { WalletType, type SecureClient } from '@polymarket/client';
import type { DispatchContext } from '../operationGuard';
import { protectedSdk } from '../protectedSdk.fixture';

// Each suite runs in its own process. Load the real entry policy after the Expo
// flags, including the strongest possible preview override.
process.env.EXPO_PUBLIC_RELEASE_1 = '1';
process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW = '1';
process.env.EXPO_PUBLIC_POLYMARKET_OPERATIONS = '1';

const owner = { signer: '0xaa', wallet: '0xbb' };
const target = { assetId: '222', side: 'no' as const, version: 'v2' as const,
  conditionId: '0x' + 'c'.repeat(64), marketId: '22', eventId: '11', rootEventId: '10' };

test('discovery blocks legacy and reviewed buys before SDK access but keeps sale verification reachable', async t => {
  const api = protectedSdk(t);
  const { allowsEntry, visibleApp } = await import('@/lib/app-availability');
  assert.equal(visibleApp('polymarket'), true);
  assert.equal(allowsEntry('polymarket'), false);
  let touched = 0;
  const client = {
    get account() { touched++; return { ...owner, walletType: WalletType.DEPOSIT_WALLET }; },
    estimateMarketPrice: async () => .01,
  } as unknown as SecureClient;
  const attempt = { current: () => true } as DispatchContext;
  const terms = { maker: 1n, taker: 1n, builder: 'fixture', expires: Date.now() + 60000 };
  let checks = 0;
  const check = async () => { checks++; return false; };
  for (const orderType of ['FOK', 'FAK', 'GTD', 'GTC'] as const) {
    const buy = { tokenID: target.assetId, side: 'BUY' as const, price: .28, amount: 1.4, orderType };
    assert.equal((await api.placeBet(client, buy)).code, 'DISCOVERY_ONLY');
    assert.equal(await api.postReviewedOrder(client, owner, buy, terms, attempt, check), 'failed');
  }
  assert.equal(touched, 0);
  assert.equal(checks, 0);
  const sale = { tokenID: target.assetId, side: 'SELL' as const, price: .28, size: 5, orderType: 'FOK' as const };
  assert.notEqual((await api.placeBet(client, sale)).code, 'DISCOVERY_ONLY');
  assert.ok(touched > 0);
  assert.equal(await api.postReviewedOrder(client, owner, sale, terms, attempt, check), 'failed');
  assert.equal(checks, 1);
});

test('discovery prevents bulk and cash approval without disabling exits or reconciliation', async () => {
  const { legacyAllowed } = await import('../legacyDispatch');
  const { approveTrading } = await import('../operationRecovery');
  const { permissionContracts: c } = await import('../tradePermissions');
  const client = { account: owner } as SecureClient;
  const storage = { getItem: async () => null };
  assert.equal(await legacyAllowed(client, 'setup', owner, storage), false);
  for (const action of ['withdraw', { cancel: 'o1' }, { claim: target.conditionId }] as const) {
    assert.equal(await legacyAllowed(client, action, owner, storage), true);
  }
  let checks = 0;
  const approval = (subject: string) => approveTrading(client, owner, subject,
    { current: () => true } as DispatchContext, async () => { checks++; return false; }, target);
  assert.equal(await approval('erc20:' + c.collateralToken + ':' + c.exchangeV3), 'failed');
  assert.equal(checks, 0);
  assert.equal(await approval('erc1155:' + c.positionManager + ':' + c.exchangeV3), 'failed');
  assert.equal(checks, 1);
});

test('release keeps an inspected buy read-only and Profile withdrawal accessible', async t => {
  const React = await import('react');
  const { act, create } = await import('react-test-renderer');
  const { navigationFixture } = await import('../navigationSession.fixture');
  const { inertDraft } = await import('../marketBuy.fixture');
  const { polymarketView } = await import('../../wallet/app-view/polymarket-view.fixture');
  const { AccessDraftSheet } = inertDraft(navigationFixture(), 'Ticket');
  const view = polymarketView(true, false, true);
  view.data.orders = [];
  view.data.readPositions = async () => ({
    address: 'deposit', positions: [], openOutcomes: [], redeemablePositions: [],
    activity: [], closedPositions: [], recentTrades: [], profile: null, portfolioValue: null,
    summary: { openPositions: 0, openValue: 0, totalPnl: 0, cashOutNow: 0, readyToCollect: 0,
      totalPositionCount: 0, collectibleCount: 0, totalsPartial: false },
  });
  const moves: unknown[] = [];
  let tree!: import('react-test-renderer').ReactTestRenderer;
  await act(async () => {
    tree = create(React.createElement(AccessDraftSheet, { close() {},
      request: { target, side: 'no', question: 'Total goals', label: 'Under', price: .28, inspection: { book: null } } }));
  });
  t.after(async () => { await act(() => tree.unmount()); });
  const ticket = tree.root.findByType('Ticket' as never).props;
  assert.equal(ticket.disabled, true);
  assert.equal(ticket.access.label, 'View only');
  assert.equal(ticket.access.onPress, undefined);
  assert.equal(ticket.access.confirm, undefined);
  assert.equal(ticket.access.setup, undefined);
  await act(async () => tree.update(React.createElement(view.PolymarketAppView, {
    evm: 'deposit', solana: 'solana', onOpenMove: (prefill: unknown) => moves.push(prefill),
  })));
  const button = (label: string) => tree.root.findByProps({ children: label }).parent!.props;
  assert.equal(button('Deposit').disabled, true);
  assert.equal(button('Deposit').onPress, undefined);
  assert.equal(button('Withdraw').disabled, false);
  await act(async () => button('Withdraw').onPress());
  assert.equal(JSON.stringify(moves), '[{"from":"polymarket"}]');
});
