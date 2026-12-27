import test from 'node:test';
import assert from 'node:assert/strict';
import type { WalletPerpPositionDetail } from '@myboon/shared/wallet-summary';
import { protectedFixture, precision } from '../../perps/profile/fixtures';
import { rows, type Listing } from '../../perps/profile/model';
import { clearPositionEditor, requestPositionEditor, walletEditorPosition } from './phoenix-tpsl';

const markets = new Map(['X', 'Y'].map((symbol) => [symbol, { precision } as Listing]));
const data = protectedFixture('A');
const positions = rows(data.accounts!, markets).positions;

for (const side of ['long', 'short'] as const) {
  test('Wallet opens only the matching current V2 editor for a ' + side, () => {
    const long = side === 'long';
    const target = {
      symbol: long ? 'X' : 'Y-PERP',
      side,
      size: long ? 3 : 2,
      traderPdaIndex: 0,
      traderSubaccountIndex: long ? 0 : 2,
    } as WalletPerpPositionDetail;
    const key = requestPositionEditor('A', target, 'navigation-id');
    const current = positions.find((p) => p.long === long)!;
    assert.equal(walletEditorPosition('A', key, positions), current);
    assert.equal(walletEditorPosition('B', key, positions), undefined);
    assert.equal(walletEditorPosition('A', 'bad', positions), undefined);
    assert.equal(walletEditorPosition('A', key, [{ ...current, tick: undefined }]), 'loading');
    assert.equal(walletEditorPosition('A', key, [{ ...current, quantity: 1n }]), undefined);
    assert.equal(walletEditorPosition('A', key, [{ ...current, child: 5 }]), undefined);
    assert.equal(walletEditorPosition('A', key, [{ ...current, long: !long }]), undefined);
    assert.equal(
      walletEditorPosition('A', key, [{ ...current, left: { ...current.left, ambiguous: true } }]),
      undefined,
    );
    assert.equal(
      walletEditorPosition('A', key, [{ ...current, right: { ...current.right, legacy: true } }]),
      undefined,
    );
    clearPositionEditor(key);
    assert.equal(walletEditorPosition('A', key, positions), undefined);
  });
}

test('partial or attached protection stays in Wallet single-order cancellation', () => {
  for (const leg of [{ percent: 50 }, { attachedOrderSequenceNumber: '123' }]) {
    const [short] = protectedFixture('A').accounts!;
    for (const group of [...short.positions, ...short.triggers]) {
      Object.assign(group.conditionalTakeProfitTriggers[0].trigger, leg);
    }
    const current = rows([short], markets).positions;
    const key = requestPositionEditor('A', {
      symbol: 'Y',
      side: 'short',
      size: 2,
      traderPdaIndex: 0,
      traderSubaccountIndex: 2,
    } as WalletPerpPositionDetail, 'partial-id');
    assert.equal(walletEditorPosition('A', key, current), undefined);
    clearPositionEditor(key);
  }
});
