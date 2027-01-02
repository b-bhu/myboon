import { requireEntry } from '@/lib/app-availability';
import { Connection } from '@solana/web3.js';
import { SOLANA_RPC } from '../pacific.config';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { PHOENIX_API_PATH } from '../phoenix.api';
import type { Intent } from './draft';
import { receipts } from './receipts';
import type { Build, Preview, Snapshot } from './review';
import type { Client } from './session';

const explanations: Record<string, string> = {
  POSITION_CHANGED: 'Your position changed. Reopen it to check the size.',
  EXITS_CHANGED: 'Your exits changed. Reopen the position to see the latest prices.',
  EXIT_CONFLICT: 'This position has separate or linked exits. Check Open orders.',
  EXITS_UNCHANGED: 'Change a price or clear an exit.',
  OFF_TICK: 'Choose a valid trigger price for this market.',
  MARK_UNAVAILABLE: 'Waiting for a current mark price.',
  ORDER_CHANGED: 'This order changed. Refresh your orders and review the remaining amount.',
  ATTACHED_EXITS_UNSUPPORTED: 'Attached exits unsupported. No order placed. Your exits are still here.',
  INTENT_PENDING: 'Pending Phoenix request. Wait for account reconciliation.',
  SIMULATION_FAILED_REFRESH: 'Phoenix couldn’t process this order. No order was placed.',
  PROTECTION_EXPOSURE: 'Protected orders cannot reduce or flip shared exposure.',
  PROTECTION_CONFLICT: 'Check existing exits and resting orders before attaching protection.',
  EXIT_MARK: 'Trigger crossed the current mark. Adjust the exit.',
  EXIT_PRICE: 'Adjust exits beyond the entry reference and worst price.',
  INSUFFICIENT_MARGIN: 'Insufficient available margin including fees. Reduce size.',
  INSUFFICIENT_ALLOCATION: 'Check withdrawable USDC and allow for fees. Reduce leverage.',
  LEVERAGE_TIER: 'Reduce leverage or size. Resting orders count toward the tier.',
};
export async function call<T>(path: string, body?: Intent | Record<string, unknown>): Promise<T> {
  if ((path === 'order' || path === 'preview') && !(body?.reduceOnly === true && body.close)) requireEntry('phoenix');
  const response = await fetchWithTimeout(
    resolveApiBaseUrl() + PHOENIX_API_PATH + '/v2/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : { method: 'GET' },
  ).catch(() => {
    throw Error('Phoenix offline or timed out. Check account.');
  });
  const data = await response.json();
  if (!response.ok) {
    const code = String(data?.code ?? '');
    if (path === 'exits' && code === 'INVALID_INPUT')
      throw Error('Phoenix couldn’t accept this TP/SL request.');
    if (path === 'exits' && code === 'RENT_CHANGED')
      throw Error('Setup cost changed. Reopen TP/SL to check the amount.');
    throw Error(
      explanations[code] ??
        (/^[A-Z_]+$/.test(code)
          ? code.replaceAll('_', ' ') + '. Review and refresh.'
          : 'Phoenix unavailable. Refresh account.'),
    );
  }
  return data as T;
}
export function readSnapshot(authority: string, signature?: string) {
  return call<Snapshot>(
    'accounts/' +
      encodeURIComponent(authority) +
      (signature ? '?signature=' + encodeURIComponent(signature) : ''),
  );
}

export function client(authority: string, symbol: string): Client {
  return {
    ...receipts(AsyncStorage, authority, symbol),
    read: (signature) => readSnapshot(authority, signature),
    preview: (i) => call<Preview>('preview', i),
    build: (i) => call<Build>('order', i),
  };
}

// As in Wallet Move, embedded signers use the configured Solana RPC.
export function tradeConnection(connection?: Connection | null) {
  return connection ?? new Connection(SOLANA_RPC, { commitment: 'confirmed' });
}
