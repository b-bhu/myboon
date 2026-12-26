import {
  buildReferralActivationTransaction,
  referralActivationExchangeAccountsFromSnapshot,
  type RegisterIxInstruction,
} from '@ellipsis-labs/rise'
import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createSolanaRpc,
  createTransactionMessage,
  getSignatureFromTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type BlockhashLifetimeConstraint,
  type Transaction,
  type Base64EncodedWireTransaction,
  type TransactionMessageBytesBase64,
} from '@solana/kit'
import { check, IntentError } from './accounts.js'
import { PhoenixUpstreamError, type PhoenixUpstream } from './upstream.js'
import type { Journal, Pending } from './journal.js'

export function compile(
  authority: string,
  instructions: RegisterIxInstruction[],
  lifetime: BlockhashLifetimeConstraint,
) {
  const ixs = instructions.map((ix) => ({
    programAddress: address(ix.programId),
    data: Uint8Array.from(ix.data),
    accounts: ix.keys.map((k) => ({
      address: address(k.pubkey),
      role: (k.isSigner ? 2 : 0) + (k.isWritable ? 1 : 0),
    })),
  }))
  return compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(address(authority), m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
      (m) => appendTransactionMessageInstructions(ixs, m),
    ),
  )
}
export function wire(tx: Transaction) {
  const data = getTransactionEncoder().encode(tx)
  check(data.length <= 1232, 'TRANSACTION_TOO_LARGE')
  return Buffer.from(data).toString('base64') as Base64EncodedWireTransaction
}
export const message = (tx: Transaction) =>
  Buffer.from(tx.messageBytes).toString('base64') as TransactionMessageBytesBase64

export async function buildRegistration(
  up: PhoenixUpstream,
  authority: string,
  traderPda: string,
  missing: boolean,
  lifetime: BlockhashLifetimeConstraint,
  standard: boolean,
  requireReferral = false,
) {
  const api = up.getRawSdkClient().api,
    code = up.config.referralCode?.trim()
  check(!requireReferral || (code && !standard), 'REFERRAL_UNAVAILABLE', 409)
  // User-funded activation uses the trader's signature and the Phoenix onboarder.
  // Only the deprecated /v1/referral/activate endpoint used a bearer session.
  if (code && !standard) {
    try {
      const built = await buildReferralActivationTransaction({
        referralCode: code,
        traderAuthority: authority,
        recentBlockhash: lifetime.blockhash,
        includeRegisterTrader: missing,
        feePayer: authority,
        permission: await up.fetchJson('/v1/referral/activation-permission'),
        exchangeAccounts: await referralActivationExchangeAccountsFromSnapshot(
          (await api.exchange().getSnapshot()).exchange,
        ),
      })
      check(built.traderPda === traderPda, 'ACCOUNT_MISMATCH')
      return { kind: 'referral' as const, tx: built.transaction, code }
    } catch (e) {
      if (e instanceof IntentError) throw e
      throw new IntentError('REFERRAL_UNAVAILABLE_OFFER_STANDARD', 409)
    }
  }
  const result = await api.exchange().buildRegisterIxs({ traderAuthority: authority, txFeePayer: authority })
  check(
    result.traderPda === traderPda &&
      result.txFeePayer === authority &&
      result.includeRegisterTrader === missing,
    'REFRESH_REGISTRATION',
    409,
  )
  return { kind: 'standard' as const, tx: compile(authority, result.instructions, lifetime) }
}

export async function disclosure(up: PhoenixUpstream, tx: Transaction, missing: boolean, pda: string) {
  const rpc = createSolanaRpc(up.config.rpcUrl)
  const fee = (await rpc.getFeeForMessage(message(tx), { commitment: 'confirmed' }).send()).value
  check(fee !== null, 'EXPIRED_BLOCKHASH', 409)
  // Read the post-simulation PDA balance for newly allocated rent. No signing
  // or submission is performed here.
  const sim = await rpc
    .simulateTransaction(wire(tx), {
      encoding: 'base64',
      sigVerify: false,
      commitment: 'confirmed',
      accounts: { encoding: 'base64', addresses: [address(pda)] },
    })
    .send()
  check(!sim.value.err, 'REGISTRATION_SIMULATION_FAILED')
  const rent = missing ? sim.value.accounts?.[0]?.lamports : 0n
  check(rent !== undefined, 'RENT_UNAVAILABLE', 503)
  return { feeLamports: String(fee), rentLamports: String(rent) }
}

export async function submitRegistration(
  up: PhoenixUpstream,
  journal: Journal,
  authority: string,
  p: Pending,
  transaction: string,
) {
  check(p.kind === 'standard' || p.kind === 'referral', 'REGISTRATION_REQUIRED', 409)
  if (p.submitted) return { status: 'reconcile', signature: p.signature }
  const tx = getTransactionDecoder().decode(Buffer.from(transaction, 'base64'))
  check(message(tx) === p.message && tx.signatures[address(authority)], 'SIGNATURE_OR_MESSAGE_MISMATCH', 400)
  const submitting = { ...p, submitted: true, signature: getSignatureFromTransaction(tx) }
  journal.replace(authority, p, submitting)
  let result: { signature?: string }
  try {
    result =
      p.kind === 'referral'
        ? await up.fetchJson('/v1/referral/activate-tx', {
            method: 'POST',
            body: {
              referral_code: p.code,
              trader_authority: authority,
              trader_pda_index: 0,
              trader_subaccount_index: 0,
              recent_blockhash: p.blockhash,
              transaction,
            },
          })
        : await up.fetchJson('/v1/exchange/send-register-ixs', {
            method: 'POST',
            body: { traderAuthority: authority, txFeePayer: authority, transaction },
          })
  } catch (e) {
    if (
      e instanceof PhoenixUpstreamError &&
      [400, 422].includes(e.status) &&
      p.kind === 'referral' &&
      /invalid.referral|exhausted|referral.*ineligible/i.test(e.upstreamBody)
    ) {
      throw new IntentError('REFERRAL_INVALID_OFFER_STANDARD_AFTER_EXPIRY', 409)
    }
    throw new IntentError('RECONCILE_REGISTRATION', 409)
  }
  check(!result.signature || result.signature === submitting.signature, 'RECONCILE_REGISTRATION', 409)
  return { status: 'reconcile', signature: submitting.signature }
}
