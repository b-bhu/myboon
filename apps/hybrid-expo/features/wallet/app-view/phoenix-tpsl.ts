import type { WalletPerpPositionDetail } from '@myboon/shared/wallet-summary';
import type { Position } from '../../perps/profile/model';
import { amount, canEditPosition } from '../../perps/profile/model';

// Pass only a navigation key through Expo Router. Keep wallet, size and
// subaccount out of URLs. A deep link cannot supply an order or its prices.
type Target = { owner: string; key: string; position: WalletPerpPositionDetail };
let pending: Target | undefined;
let nextKey = 0;

export function requestPositionEditor(owner: string, position: WalletPerpPositionDetail) {
  const key = String(++nextKey);
  pending = { owner, key, position };
  return key;
}

export function clearPositionEditor(key: string) {
  if (pending?.key === key) pending = undefined;
}

export function walletEditorPosition(owner: string, key: string, positions: Position[]) {
  if (!pending || pending.owner !== owner || pending.key !== key) return;
  const target = pending.position;
  if (target.traderPdaIndex !== 0 || target.traderSubaccountIndex == null) return;
  const matches = positions.filter(
    (p) => p.child === target.traderSubaccountIndex && p.symbol === target.symbol.replace(/-PERP$/, ''),
  );
  if (matches.length !== 1) return;
  const p = matches[0];
  if (!p.tick) return 'loading';
  if (
    canEditPosition(p) &&
    p.long === (target.side === 'long') &&
    Math.abs(amount(p.quantity) ?? 0) === target.size
  )
    return p;
}
