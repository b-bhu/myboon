import type { Connection, Transaction } from '@solana/web3.js';
import { confirmedPosition } from './meteora.create-progress';
import type { MeteoraExecutionUpdate, MeteoraExecuteResult, MeteoraPrepareContext } from './meteora.form';
import type { MeteoraExecutionProgress, MeteoraExecutionResult, MeteoraExecutionStage, MeteoraExecutionWallet } from './meteora.pending';
import { sendFor } from './meteora.wallet-send';

export function executionWallet(
  wallet: MeteoraPrepareContext['wallet'], connection: Connection,
): MeteoraExecutionWallet<Transaction> {
  const send = sendFor(wallet, connection);
  return {
    connected: wallet.connected,
    address: wallet.address,
    source: wallet.source === 'privy' || wallet.source === 'web' ? wallet.source : 'mwa',
    isPreparing: wallet.isPreparing,
    signAndSendTransaction: send ? async transaction => normalizeWalletResult(await send(transaction)) : undefined,
  };
}

function normalizeWalletResult(value: unknown): string | { signature?: string | null } {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'signature' in value) {
    return value as { signature?: string | null };
  }
  throw new Error('The wallet did not return a transaction signature.');
}

export function executionUpdate(progress: MeteoraExecutionProgress): MeteoraExecutionUpdate {
  return {
    confirmedPosition: confirmedPosition(progress),
    state: operationState(progress.stage, progress.pending),
    message: progress.message,
    currentStep: progress.currentStep,
    totalSteps: progress.totalSteps,
    explorerUrl: progress.explorerUrls.at(-1),
  };
}

function operationState(stage: MeteoraExecutionStage, pending: MeteoraExecutionProgress['pending']): MeteoraExecutionUpdate['state'] {
  if (stage === 'building' || stage === 'validation') return 'building';
  if (stage === 'simulating') return 'simulating';
  if (stage === 'awaiting_wallet') return 'awaiting_wallet';
  if (stage === 'submitted' || stage === 'confirmation_unknown') return 'submitted';
  if (stage === 'confirming') return 'confirming';
  if (stage === 'confirmed_syncing') return 'syncing';
  if (stage === 'complete') return 'success';
  if (stage === 'partially_complete') return 'partial';
  return pending?.status === 'confirmation_unknown' ? 'submitted' : 'error';
}

export function normalizeExecutionResult(
  result: MeteoraExecutionResult,
  completeMessage = 'Meteora transaction confirmed and visible.',
): MeteoraExecuteResult {
  const resourceAddress = result.resourceAddress ?? undefined;
  if (result.status === 'wallet_rejected') {
    return { state: 'cancelled', message: 'Wallet approval was cancelled.', resourceAddress };
  }
  const receipt = {
    signature: result.signatures.at(-1), explorerUrl: result.explorerUrls.at(-1), resourceAddress,
  };
  const message = result.error?.message;
  if (result.status === 'complete') return { ...receipt, state: 'confirmed', message: completeMessage };
  if (result.status === 'confirmed_syncing') {
    return { ...receipt, state: 'syncing', message: message ?? 'Confirmed on-chain. Updating your position.' };
  }
  if (result.status === 'partially_complete') {
    return { ...receipt, state: 'partial', message: message ?? 'An earlier transaction confirmed. Check the remaining steps.' };
  }
  if (result.status === 'confirmation_unknown' || result.pending?.status === 'confirmation_unknown') {
    return { ...receipt, state: 'submitted', message: message ?? 'Checking wallet activity. Nothing was resent.' };
  }
  throw new Error(message ?? 'Meteora execution did not complete.');
}

export function isExecutionConnection(value: unknown): value is Connection {
  return !!value
    && typeof value === 'object'
    && 'getLatestBlockhash' in value
    && 'simulateTransaction' in value
    && 'getSignatureStatuses' in value;
}
