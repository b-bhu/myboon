import { requireEntry } from '@/lib/app-availability';
/**
 * Move step: run a Solana swap as one leg of a Move run (docs/specs/
 * wallet-move-flow.md section 2 "swap"). The same pieces and the same safety
 * checks as the Swap screen's controller (useSwapController swap()), without
 * React state: build the order for the wallet, validate it, simulate the
 * reviewed amounts, ask the wallet to sign, finalize, execute. Failures
 * reduce to the Move leg outcomes from move-errors.ts: MoveStepCancelled
 * (the user closed or rejected the wallet prompt), MoveStepFailed (step
 * 'swap', only describeSwapError's plain words) and MoveStepUnknown (the
 * execute outcome never settled; carries the signature so the caller can
 * keep tracking it).
 */

import { Connection, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { createSwapOrder, executeSwap } from '@/features/swap/swap.api';
import {
  describeSwapError,
  SwapExecutionError,
  warnSwapError,
} from '@/features/swap/swap.errors';
import {
  finalizeWalletSignedSwapTransaction,
  simulateValidatedSwap,
  validateSwapTransactionForSigning,
} from '@/features/swap/swap-transaction-validation';
import type { SwapExecuteResponse, SwapOrderRequest, SwapOrderResponse } from '@/features/swap/swap.types';
import {
  MoveStepCancelled,
  MoveStepFailed,
  MoveStepUnknown,
} from '@/features/wallet/move/move-errors';

export { MoveStepCancelled, MoveStepFailed, MoveStepUnknown };

export interface MoveSwapStepWallet {
  address: string;
  signTransaction: (transaction: VersionedTransaction) => Promise<VersionedTransaction>;
}

export interface MoveSwapStepInput {
  inputMint: string;
  outputMint: string;
  amountAtomic: string;
  slippageBps?: number;
  wallet: MoveSwapStepWallet;
  beforeSubmit?: (signature: string, lastValidBlockHeight?: number) => Promise<void>;
  connection: Connection;
}

/** Optional seams for Move tests. Production callers omit this object. */
export interface MoveSwapStepDependencies {
  createSwapOrder?: typeof createSwapOrder;
  executeSwap?: typeof executeSwap;
  validateSwapTransactionForSigning?: typeof validateSwapTransactionForSigning;
  simulateValidatedSwap?: typeof simulateValidatedSwap;
  finalizeWalletSignedSwapTransaction?: typeof finalizeWalletSignedSwapTransaction;
}

export interface MoveSwapStepResult {
  signature: string;
  outputAmountAtomic: string | null;
}

function notSignable(): Error {
  return new Error('The server did not return a signable transaction.');
}

// The order's reviewed bounds for the simulation, byte-for-byte the logic of
// the Swap controller's maximumReviewedInput / maximumReviewedNetworkCost:
// useSwapController.ts cannot be imported here (it pulls in react-native and
// is a screen controller), so keep these two in sync with it if it changes.

// The SOL the Swap screen asks the user to keep for fees; the controller's
// same fallback when the server disclosed no network cost (5 million lamports).
const SWAP_SOL_FEE_RESERVE_LAMPORTS = 5_000_000n;

function sumAtomicStrings(...values: (string | null)[]): string {
  return values.reduce<bigint>((total, value) => total + BigInt(value ?? '0'), 0n).toString();
}

function maximumReviewedInput(order: Extract<SwapOrderResponse, { kind: 'signable' }>): string {
  return sumAtomicStrings(
    order.inAmountAtomic,
    order.fees.providerFeeMint === order.inputMint ? order.fees.providerFeeAtomic : null,
  );
}

/**
 * The SOL the server disclosed for network cost (signature, priority fee,
 * account rent). Disclosed none: fall back to the fee reserve so a route is
 * not refused for a missing number.
 */
function maximumReviewedNetworkCost(order: Extract<SwapOrderResponse, { kind: 'signable' }>): string {
  const { signatureFeeLamports, priorityFeeLamports, rentFeeLamports } = order.fees;
  if (signatureFeeLamports === null && priorityFeeLamports === null && rentFeeLamports === null)
    return SWAP_SOL_FEE_RESERVE_LAMPORTS.toString();
  return sumAtomicStrings(signatureFeeLamports, priorityFeeLamports, rentFeeLamports);
}

export async function runSwapStep(
  input: MoveSwapStepInput,
  deps: MoveSwapStepDependencies = {},
): Promise<MoveSwapStepResult> {
  const { inputMint, outputMint, amountAtomic, slippageBps, wallet, connection } = input;
  const buildOrder = deps.createSwapOrder ?? createSwapOrder;
  const validateTransaction =
    deps.validateSwapTransactionForSigning ?? validateSwapTransactionForSigning;
  const simulateTransaction = deps.simulateValidatedSwap ?? simulateValidatedSwap;
  const finalizeTransaction =
    deps.finalizeWalletSignedSwapTransaction ?? finalizeWalletSignedSwapTransaction;
  const submitSwap = deps.executeSwap ?? executeSwap;

  // Order, validate and simulate before the wallet prompt; sign, finalize and
  // execute after. stage drives only words: the plain-text table in
  // swap.errors.ts and the one stage where a wallet popup close is a cancel.
  let stage: 'build' | 'sign' | 'send' = 'build';
  try {
    requireEntry('swap');
    const orderRequest: SwapOrderRequest = {
      inputMint,
      outputMint,
      amountAtomic,
      ...(slippageBps === undefined ? {} : { slippageBps }),
      taker: wallet.address,
    };
    const order = await buildOrder(orderRequest);
    if (order.kind !== 'signable') throw notSignable();
    const validated = await validateTransaction({
      transactionBase64: order.transaction,
      walletAddress: wallet.address,
    });
    await simulateTransaction({
      transaction: validated.transaction,
      connection,
      walletAddress: wallet.address,
      inputMint: order.inputMint,
      outputMint: order.outputMint,
      inputAmountAtomic: order.inAmountAtomic,
      maximumInputAmountAtomic: maximumReviewedInput(order),
      maximumNetworkCostLamports: maximumReviewedNetworkCost(order),
      minimumOutAmountAtomic: order.minimumOutAmountAtomic,
    });
    stage = 'sign';
    const unsigned = VersionedTransaction.deserialize(Buffer.from(order.transaction, 'base64'));
    const reviewedBlockhash = unsigned.message.recentBlockhash;
    const walletSigned = await wallet.signTransaction(unsigned);
    stage = 'send';
    const signed = await finalizeTransaction({
      reviewedTransactionBase64: order.transaction,
      signedTransaction: walletSigned,
      walletAddress: wallet.address,
      connection,
    });
    const signature = bs58.encode(signed.signatures[0]);
    // A wallet can refresh the blockhash. The order expiry only applies to
    // the original one. Save the signed receipt before the request can leave.
    const height = Number(order.lastValidBlockHeight);
    await input.beforeSubmit?.(signature,
      signed.message.recentBlockhash === reviewedBlockhash && Number.isSafeInteger(height) && height > 0
        ? height : undefined);
    // The wallet signed: from here the transaction can only be sent (#1060).
    // A submit answer that never arrives is MoveStepUnknown(signature) — the
    // outcome is unknown, never the money-safe Failed, whose Retry builds
    // and swaps a second order. A definite on-chain failure result below
    // stays Failed: the chain reported the transaction reverted.
    let result: SwapExecuteResponse;
    try {
      result = await submitSwap({
        signedTransaction: Buffer.from(signed.serialize()).toString('base64'),
        requestId: order.requestId,
        lastValidBlockHeight: order.lastValidBlockHeight,
      });
    } catch (submitError) {
      warnSwapError(stage, submitError);
      throw new MoveStepUnknown(signature);
    }
    if (result.outcome === 'confirmed') {
      return {
        signature: result.signature ?? signature,
        outputAmountAtomic:
          result.outputAmountResultAtomic ?? result.totalOutputAmountAtomic ?? null,
      };
    }
    if (result.outcome === 'failed') {
      throw new SwapExecutionError(result.message ?? 'The transaction failed on Solana.', result.code);
    }
    // The request went out and the answer was lost or never settled: the Move
    // run records the signature and keeps tracking it.
    throw new MoveStepUnknown(result.signature ?? signature);
  } catch (error) {
    if (error instanceof MoveStepUnknown) throw error;
    // Raw validator, API and RPC strings never reach the Move run record or the screen.
    warnSwapError(stage, error);
    const plain = describeSwapError(error, stage);
    if (plain.kind === 'rejected') {
      // Closing or rejecting the wallet popup is not an error: nothing changed.
      throw new MoveStepCancelled();
    }
    throw new MoveStepFailed(
      'swap',
      [plain.reason, plain.action].map((part) => part.trim()).filter(Boolean).join(' '),
    );
  }
}
