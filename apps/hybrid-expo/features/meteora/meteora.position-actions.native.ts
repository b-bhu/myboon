import { confirmedMutation } from './meteora.create-progress';
import { quoteAdd } from './meteora.manage-add';
import { createSwipePreparation, type SwipePreparation } from './meteora.swipe-preparation';
import { MeteoraDataApiClient, type MeteoraTransactionBundle } from '@myboon/shared/meteora';
import type { Connection, Transaction } from '@solana/web3.js';
import { quoteManage, type ManageEstimate } from './meteora.manage-estimate';
import { positionSdk as sdk } from './meteora.position-sdk.native';
import { PACIFIC_ENV } from '@/features/perps/pacific.config';
import { assertMeteoraWalletNetwork } from './meteora.network';
import { sendFor } from './meteora.wallet-send';
import {
  createMeteoraExecutionController,
  createMeteoraPendingStore,
  createNativeMeteoraPendingStorage,
  type MeteoraExecutionProgress,
  type MeteoraExecutionResult,
  type MeteoraExecutionStage,
} from './meteora.execution';
import type { MeteoraExecutionUpdate, MeteoraExecuteResult, MeteoraPrepareContext } from './meteora.form';
import type {
  MeteoraAddLiquidityPreview,
  MeteoraClaimPreview,
  MeteoraPositionActionsAdapter,
  MeteoraPositionSummary,
  MeteoraRemovePreview,
} from './meteora.position-actions';

const approvalClient = new MeteoraDataApiClient();
const pendingStore = createMeteoraPendingStore(createNativeMeteoraPendingStorage());

async function prepareManage(
  context: MeteoraPrepareContext,
  position: Pick<MeteoraPositionSummary, 'poolAddress' | 'positionAddress'> | MeteoraPositionSummary,
  removeBps: number, claimAndClose: boolean, previous?: ManageEstimate,
) {
  const { poolAddress, positionAddress } = position;
  const wallet = context.walletAddress;
  const current = () => context.getWalletSnapshot?.() ?? context.wallet;
  assertMeteoraWalletNetwork(PACIFIC_ENV === 'testnet' ? 'devnet' : 'mainnet-beta');
  if (!wallet || !current().connected || current().address !== wallet || context.pool.address !== poolAddress) {
    throw new Error('The selected wallet or pool changed. Refresh the position.');
  }
  approvalClient.clearCache();
  const connection = isExecutionConnection(context.connection) ? context.connection : sdk.connection;
  const [approvedPool, quote] = await Promise.all([
    approvalClient.getPool(poolAddress),
    quoteManage(sdk, connection, {
      wallet, poolAddress, positionAddress, removeBps, claimAndClose,
      action: claimAndClose ? 'close_position' : removeBps ? 'remove_liquidity' : 'claim',
    }, previous, 'lowerBinId' in position ? position : undefined),
  ]);
  if (approvedPool.data.address !== poolAddress || !approvedPool.data.approvedByMeteora
    || approvedPool.freshness.state === 'stale') {
    throw new Error('The pool needs fresh approval before continuing.');
  }
  if (!current().connected || current().address !== wallet) throw new Error('The connected wallet changed.');
  return quote;
}

export const meteoraPositionActionsAdapter: MeteoraPositionActionsAdapter = {
  ...positionActions(),
  forSwipe() {
    sdk.clearPoolCache();
    return positionActions(createSwipePreparation());
  },
};

function positionActions(swipe?: SwipePreparation): MeteoraPositionActionsAdapter {
  return {
    async prepareClaim(context, position) {
      const { estimate, bundle } = await prepareManage(context, position, 0, false);
      const preview = {
        positionAddress: position.positionAddress,
        poolAddress: position.poolAddress,
        estimate, transactionCount: estimate.transactionCount,
        note: 'Claims fees and rewards without removing liquidity.',
      };
      swipe?.save(context, preview, bundle);
      return preview;
    },

    async executeClaim(context, preview, onProgress) {
      const reviewed = preview.estimate;
      if (!reviewed || reviewed.displayOnly) throw new Error('Review position amounts before claiming.');
      return runExecution(context, {
        intentId: `claim_${preview.positionAddress}_${Date.now()}`,
        action: 'claim',
        poolAddress: preview.poolAddress,
        resourceAddress: preview.positionAddress,
        reviewedAt: reviewed.asOf,
        build: async () => swipe ? swipe.take(context, preview, 'claim') :
          (await prepareManage(context, preview, 0, false, reviewed)).bundle,
        onProgress,
        completeMessage: 'Fees and rewards claimed.',
      });
    },

    async prepareRemove(context, position, removeBps, claimAndClose) {
      if (!Number.isInteger(removeBps) || removeBps < 1 || removeBps > 10_000) {
        throw new Error('Removal percentage must be between 1 and 10000 basis points.');
      }
      const { estimate, bundle } = await prepareManage(context, position, removeBps, claimAndClose);
      const preview = {
        positionAddress: position.positionAddress,
        poolAddress: position.poolAddress,
        removeBps, claimAndClose,
        estimate, transactionCount: estimate.transactionCount,
      };
      swipe?.save(context, preview, bundle);
      return preview;
    },

    async executeRemove(context, preview, onProgress) {
      const reviewed = preview.estimate;
      if (!reviewed || reviewed.displayOnly) throw new Error('Review position amounts before removing liquidity.');
      return runExecution(context, {
        intentId: `remove_${preview.positionAddress}_${Date.now()}`,
        action: preview.claimAndClose ? 'close_position' : 'remove_liquidity',
        poolAddress: preview.poolAddress,
        resourceAddress: preview.positionAddress,
        reviewedAt: reviewed.asOf,
        build: async () => swipe ? swipe.take(context, preview, preview.claimAndClose ? 'close_position' : 'remove_liquidity') :
          (await prepareManage(context, preview, preview.removeBps, preview.claimAndClose, reviewed)).bundle,
        onProgress,
        completeMessage: preview.claimAndClose
          ? 'Position closed and remaining assets returned.'
          : 'Liquidity removed.',
      });
    },

    async prepareAdd(context, position, amounts) {
      if (position.poolAddress !== context.pool.address) {
        throw new Error('The position pool does not match the open pool.');
      }
      const preview: MeteoraAddLiquidityPreview = {
        positionAddress: position.positionAddress,
        poolAddress: position.poolAddress,
        walletAddress: context.walletAddress ?? undefined,
        lowerBinId: position.lowerBinId,
        upperBinId: position.upperBinId,
        // Meteora's position read API does not return the position's original
        // distribution strategy; beta defaults added liquidity to Spot.
        strategy: 'spot',
        tokenXAtomic: amounts.tokenXAtomic,
        tokenYAtomic: amounts.tokenYAtomic,
        transactionCount: 1,
      };
      if (amounts.quoteCosts) {
        const connection = isExecutionConnection(context.connection) ? context.connection : sdk.connection;
        const { estimate, bundle } = await quoteAdd(sdk, connection, context.pool, preview);
        preview.estimate = estimate;
        swipe?.save(context, preview, bundle);
      }
      return preview;
    },

    async executeAdd(context, preview, onProgress) {
      if (preview.estimate?.displayOnly || (swipe && !preview.estimate)) throw new Error('Review the deposit again.');
      if (!context.walletAddress || context.walletAddress !== preview.walletAddress
        || context.pool.address !== preview.poolAddress) throw new Error('The wallet or pool changed. Review the deposit again.');
      approvalClient.clearCache();
      const approvedPool = await approvalClient.getPool(preview.poolAddress);
      if (!approvedPool.data.approvedByMeteora || approvedPool.data.address !== preview.poolAddress
        || approvedPool.freshness.state === 'stale') {
        throw new Error('This pool is no longer approved with fresh Meteora data. Refresh before execution.');
      }
      if (preview.estimate) {
        const connection = isExecutionConnection(context.connection) ? context.connection : sdk.connection;
        return runExecution(context, {
          intentId: `add_${preview.positionAddress}_${Date.now()}`,
          action: 'add_liquidity', poolAddress: preview.poolAddress, resourceAddress: preview.positionAddress,
          reviewedAt: preview.estimate.asOf,
          build: async () => swipe ? swipe.take(context, preview, 'add_liquidity') :
            (await quoteAdd(sdk, connection, approvedPool.data, preview)).bundle,
          onProgress, completeMessage: 'Liquidity added.',
        });
      }
      sdk.clearPoolCache();
      const position = await sdk.getVerifiedPosition(preview.poolAddress, preview.positionAddress);
      if (position.positionData.owner.toBase58() !== context.walletAddress
        || position.positionData.lowerBinId !== preview.lowerBinId
        || position.positionData.upperBinId !== preview.upperBinId) {
        throw new Error('The position owner or fixed range changed. Review the deposit again.');
      }
      return runExecution(context, {
        intentId: `add_${preview.positionAddress}_${Date.now()}`,
        action: 'add_liquidity',
        poolAddress: preview.poolAddress,
        resourceAddress: preview.positionAddress,
        build: () => sdk.buildAddLiquidity({
          walletAddress: context.walletAddress!,
          poolAddress: preview.poolAddress,
          positionAddress: preview.positionAddress,
          tokenXAtomic: preview.tokenXAtomic,
          tokenYAtomic: preview.tokenYAtomic,
          minBinId: position.positionData.lowerBinId,
          maxBinId: position.positionData.upperBinId,
          strategy: preview.strategy,
        }),
        onProgress,
        completeMessage: 'Liquidity added.',
      });
    },
  };
}

async function runExecution(
  context: MeteoraPrepareContext,
  options: {
    intentId: string;
    action: 'claim' | 'remove_liquidity' | 'close_position' | 'add_liquidity';
    poolAddress: string;
    resourceAddress: string;
    build: () => Promise<MeteoraTransactionBundle>;
    onProgress?: (update: MeteoraExecutionUpdate) => void;
    completeMessage: string;
    reviewedAt?: string;
  },
): Promise<MeteoraExecuteResult> {
  assertMeteoraWalletNetwork(PACIFIC_ENV === 'testnet' ? 'devnet' : 'mainnet-beta');
  if (!context.walletAddress) throw new Error('Connect a Solana wallet before continuing.');
  const connection = isExecutionConnection(context.connection) ? context.connection : sdk.connection;
  // An email or Google wallet has no send: sign with it, then send here (#1083).
  const send = sendFor(context.wallet, connection);
  const wallet = {
    connected: context.wallet.connected,
    address: context.wallet.address,
    source: context.wallet.source === 'privy' ? 'privy' as const : 'mwa' as const,
    isPreparing: context.wallet.isPreparing,
    signAndSendTransaction: send
      ? async (transaction: Transaction) => normalizeWalletResult(await send(transaction))
      : undefined,
  };
  const controller = createMeteoraExecutionController({
    connection,
    pendingStore,
    getWalletSnapshot: () => {
      const current = context.getWalletSnapshot?.() ?? context.wallet;
      const currentSend = sendFor(current, connection);
      return {
        connected: current.connected,
        address: current.address,
        source: current.source === 'privy' ? 'privy' : 'mwa',
        isPreparing: current.isPreparing,
        signAndSendTransaction: currentSend
          ? async (transaction: Transaction) => normalizeWalletResult(await currentSend(transaction))
          : undefined,
      };
    },
  });

  const expiresAt = new Date((options.reviewedAt ? Date.parse(options.reviewedAt) : Date.now()) + 30_000).toISOString();
  const result = await controller.execute({
    intentId: options.intentId,
    network: 'mainnet-beta',
    poolAddress: options.poolAddress,
    action: options.action,
    expiresAt,
    wallet,
    build: async () => {
      // Drop even pending chart reads before rebuilding for the wallet.
      sdk.clearPoolCache();
      const bundle = await options.build();
      return {
        ...bundle,
        planId: bundle.plan?.planId,
        previewId: bundle.plan?.previewId ?? undefined,
        createdAt: bundle.plan?.createdAt,
        expiresAt: bundle.plan?.expiresAt ?? expiresAt,
        steps: undefined,
      };
    },
    reconcile: (reconcileContext) => sdk.isExecutionResourceVisible({
      action: reconcileContext.action,
      poolAddress: reconcileContext.poolAddress,
      resourceAddress: reconcileContext.resourceAddress,
    }),
    onProgress: (progress) => options.onProgress?.({
      ...executionUpdate(progress),
      confirmedMutation: confirmedMutation(progress, options, context.walletAddress),
    }),
  }).finally(() => sdk.clearPoolCache());

  return normalizeExecutionResult(result, options.completeMessage);
}

function normalizeWalletResult(value: unknown): string | { signature?: string | null } {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'signature' in value) {
    return value as { signature?: string | null };
  }
  throw new Error('The wallet did not return a transaction signature.');
}

function executionUpdate(progress: MeteoraExecutionProgress): MeteoraExecutionUpdate {
  return {
    state: operationState(progress.stage),
    message: progress.message,
    currentStep: progress.currentStep,
    totalSteps: progress.totalSteps,
    explorerUrl: progress.explorerUrls.at(-1),
  };
}

function operationState(stage: MeteoraExecutionStage): MeteoraExecutionUpdate['state'] {
  if (stage === 'building' || stage === 'validation') return 'building';
  if (stage === 'simulating') return 'simulating';
  if (stage === 'awaiting_wallet') return 'awaiting_wallet';
  if (stage === 'submitted') return 'submitted';
  if (stage === 'confirming') return 'confirming';
  if (stage === 'confirmed_syncing') return 'syncing';
  if (stage === 'complete') return 'success';
  if (stage === 'partially_complete') return 'partial';
  return 'error';
}

function normalizeExecutionResult(
  result: MeteoraExecutionResult,
  completeMessage: string,
): MeteoraExecuteResult {
  if (result.status === 'wallet_rejected') {
    return {
      state: 'cancelled',
      message: 'Wallet approval was cancelled. Your position is unchanged.',
      resourceAddress: result.resourceAddress ?? undefined,
    };
  }
  if (result.status === 'complete') {
    return {
      state: 'confirmed',
      message: completeMessage,
      signature: result.signatures.at(-1),
      explorerUrl: result.explorerUrls.at(-1),
      resourceAddress: result.resourceAddress ?? undefined,
    };
  }
  if (result.status === 'confirmed_syncing') {
    return {
      state: 'syncing',
      message: result.error?.message ?? 'Confirmed on-chain — syncing Meteora state.',
      signature: result.signatures.at(-1),
      explorerUrl: result.explorerUrls.at(-1),
      resourceAddress: result.resourceAddress ?? undefined,
    };
  }
  if (result.status === 'partially_complete') {
    return {
      state: 'partial',
      message: result.error?.message
        ?? 'An earlier transaction confirmed, but the remaining steps need recovery.',
      signature: result.signatures.at(-1),
      explorerUrl: result.explorerUrls.at(-1),
      resourceAddress: result.resourceAddress ?? undefined,
    };
  }
  if (result.status === 'confirmation_unknown' || result.pending?.status === 'confirmation_unknown') {
    return {
      state: 'submitted',
      message: result.error?.message
        ?? 'Transaction submitted; confirmation is still being checked.',
      signature: result.signatures.at(-1),
      explorerUrl: result.explorerUrls.at(-1),
      resourceAddress: result.resourceAddress ?? undefined,
    };
  }
  throw new Error(result.error?.message ?? 'Meteora execution did not complete.');
}

function isExecutionConnection(value: unknown): value is Connection {
  return !!value
    && typeof value === 'object'
    && 'getLatestBlockhash' in value
    && 'simulateTransaction' in value
    && 'getSignatureStatuses' in value;
}

export type { MeteoraPositionSummary, MeteoraClaimPreview, MeteoraRemovePreview };
