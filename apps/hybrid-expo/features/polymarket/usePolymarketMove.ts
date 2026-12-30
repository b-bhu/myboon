import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SecureClient } from '@polymarket/client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { operations, operationsEnabled } from './OperationConfirm';
import { isPolymarketPreviewEnabled } from './navigationSession';
import { projectAccountOverview } from './accountOverview';
import { latestAttempt, operationKey } from './operationGuard';
import { matchesOwner } from './operationRecovery';
import { fetchClobBalance, fetchOpenOrders, fetchPortfolio, fetchBridgeSupportedAssets,
  selectSupportedDepositAssets, SOLANA_CHAIN_ID, SOLANA_USDC_MINT } from './polymarket.api';
import { loadTransferEvidence, transferIntent, type MoveSession } from './moveTransfer';

async function accountLimits(client: SecureClient, wallet: string) {
  const orders = await fetchOpenOrders(client);
  const [portfolio, cash, assets] = await Promise.all([
    fetchPortfolio(client), fetchClobBalance(client), fetchBridgeSupportedAssets(),
  ]);
  if (orders.incomplete || (orders.current && !orders.current())) throw Error('Orders changed');
  const limit = selectSupportedDepositAssets(assets).find(asset => asset.chainId === SOLANA_CHAIN_ID &&
    asset.token.address === SOLANA_USDC_MINT && asset.token.decimals === 6);
  if (!limit || !Number.isFinite(limit.minCheckoutUsd) || limit.minCheckoutUsd <= 0) throw Error('No verified minimum');
  const projection = projectAccountOverview({
    portfolio, openOrders: orders, wallet, cashBalance: cash?.balance ?? null, fresh: true,
  });
  return { available: projection.spendableCash, minimum: limit.minCheckoutUsd, ordersCurrent: orders.current };
}

export function usePolymarketMove(poly: { client: unknown; depositWalletAddress: string | null;
  signer?: { descriptor: { address: string } } | null }, solana: string | null, sessionKey: string | null,
  canRecover: () => boolean, refreshTick: number, selected: boolean) {
  const preview = isPolymarketPreviewEnabled();
  const client = poly.client as SecureClient | null;
  const wallet = poly.depositWalletAddress?.toLowerCase();
  const signer = poly.signer?.descriptor.address.toLowerCase();
  const live = useRef<MoveSession | null>(null);
  const session = useMemo<MoveSession | undefined>(() => {
    if (!client || !wallet || !signer || !solana || !sessionKey) return;
    const owner = { wallet, signer };
    const value: MoveSession = {
      owner, guard: operations,
      current: () => live.current === value && canRecover() && matchesOwner(client, owner),
      credit: async () => (await fetchClobBalance(client))?.balance ?? null,
    };
    return value;
  }, [wallet, signer, client, sessionKey, solana, canRecover]);
  useLayoutEffect(() => {
    live.current = session ?? null;
    return () => { live.current = null; };
  }, [session]);
  const [revision, reload] = useState(0);
  const retry = useCallback(() => reload(n => n + 1), []);
  const [data, setData] = useState<{
    session: MoveSession;
    available?: number | null; minimum?: number; previous?: string | null;
    sourceDebitRisk?: boolean;
    ordersCurrent?: () => boolean;
    error?: string; checked?: number;
  }>();
  useEffect(() => {
    if (!selected || !session?.current() || !solana || !client) {
      setData(undefined);
      return;
    }
    let generation = 0;
    const read = async () => {
      const id = ++generation;
      const valid = () => generation === id && session.current();
      try {
        const intent = transferIntent(session.owner);
        const previous = latestAttempt(await operations.list(session.owner), intent);
        if (!valid()) return;
        if (previous && (previous.state === 'pending' || previous.state === 'prepared')) {
          let sourceDebitRisk = false;
          const status = await operations.check(intent, previous.id, valid, async row => {
            const history = await loadTransferEvidence(AsyncStorage, session.owner, solana);
            const match = history.find(item => item.attemptId === row.id && item.id === row.runId);
            // Keep the replay lock until source recovery is proven. The
            // receipt still records the bridge's terminal failure.
            if (match?.sourceDebitRisk) {
              sourceDebitRisk = true;
              return 'pending';
            }
            return match?.phase === 'credited' ? 'completed' : match?.phase === 'failed' ? 'failed' : 'pending';
          });
          if (!status || status.state === 'pending') {
            if (valid()) setData({ session, sourceDebitRisk, error: 'Check the original transfer in Wallet Move' });
            return;
          }
        }
        if (!preview) {
          if (valid()) setData({ session, checked: Date.now() });
          return;
        }
        const checked = Date.now();
        const result = await accountLimits(client, session.owner.wallet);
        if (valid()) setData({ session, ...result, previous: previous?.id ?? null, checked });
      } catch {
        if (valid()) setData({ session, error: 'Polymarket balances or limits unavailable' });
      }
    };
    void read();
    const timer = setInterval(() => { if (session.current()) void read(); }, 15_000);
    return () => { generation++; clearInterval(timer); };
  }, [session, client, solana, preview, revision, refreshTick, selected]);

  const current = data?.session === session ? data : undefined;
  const valid = () => !!current?.checked && Date.now() < current.checked + 30_000 &&
    (!current.ordersCurrent || current.ordersCurrent());
  const verify = async (direction: 'deposit' | 'withdraw', amount: number) => {
    if (!client || !session?.current() || !valid() || !operationsEnabled()) return false;
    const latest = await accountLimits(client, session.owner.wallet);
    return session.current() && valid() && (!latest.ordersCurrent || latest.ordersCurrent()) &&
      latest.minimum === current?.minimum &&
      Number.isFinite(amount) && amount >= latest.minimum &&
      (direction === 'deposit' || (latest.available != null && latest.available >= amount));
  };
  return {
    session, preview, verify, retry, previous: current?.previous, ordersCurrent: valid,
    identity: session && operationKey(session.owner),
    available: valid() ? current?.available : null, minimum: current?.minimum,
    sourceDebitRisk: current?.sourceDebitRisk,
    enabled: operationsEnabled() && !current?.sourceDebitRisk, loading: !!session && !current,
    error: !session ? 'Connect the original Polymarket account' : current?.error ??
      (current && !valid() ? 'Balance expired' : undefined),
  };
}
