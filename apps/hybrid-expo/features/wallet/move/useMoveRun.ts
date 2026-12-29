/**
 * Move run hook (issue #1050): the panel's window into the module-level run
 * store (`move-run-store.ts`) plus the wallet and API surfaces the loop
 * needs. The wallet and Polymarket sessions come from the panel's own hook
 * calls (useWallet / usePolymarketWallet) — the same instances, not new ones.
 *
 * Returns the contract the issue names — `{ run, phase, error, start, retry,
 * dismiss }` — plus what the panel states read: `feesUsd`, `ranMs` and
 * `doneAt` for the Done slider, and `refreshTick`, bumped after every settled
 * step and on the done reset, which refreshes the wallet summary and balances.
 */

import { useCallback, useState, useEffect, useLayoutEffect, useMemo, useSyncExternalStore, useRef } from 'react';
import { Connection } from '@solana/web3.js';
import { SOLANA_RPC } from '@/features/perps/pacific.config';
import { walletBalanceClient } from '@/features/wallet/wallet.balance-client';
import type { MovePlace, MovePlan } from './move-plan';
import { quoteMove, type MoveQuote, type MoveQuoteTokens } from './move-quote';
import { predictionDirection, reviewedQuote, sameWallet } from '@/features/polymarket/moveTransfer';
import { usePolymarketMove } from '@/features/polymarket/usePolymarketMove';
import {
  checkNewMove,
  dismissMoveRun,
  ensureMoveRunsLoaded,
  moveRunSnapshot,
  retryMoveRun,
  startMoveRunFromPanel,
  subscribeMoveRun,
  snapshotForWallet,
  type MoveRunContext,
  type MoveRunPhase,
} from './move-run-store';

export type { MoveRunPhase, MoveRunState } from './move-run-store';

/** The wallet call shapes the legs sign with, read from the panel's own useWallet(). */
interface MoveRunWallet {
  address: string | null;
  connected: boolean;
  /** The wallet session's identity; the adopt effect re-fires only when it changes. */
  sessionKey: string;
  connection: Connection | null | undefined;
  // The wallet adapters' signer identities vary by wallet; the store casts
  // each call to the leg's own shape after a runtime typeof guard.
  signTransaction: unknown;
  signAndSendTransaction: unknown;
  signMessage: unknown;
}

/** The Polymarket session the legs need: the client and the deposit wallet address. */
interface MoveRunPolymarket {
  client: unknown;
  depositWalletAddress: string | null;
}

export function useMoveRun({
  solanaAddress,
  wallet,
  poly,
  canRecover,
  watchPrediction,
  newMoveOnly,
}: {
  canRecover: () => boolean;
  watchPrediction?: boolean;
  newMoveOnly?: () => boolean;
  solanaAddress: string | null;
  wallet: MoveRunWallet;
  poly: MoveRunPolymarket;
}) {
  const connected = wallet.connected && solanaAddress !== null;

  const currentSession = connected && wallet.address === solanaAddress ? wallet.sessionKey : null;
  const liveSession = useRef(currentSession);
  liveSession.current = currentSession;
  useEffect(() => {
    liveSession.current = currentSession;
    return () => { liveSession.current = null; };
  }, [currentSession]);
  const snapshot = useSyncExternalStore(subscribeMoveRun, moveRunSnapshot);
  const transfer = usePolymarketMove(poly, solanaAddress, currentSession, canRecover, snapshot.refreshTick,
    !!watchPrediction && !snapshot.run);
  const [warning, setWarning] = useState<string | null>(null);
  const { session: prediction, preview } = transfer;
  const context = useMemo<MoveRunContext | null>(() => {
    if (!connected || solanaAddress === null || !currentSession) return null;
    const sign = wallet.signTransaction as MoveRunContext['signTransaction'];
    const send = wallet.signAndSendTransaction as MoveRunContext['signAndSendTransaction'];
    const signer = typeof wallet.signMessage === 'function' ? wallet.signMessage as NonNullable<MoveRunContext['signMessage']> : null;
    return {
      solanaAddress,
      prediction, preview,
      // The connected external wallet's connection when it has one, else the
      // app RPC — the same choice the swap controller and the perps modals make.
      connection: wallet.connection ?? new Connection(SOLANA_RPC, { commitment: 'confirmed' }),
      signTransaction: typeof sign !== 'function' ? null : async transaction => {
        if (liveSession.current !== currentSession) throw Error('Wallet changed');
        const signed = await sign(transaction);
        if (liveSession.current !== currentSession) throw Error('Wallet changed');
        return signed;
      },
      signAndSendTransaction: typeof send !== 'function' ? null : async transaction => {
        if (liveSession.current !== currentSession) throw Error('Wallet changed');
        return send(transaction);
      },
      signMessage: !signer || !currentSession ? null : async bytes => {
        if (liveSession.current !== currentSession) throw Error('Wallet changed');
        const signed = await signer(bytes);
        if (liveSession.current !== currentSession || !(signed instanceof Uint8Array)) throw Error('Wallet changed');
        return signed;
      },
      polymarketClient: poly.client,
      polymarketDepositWalletAddress: poly.depositWalletAddress,
      // A failed balance read rejects (#1059): the store decides — a read
      // that fails before a sign fails the step, after a send it marks the
      // step unknown. A mint missing from a successful read means 0.
      readBalances: async (address: string): Promise<Map<string, number>> => {
        const result = await walletBalanceClient.getWalletBalances(address);
        const balances = new Map<string, number>();
        for (const token of result.data.tokens) {
          if (token.uiAmount != null && Number.isFinite(token.uiAmount)) {
            balances.set(token.mint, token.uiAmount);
          }
        }
        return balances;
      },
    };
  }, [connected, currentSession, solanaAddress, wallet.connection, wallet.signTransaction, wallet.signAndSendTransaction, wallet.signMessage, poly.client, poly.depositWalletAddress, prediction, preview]);

  // The surfaces at start/retry/adopt time; a mid-run session change never
  // reaches into a live loop (its surfaces were captured at its start).
  const contextRef = useRef<MoveRunContext | null>(context);
  contextRef.current = context;

  // Only ordinary Wallet may adopt or continue a saved run at mount.
  const [gate, setGate] = useState<'checking' | 'blocked' | 'ready'>('checking');
  useEffect(() => {
    if (!newMoveOnly || !currentSession || !solanaAddress) return;
    let active = true;
    void checkNewMove(solanaAddress).then(
      ok => { if (active) setGate(ok ? 'ready' : 'blocked'); },
      () => { if (active) setGate('blocked'); },
    );
    return () => { active = false; };
  }, [newMoveOnly, currentSession, solanaAddress]);

  const restore = useCallback(() => {
    if (newMoveOnly) return;
    void ensureMoveRunsLoaded(contextRef.current).catch(() => {
      console.warn('[move][run] failed to load saved runs');
    });
  }, [newMoveOnly]);
  useEffect(restore, [restore, connected, currentSession, solanaAddress, prediction]);

  const start = useCallback((plan: MovePlan, quote: MoveQuote, from: MovePlace, to: MovePlace, amountUi: number,
    ticket?: { tokens: MoveQuoteTokens; expires: number; current: () => boolean; opened: (id: string) => void }) => {
    const context = contextRef.current;
    if (!context || (newMoveOnly && gate !== 'ready')) return;
    const valid = newMoveOnly && (() => liveSession.current === currentSession && newMoveOnly());
    const direction = predictionDirection(plan);
    const protectedMove = preview && direction;
    const review = protectedMove && ticket && transfer.previous !== undefined ? {
      current: ticket.current, reviewedId: transfer.previous, expires: ticket.expires, opened: ticket.opened,
      ordersCurrent: protectedMove === 'withdraw' ? transfer.ordersCurrent : undefined,
      verify: async () => {
        if (!prediction?.current() || !quote.polymarket) return false;
        const fresh = await quoteMove(plan, amountUi, { tokens: ticket.tokens, reviewPolymarket: true,
          recipients: { solana: context.solanaAddress, polymarket: prediction.owner.wallet } });
        const allowed = prediction.current() && await transfer.verify(protectedMove, quote.polymarket.amount);
        return prediction.current() && allowed && reviewedQuote(quote, fresh, ticket.expires);
      },
    } : undefined;
    if (protectedMove && (!transfer.enabled || !review)) return;
    const failed = () => {
      if (protectedMove && prediction?.current()) {
        setWarning('Review the latest balance and quote. No transfer repeated.');
        transfer.retry();
      }
    };
    void startMoveRunFromPanel(plan, quote, from, to, amountUi, { ...context, review }, {}, valid).then(ok => {
      if (!ok) failed();
      if (!ok && newMoveOnly) setGate('blocked');
    }).catch((error) => {
      failed();
      if (newMoveOnly) setGate('blocked');
      else console.warn('[move][run] failed to start:', error);
    });
  }, [newMoveOnly, gate, currentSession, preview, prediction, transfer]);

  // A run is mutable. Each publication gets a new snapshot, even when a
  // check turns into a retry on the same step. Retire handlers on blur too.
  const controls = useMemo(() => ({
    snapshot, currentSession, canRecover, solanaAddress, deposit: poly.depositWalletAddress, newMoveOnly,
  }), [snapshot, currentSession, canRecover, solanaAddress, poly.depositWalletAddress, newMoveOnly]);
  const liveControls = useRef<typeof controls | null>(null);
  useLayoutEffect(() => {
    if (controls.currentSession) liveControls.current = controls;
    return () => { liveControls.current = null; };
  }, [controls]);

  const current = useCallback(() => (
    liveControls.current === controls && moveRunSnapshot() === controls.snapshot && controls.canRecover()
  ), [controls]);
  const retry = useCallback(() => {
    if (newMoveOnly || !current()) return;
    void retryMoveRun(contextRef.current).catch((error) => {
      console.warn('[move][run] failed to retry:', error);
    });
  }, [current, newMoveOnly]);

  // A timer and an explicit Dismiss both belong to the displayed receipt.
  const dismiss = useCallback(() => {
    if (!current()) return;
    if (controls.snapshot.run?.solanaOwner !== controls.solanaAddress) return;
    if (controls.newMoveOnly && controls.snapshot.phase !== 'done') return;
    void dismissMoveRun();
  }, [controls, current]);

  const foreign = snapshot.run?.polymarket && !sameWallet(snapshot.run.polymarket.owner, prediction?.owner);
  const state = snapshotForWallet(snapshot, foreign ? null : context?.solanaAddress ?? null);
  const pending = state.run?.polymarket && state.run.unknownAt != null;
  useEffect(() => {
    if (!pending || !prediction?.current()) return;
    const timer = setTimeout(retry, 5000);
    const interval = setInterval(retry, 15_000);
    return () => { clearTimeout(timer); clearInterval(interval); };
  }, [pending, prediction, retry]);
  const recovery = state.run && (
    state.phase === 'failed' || state.run.unknownAt != null ||
    state.run.failedAt != null || state.run.cancelledAt != null
  );
  return {
    transfer: { ...transfer, error: warning ?? transfer.error, retry: () => { setWarning(null); transfer.retry(); } },
    profileGate: newMoveOnly && recovery ? 'blocked' : gate,
    run: state.run,
    phase: state.phase as MoveRunPhase,
    dismissal: state.dismissal,
    error: state.error,
    feesUsd: state.feesUsd,
    ranMs: state.ranMs,
    doneAt: state.doneAt,
    refreshTick: state.refreshTick,
    start,
    restore: () => { if (current()) restore(); },
    retry,
    dismiss,
  };
}
