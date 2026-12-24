import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { PHOENIX_API_PATH } from '../phoenix.api';
import type { Intent } from './draft';
import type { Receipt } from './execution';
import type { Build, Preview, Snapshot } from './review';
import type { Client } from './session';

const explanations: Record<string, string> = {
  ATTACHED_EXITS_UNSUPPORTED: 'Attached exits unsupported. No order placed. Your exits are still here.',
  INTENT_PENDING: 'Pending Phoenix request. Wait for account reconciliation.',
  SIMULATION_FAILED_REFRESH: 'Simulation failed. Refresh account and review the order.',
  PROTECTION_EXPOSURE: 'Protected orders cannot reduce or flip shared exposure.',
  PROTECTION_CONFLICT: 'Check existing exits and resting orders before attaching protection.',
  EXIT_MARK: 'Trigger crossed the current mark. Adjust the exit.',
  EXIT_PRICE: 'Adjust exits beyond the entry reference and worst price.',
  INSUFFICIENT_MARGIN: 'Insufficient available margin including fees. Reduce size.',
  INSUFFICIENT_ALLOCATION: 'Check withdrawable USDC and allow for fees. Reduce leverage.',
  LEVERAGE_TIER: 'Reduce leverage or size. Resting orders count toward the tier.',
};
async function call<T>(path: string, body?: Intent): Promise<T> {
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
    throw Error(
      explanations[code] ??
        (/^[A-Z_]+$/.test(code)
          ? code.replaceAll('_', ' ') + '. Review and refresh.'
          : 'Phoenix unavailable. Refresh account.'),
    );
  }
  return data as T;
}
export function client(authority: string, symbol: string): Client {
  const key = 'phoenix:v2:' + authority + ':' + symbol;
  return {
    async load() {
      const raw = await AsyncStorage.getItem(key);
      return raw ? (JSON.parse(raw) as Receipt) : null;
    },
    save: (r) => AsyncStorage.setItem(key, JSON.stringify(r)),
    read: (signature) =>
      call<Snapshot>(
        'accounts/' +
          encodeURIComponent(authority) +
          (signature ? '?signature=' + encodeURIComponent(signature) : ''),
      ),
    preview: (i) => call<Preview>('preview', i),
    build: (i) => call<Build>('order', i),
  };
}
