import { confirmedMutation } from './meteora.create-progress';
import { quoteAdd } from './meteora.manage-add';
import { createSwipePreparation, type SwipePreparation } from './meteora.swipe-preparation';
import { MeteoraDataApiClient, type MeteoraTransactionBundle } from '@myboon/shared/meteora';
import { quoteManage, type ManageEstimate } from './meteora.manage-estimate';
import { positionSdk as sdk } from './meteora.position-sdk.native';
import { PACIFIC_ENV } from '@/features/perps/pacific.config';
import { assertMeteoraWalletNetwork } from './meteora.network';
import { executionUpdate, executionWallet, isExecutionConnection, normalizeExecutionResult } from './meteora.execution-adapter';
import {
  createMeteoraExecutionController,
  createMeteoraPendingStore,
  createNativeMeteoraPendingStorage,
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
      const connection = isExecutionConnection(context.connection) ? context.connection : sdk.connection;
      const { estimate, bundle } = await quoteAdd(sdk, connection, context.pool, preview);
      preview.estimate = estimate;
      swipe?.save(context, preview, bundle);
      return preview;
    },

    async executeAdd(context, preview, onProgress) {
      if (!preview.estimate || preview.estimate.displayOnly) throw new Error('Review the deposit again.');
      if (!context.walletAddress || context.walletAddress !== preview.walletAddress
        || context.pool.address !== preview.poolAddress) throw new Error('The wallet or pool changed. Review the deposit again.');
      approvalClient.clearCache();
      const approvedPool = await approvalClient.getPool(preview.poolAddress);
      if (!approvedPool.data.approvedByMeteora || approvedPool.data.address !== preview.poolAddress
        || approvedPool.freshness.state === 'stale') {
        throw new Error('This pool is no longer approved with fresh Meteora data. Refresh before execution.');
      }
      const connection = isExecutionConnection(context.connection) ? context.connection : sdk.connection;
      return runExecution(context, {
        intentId: `add_${preview.positionAddress}_${Date.now()}`,
        action: 'add_liquidity', poolAddress: preview.poolAddress, resourceAddress: preview.positionAddress,
        reviewedAt: preview.estimate.asOf,
        build: async () => swipe ? swipe.take(context, preview, 'add_liquidity') :
          (await quoteAdd(sdk, connection, approvedPool.data, preview)).bundle,
        onProgress, completeMessage: 'Liquidity added.',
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
    reviewedAt: string;
  },
): Promise<MeteoraExecuteResult> {
  assertMeteoraWalletNetwork(PACIFIC_ENV === 'testnet' ? 'devnet' : 'mainnet-beta');
  if (!context.walletAddress) throw new Error('Connect a Solana wallet before continuing.');
  const connection = isExecutionConnection(context.connection) ? context.connection : sdk.connection;
  // An email or Google wallet has no send: sign with it, then send here (#1083).
  const wallet = executionWallet(context.wallet, connection);
  const controller = createMeteoraExecutionController({
    connection,
    pendingStore,
    getWalletSnapshot: () => executionWallet(context.getWalletSnapshot?.() ?? context.wallet, connection),
  });

  const expiresAt = new Date(Date.parse(options.reviewedAt) + 30_000).toISOString();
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

export type { MeteoraPositionSummary, MeteoraClaimPreview, MeteoraRemovePreview };
