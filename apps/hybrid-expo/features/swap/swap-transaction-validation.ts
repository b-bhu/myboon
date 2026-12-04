import {
  PublicKey,
  VersionedTransaction,
  type AddressLookupTableAccount,
  type VersionedMessage,
} from '@solana/web3.js';
import nacl from 'tweetnacl';

/*
 * Transaction safety for a swap (docs/specs/wallet-swap-flow.md section 4, option A).
 *
 * Jupiter's /order picks the router per request (Metis, DFlow, OKX), so the app
 * does not try to recognise routers or accounts. The server already checks the
 * mints, amounts, taker and fee cap. Here the app keeps only what is cheap and
 * essential:
 *   1. the transaction decodes, the fee payer is the user's wallet and the
 *      wallet is the only required signer;
 *   2. a simulation before signing: it must succeed, the input token may go down
 *      by no more than the reviewed amount, the output token must go up by at
 *      least the minimum received, and no other balance of the user may go down;
 *   3. the transaction the wallet hands back is the one we reviewed (the wallet
 *      may add guard instructions or change the compute budget).
 */

const NATIVE_SOL_MINT = 'So11111111111111111111111111111111111111112';
const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';

/** Stable refusal values. Do not use provider error strings as branch keys. */
export const SWAP_VALIDATION_REFUSAL_CODES = {
  MALFORMED_TRANSACTION: 'MALFORMED_TRANSACTION',
  UNRESOLVED_ADDRESS_LOOKUP_TABLE: 'UNRESOLVED_ADDRESS_LOOKUP_TABLE',
  WRONG_FEE_PAYER: 'WRONG_FEE_PAYER',
  UNEXPECTED_REQUIRED_SIGNER: 'UNEXPECTED_REQUIRED_SIGNER',
  SIGNED_TRANSACTION_MISMATCH: 'SIGNED_TRANSACTION_MISMATCH',
  UNEXPECTED_WALLET_BALANCE_DECREASE: 'UNEXPECTED_WALLET_BALANCE_DECREASE',
  SIMULATION_FAILED: 'SIMULATION_FAILED',
  SIMULATED_OUTPUT_BELOW_MINIMUM: 'SIMULATED_OUTPUT_BELOW_MINIMUM',
  SIMULATED_INPUT_OUTSIDE_BOUNDS: 'SIMULATED_INPUT_OUTSIDE_BOUNDS',
  SIMULATED_NETWORK_COST_OUTSIDE_BOUNDS: 'SIMULATED_NETWORK_COST_OUTSIDE_BOUNDS',
  SIMULATION_DATA_UNAVAILABLE: 'SIMULATION_DATA_UNAVAILABLE',
} as const;

export type SwapValidationRefusalCode =
  (typeof SWAP_VALIDATION_REFUSAL_CODES)[keyof typeof SWAP_VALIDATION_REFUSAL_CODES];

export class SwapValidationRefusal extends Error {
  readonly code: SwapValidationRefusalCode;
  readonly details?: Record<string, unknown>;

  constructor(code: SwapValidationRefusalCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'SwapValidationRefusal';
    this.code = code;
    this.details = details;
  }
}

export interface ReviewedSwap {
  inputMint: string;
  outputMint: string;
  /** Atomic amount requested from the reviewed order. */
  inputAmountAtomic: string;
  /** Authoritative Jupiter minimum received. */
  minimumOutAmountAtomic: string;
  /** Upper input bound from the reviewed order (amount plus any provider fee in the input mint). */
  maximumInputAmountAtomic?: string;
  /** Lamport network cost the server disclosed (signature, priority fee, rent). */
  maximumNetworkCostLamports?: string;
}

function key(value: string | PublicKey): PublicKey {
  return value instanceof PublicKey ? value : new PublicKey(value);
}

function amount(value: string): bigint | null {
  if (!/^(?:0|[1-9][0-9]*)$/.test(value)) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

function malformed(message: string): SwapValidationRefusal {
  return new SwapValidationRefusal(SWAP_VALIDATION_REFUSAL_CODES.MALFORMED_TRANSACTION, message);
}

function decodeBase64(serialized: string): Buffer {
  if (typeof serialized !== 'string' || serialized.length === 0 || serialized.length % 4 === 1) {
    throw malformed('Serialized transaction is not valid base64.');
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(serialized)) throw malformed('Serialized transaction is not valid base64.');
  const bytes = Buffer.from(serialized, 'base64');
  if (bytes.length === 0) throw malformed('Serialized transaction is empty.');
  return bytes;
}

/**
 * Before the wallet prompt: the transaction decodes (legacy or v0), its fee
 * payer is the user's wallet and the wallet is the only required signer.
 */
export async function validateSwapTransactionForSigning(input: {
  transactionBase64: string;
  walletAddress: string | PublicKey;
}): Promise<{ transaction: VersionedTransaction }> {
  const wallet = key(input.walletAddress);
  let transaction: VersionedTransaction;
  try {
    transaction = VersionedTransaction.deserialize(decodeBase64(input.transactionBase64));
  } catch (error) {
    if (error instanceof SwapValidationRefusal) throw error;
    throw malformed('The swap transaction could not be decoded.');
  }
  const message = transaction.message;
  if (!message.staticAccountKeys[0]?.equals(wallet)) {
    throw new SwapValidationRefusal(
      SWAP_VALIDATION_REFUSAL_CODES.WRONG_FEE_PAYER,
      'The transaction fee payer is not the active wallet.',
    );
  }
  if (message.header.numRequiredSignatures !== 1) {
    throw new SwapValidationRefusal(
      SWAP_VALIDATION_REFUSAL_CODES.UNEXPECTED_REQUIRED_SIGNER,
      'The transaction needs a signer other than the active wallet.',
      { requiredSignatures: message.header.numRequiredSignatures },
    );
  }
  return { transaction };
}

export interface SimulatedTokenBalance {
  accountIndex?: number;
  mint: string;
  owner?: string;
  /** Normalized test shape; RPC responses instead use uiTokenAmount.amount. */
  amount?: string | number;
  uiTokenAmount?: { amount: string };
}

export interface SwapSimulationValue {
  err: unknown;
  preBalances?: (number | string | bigint)[];
  postBalances?: (number | string | bigint)[];
  preTokenBalances?: SimulatedTokenBalance[];
  postTokenBalances?: SimulatedTokenBalance[];
}

export interface SwapSimulationResponse {
  value: SwapSimulationValue;
}

export interface SimulatedTokenBalanceChange {
  mint: string;
  beforeAtomic: string;
  afterAtomic: string;
  deltaAtomic: string;
}

export interface SimulatedWalletBalanceChanges {
  nativeLamports: { before: string; after: string; delta: string };
  tokens: SimulatedTokenBalanceChange[];
}

export interface VerifiedSwapSimulation {
  ok: true;
  balanceChanges: SimulatedWalletBalanceChanges;
  outputAmountAtomic: string;
}

export interface RefusedSwapSimulation {
  ok: false;
  code: SwapValidationRefusalCode;
  message: string;
  details?: Record<string, unknown>;
}

export type SwapSimulationResult = VerifiedSwapSimulation | RefusedSwapSimulation;

function integerString(value: number | string | bigint | undefined): string {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value).toString() : '0';
  return value && /^-?[0-9]+$/.test(value) ? value : '0';
}

function tokenAmount(value: string | number): bigint {
  try {
    return BigInt(String(value));
  } catch {
    return 0n;
  }
}

function simulatedAmount(balance: SimulatedTokenBalance): bigint {
  return tokenAmount(balance.uiTokenAmount?.amount ?? balance.amount ?? '0');
}

type ReviewedBounds = Pick<
  ReviewedSwap,
  'inputMint' | 'outputMint' | 'inputAmountAtomic' | 'minimumOutAmountAtomic' | 'maximumInputAmountAtomic' | 'maximumNetworkCostLamports'
>;

/** Verify an RPC simulation and derive the wallet's exact balance changes. */
export function verifySwapSimulation(
  simulation: SwapSimulationResponse,
  options: { activeWallet: string | PublicKey; reviewed: ReviewedBounds },
): SwapSimulationResult {
  const wallet = key(options.activeWallet).toBase58();
  const value = simulation?.value;
  if (!value || (value.err !== null && value.err !== undefined)) {
    return {
      ok: false,
      code: SWAP_VALIDATION_REFUSAL_CODES.SIMULATION_FAILED,
      message: 'Swap simulation failed.',
      details: { err: value?.err ?? null },
    };
  }
  if (!value.preBalances || !value.postBalances || !value.preTokenBalances || !value.postTokenBalances) {
    return {
      ok: false,
      code: SWAP_VALIDATION_REFUSAL_CODES.SIMULATION_DATA_UNAVAILABLE,
      message: 'Simulation did not return token balance changes.',
    };
  }
  // The fee payer (account 0) is the wallet, so its lamports are the wallet's SOL.
  const beforeNative = BigInt(integerString(value.preBalances[0]));
  const afterNative = BigInt(integerString(value.postBalances[0]));
  const before = new Map<string, bigint>();
  const after = new Map<string, bigint>();
  for (const balance of value.preTokenBalances) {
    if (balance.owner === wallet) before.set(`${balance.accountIndex ?? balance.mint}:${balance.mint}`, simulatedAmount(balance));
  }
  for (const balance of value.postTokenBalances) {
    if (balance.owner === wallet) after.set(`${balance.accountIndex ?? balance.mint}:${balance.mint}`, simulatedAmount(balance));
  }
  const tokens: SimulatedTokenBalanceChange[] = [];
  const deltasByMint = new Map<string, bigint>();
  for (const tokenKey of new Set([...before.keys(), ...after.keys()])) {
    const mint = tokenKey.slice(tokenKey.indexOf(':') + 1);
    const beforeAmount = before.get(tokenKey) ?? 0n;
    const afterAmount = after.get(tokenKey) ?? 0n;
    tokens.push({
      mint,
      beforeAtomic: beforeAmount.toString(),
      afterAtomic: afterAmount.toString(),
      deltaAtomic: (afterAmount - beforeAmount).toString(),
    });
    deltasByMint.set(mint, (deltasByMint.get(mint) ?? 0n) + (afterAmount - beforeAmount));
  }

  const inputMint = key(options.reviewed.inputMint).toBase58();
  const outputMint = key(options.reviewed.outputMint).toBase58();
  const reviewedInput = amount(options.reviewed.inputAmountAtomic) ?? 0n;
  const maximumInput = amount(options.reviewed.maximumInputAmountAtomic ?? options.reviewed.inputAmountAtomic) ?? reviewedInput;
  const maximumNetworkCost = amount(options.reviewed.maximumNetworkCostLamports ?? '0') ?? 0n;
  const minimum = amount(options.reviewed.minimumOutAmountAtomic) ?? 0n;
  const nativeDelta = afterNative - beforeNative;
  const inputIsNative = inputMint === NATIVE_SOL_MINT;
  const outputIsNative = outputMint === NATIVE_SOL_MINT;

  // No other token balance of the user may go down.
  const unexpectedLosses = [...deltasByMint.entries()].filter(
    ([mint, mintDelta]) => mint !== inputMint && mint !== outputMint && mintDelta < 0n,
  );
  if (unexpectedLosses.length > 0) {
    return {
      ok: false,
      code: SWAP_VALIDATION_REFUSAL_CODES.UNEXPECTED_WALLET_BALANCE_DECREASE,
      message: 'Simulation would reduce an asset outside the swap pair.',
      details: { losses: unexpectedLosses.map(([mint, mintDelta]) => ({ mint, deltaAtomic: mintDelta.toString() })) },
    };
  }

  // The input token goes down by no more than the reviewed amount. For SOL the
  // network cost the server disclosed is allowed on top.
  const inputSpent = inputIsNative ? -nativeDelta : -(deltasByMint.get(inputMint) ?? 0n);
  const inputLimit = inputIsNative ? maximumInput + maximumNetworkCost : maximumInput;
  if (inputSpent > inputLimit) {
    return {
      ok: false,
      code: SWAP_VALIDATION_REFUSAL_CODES.SIMULATED_INPUT_OUTSIDE_BOUNDS,
      message: 'Simulation input spend is above the reviewed amount.',
      details: { inputSpentAtomic: inputSpent.toString(), limitAtomic: inputLimit.toString() },
    };
  }
  // Native SOL is a balance of the user too: only the disclosed network cost may leave it.
  const nativeLoss = nativeDelta < 0n ? -nativeDelta : 0n;
  if (!inputIsNative && nativeLoss > maximumNetworkCost) {
    return {
      ok: false,
      code: SWAP_VALIDATION_REFUSAL_CODES.SIMULATED_NETWORK_COST_OUTSIDE_BOUNDS,
      message: 'Simulation network cost is above the disclosed amount.',
      details: { nativeLossLamports: nativeLoss.toString(), maximumNetworkCostLamports: maximumNetworkCost.toString() },
    };
  }
  // The output token goes up by at least the minimum received.
  const outputAmount = outputIsNative ? nativeDelta + maximumNetworkCost : deltasByMint.get(outputMint) ?? 0n;
  if (outputAmount < minimum) {
    return {
      ok: false,
      code: SWAP_VALIDATION_REFUSAL_CODES.SIMULATED_OUTPUT_BELOW_MINIMUM,
      message: 'Simulation output is below the minimum received.',
      details: { outputAmountAtomic: outputAmount.toString(), minimumOutAmountAtomic: minimum.toString() },
    };
  }
  return {
    ok: true,
    outputAmountAtomic: (outputIsNative ? nativeDelta : deltasByMint.get(outputMint) ?? 0n).toString(),
    balanceChanges: {
      nativeLamports: {
        before: beforeNative.toString(),
        after: afterNative.toString(),
        delta: nativeDelta.toString(),
      },
      tokens,
    },
  };
}

type SimulatingConnection = {
  simulateTransaction: (
    transaction: VersionedTransaction,
    config?: { sigVerify?: boolean },
  ) => Promise<SwapSimulationResponse>;
};

/** Simulate through the injected RPC. An RPC failure is "unavailable", never a pass. */
export async function simulateAndVerifySwap(
  transaction: VersionedTransaction,
  connection: SimulatingConnection,
  options: { activeWallet: string | PublicKey; reviewed: ReviewedBounds },
): Promise<SwapSimulationResult> {
  try {
    // sigVerify is off: the order is not signed yet.
    return verifySwapSimulation(await connection.simulateTransaction(transaction, { sigVerify: false }), options);
  } catch {
    return {
      ok: false,
      code: SWAP_VALIDATION_REFUSAL_CODES.SIMULATION_DATA_UNAVAILABLE,
      message: 'Simulation infrastructure is unavailable.',
    };
  }
}

/** Executor-facing simulation adapter: throws the typed refusal. */
export async function simulateValidatedSwap(input: {
  transaction: VersionedTransaction;
  connection: SimulatingConnection;
  walletAddress: string | PublicKey;
  inputMint: string;
  outputMint: string;
  inputAmountAtomic: string;
  maximumInputAmountAtomic: string;
  maximumNetworkCostLamports: string;
  minimumOutAmountAtomic: string;
}): Promise<{ balanceChanges: SimulatedWalletBalanceChanges }> {
  const result = await simulateAndVerifySwap(input.transaction, input.connection, {
    activeWallet: input.walletAddress,
    reviewed: {
      inputMint: input.inputMint,
      outputMint: input.outputMint,
      inputAmountAtomic: input.inputAmountAtomic,
      minimumOutAmountAtomic: input.minimumOutAmountAtomic,
      maximumInputAmountAtomic: input.maximumInputAmountAtomic,
      maximumNetworkCostLamports: input.maximumNetworkCostLamports,
    },
  });
  if (!result.ok) throw new SwapValidationRefusal(result.code, result.message, result.details);
  return { balanceChanges: result.balanceChanges };
}

interface ResolvedInstruction {
  program: string;
  accounts: string[];
  data: Buffer;
}

type LookupConnection = {
  getAddressLookupTable: (
    address: PublicKey,
  ) => Promise<{ value: AddressLookupTableAccount | null } | AddressLookupTableAccount | null>;
};

/** Instructions with their real account keys (lookup tables resolved), compute-budget ones left out. */
async function resolvedInstructions(
  message: VersionedMessage,
  connection: LookupConnection,
): Promise<ResolvedInstruction[]> {
  const tables: AddressLookupTableAccount[] = [];
  for (const lookup of message.addressTableLookups) {
    let result: { value: AddressLookupTableAccount | null } | AddressLookupTableAccount | null;
    try {
      result = await connection.getAddressLookupTable(lookup.accountKey);
    } catch {
      result = null;
    }
    const table = result && 'value' in result ? result.value : result;
    if (!table || !table.state || !Array.isArray(table.state.addresses)) {
      throw new SwapValidationRefusal(
        SWAP_VALIDATION_REFUSAL_CODES.UNRESOLVED_ADDRESS_LOOKUP_TABLE,
        'A transaction address lookup table could not be resolved.',
      );
    }
    tables.push(table);
  }
  const keys = message.getAccountKeys({ addressLookupTableAccounts: tables });
  const at = (index: number) => keys.get(index)?.toBase58() ?? '';
  return message.compiledInstructions
    .map((item) => ({
      program: at(item.programIdIndex),
      accounts: item.accountKeyIndexes.map(at),
      data: Buffer.from(item.data),
    }))
    .filter((item) => item.program !== COMPUTE_BUDGET_PROGRAM);
}

function sameInstruction(left: ResolvedInstruction, right: ResolvedInstruction): boolean {
  return (
    left.program === right.program &&
    left.accounts.length === right.accounts.length &&
    left.accounts.every((account, index) => account === right.accounts[index]) &&
    left.data.equals(right.data)
  );
}

/**
 * Accept the wallet-returned transaction. Wallets such as Phantom and Solflare
 * may append guard instructions or change the compute budget, so the bytes need
 * not match what we reviewed. It is accepted when: the wallet's signature is
 * valid for the message it returned; the fee payer is still the wallet and the
 * wallet is still the only required signer; and every instruction of the
 * reviewed transaction (compute-budget ones aside) is still there, in order.
 */
export async function finalizeWalletSignedSwapTransaction(input: {
  reviewedTransactionBase64: string;
  signedTransaction: VersionedTransaction;
  walletAddress: string | PublicKey;
  connection: LookupConnection;
}): Promise<VersionedTransaction> {
  const reviewedTransaction = VersionedTransaction.deserialize(decodeBase64(input.reviewedTransactionBase64));
  const reviewedMessage = Buffer.from(reviewedTransaction.message.serialize());
  const signedMessage = Buffer.from(input.signedTransaction.message.serialize());
  const signature = input.signedTransaction.signatures[0];
  const wallet = key(input.walletAddress);

  if (!signature || signature.length !== 64 || signature.every((byte) => byte === 0)) {
    throw malformed('The wallet did not return a valid transaction signature.');
  }
  if (!nacl.sign.detached.verify(signedMessage, signature, wallet.toBytes())) {
    throw malformed('The wallet returned an invalid transaction signature.');
  }
  if (signedMessage.equals(reviewedMessage)) return input.signedTransaction;

  const signedKeys = input.signedTransaction.message.staticAccountKeys;
  if (!signedKeys[0]?.equals(wallet)) {
    throw new SwapValidationRefusal(
      SWAP_VALIDATION_REFUSAL_CODES.WRONG_FEE_PAYER,
      'The signed transaction fee payer is not the active wallet.',
    );
  }
  if (input.signedTransaction.message.header.numRequiredSignatures !== 1) {
    throw new SwapValidationRefusal(
      SWAP_VALIDATION_REFUSAL_CODES.UNEXPECTED_REQUIRED_SIGNER,
      'The signed transaction needs a signer other than the active wallet.',
    );
  }
  const original = await resolvedInstructions(reviewedTransaction.message, input.connection);
  const returned = await resolvedInstructions(input.signedTransaction.message, input.connection);
  let next = 0;
  for (const instruction of returned) {
    if (next < original.length && sameInstruction(instruction, original[next])) next += 1;
  }
  if (next !== original.length) {
    throw new SwapValidationRefusal(
      SWAP_VALIDATION_REFUSAL_CODES.SIGNED_TRANSACTION_MISMATCH,
      'The signed transaction does not contain the reviewed swap instructions.',
      { matched: next, expected: original.length },
    );
  }
  return input.signedTransaction;
}
