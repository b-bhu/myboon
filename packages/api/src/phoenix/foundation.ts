import { Hono } from 'hono'
import { getTransactionDecoder, address, createSolanaRpc, signature } from '@solana/kit'
import type { RegisterIxInstruction } from '@ellipsis-labs/rise'
import { z } from 'zod'
import { fresh, check, discover, IntentError, type snapshot } from './accounts.js'
import { idle, intentSchema, order } from './orders.js'
import { buildRegistration, compile, disclosure, message, submitRegistration, wire } from './onboarding.js'
import { Journal } from './journal.js'
import type { PhoenixUpstream } from './upstream.js'
import { parseUsdcAmountAtomic } from './request.js'
import { sdkAuthority, sdkInstructionBuilderResponse } from './sdk.js'

const owner = z.object({ authority: z.string().min(32).max(44) })
const transfer = owner
  .extend({
    action: z.enum(['deposit', 'withdraw', 'add', 'remove', 'sweep']),
    subaccountIndex: z.number().int().min(0).max(255),
    amountUsdc: z.string().max(20).optional(),
  })
  .strict()

export async function funds(
  up: PhoenixUpstream,
  state: ReturnType<typeof snapshot> & { withdrawalsAvailable?: boolean },
  i: z.infer<typeof transfer>,
) {
  const a = state.accounts.find((x) => x.subaccountIndex === i.subaccountIndex)
  const cross = state.accounts.find((x) => x.subaccountIndex === 0)
  check(a && cross && state.status === 'ready', 'ACCOUNT_UNAVAILABLE')
  const authority = sdkAuthority(state.authority),
    n = i.subaccountIndex
  const ixs = up.getRawSdkClient().ixs
  const account = { authority, traderPdaIndex: 0, traderSubaccountIndex: n }
  if (i.action === 'sweep') {
    check(n && idle(a) && a.depositedUsdc > 0 && !i.amountUsdc, 'NOT_SWEEPABLE')
    return ixs.buildTransferCollateralChildToParent({ authority, traderPdaIndex: 0, childSubaccountIndex: n })
  }
  const amount = parseUsdcAmountAtomic(i.amountUsdc)
  check(amount && amount <= BigInt(Number.MAX_SAFE_INTEGER), 'INVALID_AMOUNT')
  if (i.action === 'deposit') {
    check(!n, 'DEPOSIT_TO_CROSS')
    return ixs.buildDepositIxs({ ...account, amount })
  }
  const source = i.action === 'add' ? cross : a
  check(
    source.withdrawableUsdc !== null &&
      source.withdrawableUsdc >= Number(amount) / 1e6 &&
      !source.escrowRequests?.length,
    'INSUFFICIENT_WITHDRAWABLE',
  )
  if (i.action === 'withdraw') {
    check(!n, 'WITHDRAW_FROM_CROSS')
    check(state.withdrawalsAvailable, 'WITHDRAWALS_PAUSED')
    check(
      !a.cooldownStatus || state.head >= a.cooldownStatus.lastDepositSlot + a.cooldownStatus.cooldownPeriodInSlots,
      'WITHDRAWAL_COOLDOWN',
    )
    return ixs.buildWithdrawIxs({ ...account, amount })
  }
  check(n, 'CHILD_REQUIRED')
  return ixs.buildTransferCollateral({
    authority,
    traderPdaIndex: 0,
    srcSubaccountIndex: i.action === 'add' ? 0 : n,
    dstSubaccountIndex: i.action === 'add' ? n : 0,
    amount,
  })
}

export function foundation(up: PhoenixUpstream) {
  const routes = new Hono()
  let db: Journal | undefined
  function journal() {
    check(up.config.journalPath, 'JOURNAL_NOT_CONFIGURED', 503)
    return (db ??= new Journal(up.config.journalPath))
  }
  routes.onError((err, c) => {
    if (err instanceof IntentError) return c.json({ code: err.code }, err.status)
    if (err instanceof z.ZodError || err instanceof SyntaxError) return c.json({ code: 'INVALID_INPUT' }, 400)
    return c.json({ status: 'unavailable', code: 'PHOENIX_UNAVAILABLE' }, 503)
  })
  routes.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })
  routes.get('/accounts/:authority', async (c) => {
    const authority = address(c.req.param('authority'))
    const state = await discover(up, authority)
    const pending = up.config.journalPath ? journal().read(authority) : null
    const sig = c.req.query('signature') ?? pending?.payload.signature
    const rpc = createSolanaRpc(up.config.rpcUrl)
    const status = sig
      ? (await rpc.getSignatureStatuses([signature(sig)], { searchTransactionHistory: true }).send()).value[0]
      : null
    if (status && !status.err)
      check(
        state.head >= Number(status.slot) && (!('slot' in state) || state.slot >= Number(status.slot)),
        'REFRESH_PENDING',
        409,
      )
    let done = false
    // A signature alone must never release another draft's reservation.
    if (
      pending &&
      sig &&
      status?.confirmationStatus === 'finalized' &&
      'accounts' in state &&
      state.slot >= Number(status.slot)
    ) {
      const tx = await rpc
        .getTransaction(signature(sig), {
          encoding: 'base64',
          commitment: 'finalized',
          maxSupportedTransactionVersion: 0,
        })
        .send()
      if (
        tx &&
        message(getTransactionDecoder().decode(Buffer.from(tx.transaction[0], 'base64'))) ===
          pending.payload.message
      ) {
        journal().clearConfirmed(authority, pending.payload)
        done = true
      }
    }
    const height = pending ? Number(await rpc.getBlockHeight({ commitment: 'finalized' }).send()) : 0
    return c.json({
      ...state,
      pending:
        !done && pending && pending.expiry >= height
          ? { kind: pending.payload.kind, expiry: pending.expiry, signature: pending.payload.signature }
          : null,
      confirmation: status?.err ? 'failed' : (status?.confirmationStatus ?? null),
    })
  })
  routes.post('/:kind', async (c) => {
    const kind = z.enum(['registration', 'submit', 'order', 'transfer', 'preview']).parse(c.req.param('kind'))
    const body = await c.req.json()
    const authority = address(owner.parse(body).authority)
    const auth = c.req.header('X-Phoenix-Authorization')
    const rpc = createSolanaRpc(up.config.rpcUrl)
    const state = await discover(up, authority)
    const height = Number(await rpc.getBlockHeight({ commitment: 'finalized' }).send())
    if (kind === 'preview') {
      check('accounts' in state, 'ACTIVATION_REQUIRED', 409)
      const { preview, builder, account } = await order(up, state, intentSchema.parse(body))
      return c.json({ preview, builder, account, slot: state.slot })
    }
    const store = journal()
    const pending = store.read(authority)
    if (kind === 'registration' || kind === 'submit') {
      if (state.status === 'ready') return c.json({ status: 'ready' })
      check(state.status !== 'restricted', 'RESTRICTED')
      if (kind === 'submit') {
        const input = owner
          .extend({ transaction: z.string().max(1644) })
          .strict()
          .parse(body)
        check(pending && pending.expiry >= height, 'EXPIRED_REGISTRATION', 409)
        return c.json(await submitRegistration(up, store, authority, pending.payload, input.transaction, auth))
      }
    }
    check(!pending || pending.expiry < height, 'INTENT_PENDING', 409)
    const lifetime = (await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()).value
    const expiry = Number(lifetime.lastValidBlockHeight)
    if (kind === 'registration') {
      const { standard } = owner
        .extend({ standard: z.boolean().default(false) })
        .strict()
        .parse(body)
      const built = await buildRegistration(
        up,
        authority,
        state.traderPda,
        state.status === 'unregistered',
        lifetime,
        standard,
        auth,
      )
      const fees = await disclosure(up, built.tx, state.status === 'unregistered', state.traderPda)
      store.claim(authority, height, expiry, {
        kind: built.kind,
        code: built.code,
        blockhash: lifetime.blockhash,
        message: message(built.tx),
      })
      return c.json({
        ...fees,
        kind: built.kind,
        referralCode: built.code,
        feePayer: authority,
        requiredSigners: Object.keys(built.tx.signatures),
        unsignedTransaction: wire(built.tx),
        expiry,
      })
    }
    check('accounts' in state, 'ACTIVATION_REQUIRED', 409)
    const bundle =
      kind === 'order'
        ? await order(up, state, intentSchema.parse(body))
        : {
            account: { authority, traderPdaIndex: 0, traderSubaccountIndex: body.subaccountIndex },
            ...sdkInstructionBuilderResponse('transfer', 'rise', await funds(up, state, transfer.parse(body))),
          }
    const tx = compile(authority, bundle.instructions as RegisterIxInstruction[], lifetime)
    const unsignedTransaction = wire(tx)
    check(
      Object.keys(tx.signatures).every((k) => k === authority),
      'UNEXPECTED_SIGNER',
    )
    // The risk preview is conservative. Verify the actual unsigned message
    // against on-chain margin, capabilities, token/rent and withdrawal rules.
    const simulation = await rpc
      .simulateTransaction(unsignedTransaction, { encoding: 'base64', sigVerify: false, commitment: 'confirmed' })
      .send()
    fresh(state.slot, Number(simulation.context.slot))
    check(!simulation.value.err, 'SIMULATION_FAILED_REFRESH')
    store.claim(authority, height, expiry, { kind, blockhash: lifetime.blockhash, message: message(tx) })
    return c.json({ ...bundle, requiredSigners: Object.keys(tx.signatures), expiry, unsignedTransaction })
  })
  return routes
}
