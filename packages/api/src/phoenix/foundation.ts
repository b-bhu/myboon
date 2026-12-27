import { phoenixWithdrawalMicros } from '@myboon/shared/wallet-summary'
import { exitRequest, positionExits, exitSetup } from './position-exits.js'
import { cancellation, cancelLimit } from './cancel.js'
import { coverage } from './conditional-state.js'
import { historyReader } from './history.js'
import { performance } from './performance.js'
import { normalizeVenueSymbol } from './parse.js'
import { Hono } from 'hono'
import { getTransactionDecoder, isAddress, address, createSolanaRpc, signature } from '@solana/kit'
import type { RegisterIxInstruction } from '@ellipsis-labs/rise'
import { z } from 'zod'
import {
  fresh,
  check,
  discover as readAccounts,
  registeredBuilder,
  IntentError,
  type snapshot,
} from './accounts.js'
import { fundChild, idle, intentSchema, order } from './orders.js'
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

type Portfolio = ReturnType<typeof snapshot> & { withdrawalsAvailable?: boolean }
function withdrawalAccount(state: Portfolio) {
  const a = state.accounts.find((x) => x.subaccountIndex === 0)
  check(a && state.status === 'ready', 'TRADER_NOT_READY', 409)
  check(
    state.withdrawalsAvailable === true &&
      (a.capabilities ?? state.capabilities).capabilities.withdrawCollateral?.immediate,
    'WITHDRAWALS_PAUSED',
  )
  return a
}

export function checkWithdrawal(state: Portfolio, amount: bigint) {
  const a = withdrawalAccount(state)
  const limit = phoenixWithdrawalMicros(a.margin?.withdrawableQuoteCollateral?.ui)
  const projected = phoenixWithdrawalMicros(String(a.withdrawableUsdc))
  check(
    amount > 0n && limit !== null && projected !== null && amount <= limit && amount <= projected,
    'INSUFFICIENT_WITHDRAWABLE',
  )
  checkCooldown(state, a)
}

// The summary can have a verified zero. A withdrawal intent still requires
// a positive, bounded amount and checks it before evaluating the cooldown.
export function checkWithdrawalWindow(state: Portfolio) {
  checkCooldown(state, withdrawalAccount(state))
}

function checkCooldown(state: Portfolio, a: Portfolio['accounts'][number]) {
  const cd = a.cooldownStatus
  check(
    cd &&
      Number.isSafeInteger(cd.lastDepositSlot) &&
      cd.lastDepositSlot >= 0 &&
      Number.isSafeInteger(cd.cooldownPeriodInSlots) &&
      cd.cooldownPeriodInSlots >= 0,
    'WITHDRAWAL_STATUS_UNAVAILABLE',
    503,
  )
  check(state.head >= cd.lastDepositSlot + cd.cooldownPeriodInSlots, 'WITHDRAWAL_COOLDOWN')
}

// Rise exposes the aggregate queue, not an account-level pending flag.
// Ask the program about this message. Escrow requests are unrelated.
export async function simulateIntent(
  rpc: ReturnType<typeof createSolanaRpc>,
  transaction: ReturnType<typeof wire>,
  slot: number,
  withdraw: boolean,
) {
  try {
    const simulation = await rpc
      .simulateTransaction(transaction, { encoding: 'base64', sigVerify: false, commitment: 'confirmed' })
      .send()
    fresh(slot, Number(simulation.context.slot))
    const err = simulation.value.err
    if (withdraw && err !== null) {
      const reason = (err as { InstructionError?: [number, { Custom?: number }] }).InstructionError?.[1]
      check(Number(reason?.Custom) !== 37122, 'WITHDRAWAL_PENDING', 409)
      check(err !== undefined, 'WITHDRAWAL_STATUS_UNAVAILABLE', 503)
    }
    check(err === null, 'SIMULATION_FAILED_REFRESH')
    return simulation.value.unitsConsumed
  } catch (err) {
    if (withdraw && !(err instanceof IntentError)) throw new IntentError('WITHDRAWAL_STATUS_UNAVAILABLE', 503)
    throw err
  }
}

const computeProgram = 'ComputeBudget111111111111111111111111111111'
const maxUnits = 1_400_000

function computeLimit(units: number): RegisterIxInstruction {
  // Solana SetComputeUnitLimit (2 + little-endian u32). No priority price.
  const data = Buffer.alloc(5)
  data[0] = 2
  data.writeUInt32LE(units, 1)
  return { programId: computeProgram, keys: [], data: Array.from(data) }
}

export async function prepareIntent(
  rpc: ReturnType<typeof createSolanaRpc>,
  authority: string,
  instructions: RegisterIxInstruction[],
  lifetime: Parameters<typeof compile>[2],
  slot: number,
  action: 'order' | 'exits' | 'cancel' | 'withdraw' | 'transfer',
) {
  function build(ixs: RegisterIxInstruction[]) {
    const tx = compile(authority, ixs, lifetime)
    const signers = Object.keys(tx.signatures)
    check(signers.length === 1 && signers[0] === authority, 'UNEXPECTED_SIGNER')
    return { tx, unsignedTransaction: wire(tx), instructions: ixs }
  }

  // A single Flight instruction shares its default allowance with all nested calls.
  // Measure the whole order, including setup/exit instructions, with room to run.
  if (action === 'order' || action === 'exits') {
    const base = instructions.filter((ix) => ix.programId !== computeProgram || ix.data[0] !== 2)
    const probe = build([computeLimit(maxUnits), ...base])
    const used = Number(await simulateIntent(rpc, probe.unsignedTransaction, slot, false))
    check(Number.isSafeInteger(used) && used > 0 && used <= maxUnits, 'COMPUTE_ESTIMATE_UNAVAILABLE', 503)
    // Flight matching work changes between slots. A 10% buffer exhausted
    // the meter even between the two simulations of a BTC market order.
    const limit = Math.min(maxUnits, Math.ceil(used * 1.5))
    instructions = [computeLimit(limit), ...base]
  }

  // Only the exact message that passed simulation may be reserved and signed.
  const prepared = build(instructions)
  await simulateIntent(rpc, prepared.unsignedTransaction, slot, action === 'withdraw')
  return prepared
}

// Wallet Move and V2 use the same native Rise collateral instructions.
// Only the legacy transport accepts a distinct fee payer or deposit permission.
export function crossFunds(
  up: PhoenixUpstream,
  state: Portfolio,
  action: 'deposit' | 'withdraw',
  amount: bigint,
  options: { feePayer?: string; permissionAddress?: string } = {},
) {
  check(state.status === 'ready' && state.accounts.some((x) => x.subaccountIndex === 0), 'TRADER_NOT_READY', 409)
  check(amount > 0n && amount <= BigInt(Number.MAX_SAFE_INTEGER), 'INVALID_AMOUNT')
  if (action === 'withdraw') checkWithdrawal(state, amount)
  const ixs = up.getRawSdkClient().ixs
  const account = {
    authority: sdkAuthority(state.authority),
    traderPdaIndex: 0,
    traderSubaccountIndex: 0,
    amount,
    ...(options.feePayer && { feePayer: sdkAuthority(options.feePayer) }),
  }
  return action === 'withdraw'
    ? ixs.buildWithdrawIxs(account)
    : ixs.buildDepositIxs({
        ...account,
        ...(options.permissionAddress && { permissionAddress: address(options.permissionAddress) }),
      })
}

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
  if (i.action === 'sweep') {
    check(n && idle(a) && a.depositedUsdc > 0 && !i.amountUsdc, 'NOT_SWEEPABLE')
    return ixs.buildTransferCollateralChildToParent({ authority, traderPdaIndex: 0, childSubaccountIndex: n })
  }
  const amount = parseUsdcAmountAtomic(i.amountUsdc)
  check(amount && amount <= BigInt(Number.MAX_SAFE_INTEGER), 'INVALID_AMOUNT')
  if (i.action === 'deposit' || i.action === 'withdraw') {
    check(!n, i.action === 'deposit' ? 'DEPOSIT_TO_CROSS' : 'WITHDRAW_FROM_CROSS')
    return crossFunds(up, state, i.action, amount)
  }
  const source = i.action === 'add' ? cross : a
  check(
    source.withdrawableUsdc !== null && source.withdrawableUsdc >= Number(amount) / 1e6,
    'INSUFFICIENT_WITHDRAWABLE',
  )
  check(n, 'CHILD_REQUIRED')
  if (i.action === 'add') return fundChild(up.getRawSdkClient(), authority, n, amount)
  return ixs.buildTransferCollateral({
    authority,
    traderPdaIndex: 0,
    srcSubaccountIndex: n,
    dstSubaccountIndex: 0,
    amount,
  })
}

// Read finalized height before history, and refresh activation after history.
// If either read fails, retain the reservation, including after expiry.
export async function reconcileRegistration(
  store: Journal,
  authority: string,
  height: number,
  lookup: (sig: string) => Promise<{ confirmationStatus?: string | null; err: unknown; slot: bigint } | null>,
  refresh: () => ReturnType<typeof readAccounts>,
) {
  const pending = store.read(authority)
  if (!pending?.payload.submitted) return
  const sig = pending.payload.signature
  const status = sig ? await lookup(sig) : undefined
  const state = await refresh()
  const inactive = state.status === 'unregistered' || state.status === 'activation_required'
  const failed =
    status?.confirmationStatus === 'finalized' && status.err != null && Number(status.slot) <= state.head
  const expired = status === null && height > pending.expiry
  if (state.status === 'ready' || (inactive && (failed || expired)))
    store.clearConfirmed(authority, pending.payload)
  return { state, status, sig }
}

function hasAccounts(
  state: Awaited<ReturnType<typeof readAccounts>>,
): state is Extract<Awaited<ReturnType<typeof readAccounts>>, { accounts: unknown }> {
  return 'accounts' in state
}
export function foundation(
  up: PhoenixUpstream,
  discover = readAccounts,
  loadBuilder = registeredBuilder,
  openJournal = (path: string) => new Journal(path),
) {
  const routes = new Hono()
  let db: Journal | undefined
  function journal() {
    check(up.config.journalPath, 'JOURNAL_NOT_CONFIGURED', 503)
    return (db ??= openJournal(up.config.journalPath))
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
  const history = historyReader(up)
  // Keep validation outside the upstream boundary. A malformed SDK payload
  // (including Zod or JSON errors) is a service failure.
  async function profileRead<T>(request: Promise<T>) {
    try {
      return await request
    } catch (error) {
      if (error instanceof IntentError) throw error
      throw new Error('Profile unavailable')
    }
  }
  routes.get('/accounts/:authority/performance', async (c) => {
    const authority = c.req.param('authority')
    check(isAddress(authority), 'INVALID_INPUT', 400)
    const period = z.enum(['1D', '1W', '1M', '3M', 'All']).default('1M').parse(c.req.query('period'))
    return c.json(await profileRead(performance(up, authority, period)))
  })
  routes.get('/accounts/:authority/history', async (c) => {
    const authority = c.req.param('authority')
    const { limit = '30', symbol, cursor } = c.req.query()
    const market = normalizeVenueSymbol(symbol)
    check(
      isAddress(authority) &&
        /^(?:[1-9]\d?|100)$/.test(limit) &&
        (symbol === undefined || (market && symbol.trim() === symbol)) &&
        (cursor === undefined || /^[a-zA-Z0-9_-]{32}$/.test(cursor)),
      'INVALID_INPUT',
      400,
    )
    return c.json(await profileRead(history(authority, Number(limit), market ?? undefined, cursor)))
  })
  routes.get('/accounts/:authority/exit-setup/:index', async (c) => {
    const authority = c.req.param('authority')
    check(isAddress(authority), 'INVALID_INPUT', 400)
    const index = z.coerce.number().int().min(0).max(255).parse(c.req.param('index'))
    // Cost only. POST /exits re-reads the trader and checks identity and exact rent.
    return c.json(await profileRead(exitSetup(up, authority, index)))
  })
  routes.get('/accounts/:authority', async (c) => {
    const authority = address(c.req.param('authority'))
    const rpc = createSolanaRpc(up.config.rpcUrl)
    const store = up.config.journalPath ? journal() : null
    const height = store?.read(authority)
      ? Number(await rpc.getBlockHeight({ commitment: 'finalized' }).send())
      : 0
    const lookup = async (s: string) =>
      (await rpc.getSignatureStatuses([signature(s)], { searchTransactionHistory: true }).send()).value[0]
    const resolved =
      store && (await reconcileRegistration(store, authority, height, lookup, () => discover(up, authority)))
    const state: Awaited<ReturnType<typeof readAccounts>> = resolved?.state ?? (await discover(up, authority))
    const pending = store?.read(authority)
    const sig = resolved ? resolved.sig : c.req.query('signature')
    const status = resolved ? resolved.status : sig ? await lookup(sig) : null
    if (status && !status.err)
      check(
        state.head >= Number(status.slot) && (!hasAccounts(state) || state.slot >= Number(status.slot)),
        'REFRESH_PENDING',
        409,
      )
    let done = false,
      submitted = false
    const known = sig ? store?.evidence(authority, sig) : undefined
    const mayMatchProtected = sig && !known && (pending?.payload.evidence || store?.hasArchived(authority))
    // A signature alone must never release another draft's reservation.
    if (
      store &&
      !known &&
      (pending || mayMatchProtected) &&
      !pending?.payload.submitted &&
      !resolved &&
      sig &&
      (status?.confirmationStatus === 'finalized' ||
        (mayMatchProtected && status?.confirmationStatus === 'confirmed')) &&
      hasAccounts(state) &&
      state.slot >= Number(status.slot)
    ) {
      const tx = await rpc
        .getTransaction(signature(sig), {
          encoding: 'base64',
          commitment: status.confirmationStatus,
          maxSupportedTransactionVersion: 0,
        })
        .send()
      if (tx && tx.slot === status.slot) {
        const exact = message(getTransactionDecoder().decode(Buffer.from(tx.transaction[0], 'base64')))
        const matchesPending = pending?.payload.message === exact
        const draft = matchesPending ? pending.payload.evidence : store.archived(authority, exact)
        const success = status.err === null && tx.meta?.err === null
        if (status.confirmationStatus !== 'finalized') submitted = !!draft && success
        else {
          if (draft && success) store.record(authority, sig, draft)
          // Only release the exact draft. An older receipt may arrive after a
          // different wallet intent has already acquired the reservation.
          if (matchesPending) {
            store.clearConfirmed(authority, pending.payload)
            done = true
          }
        }
      }
    }
    const evidence = known ?? (sig && store?.evidence(authority, sig))
    const protection =
      evidence && status?.confirmationStatus === 'finalized' && status.err === null && hasAccounts(state)
        ? await coverage(
            rpc,
            evidence,
            sig!,
            Number(status.slot),
            state.slot,
            state.accounts.find((a) => a.subaccountIndex === evidence.plan.subaccountIndex),
            (version) => store!.checkpoint(authority, sig!, version),
            (prior, observed) => store!.observe(authority, sig!, prior, observed),
          )
        : submitted
          ? { status: 'submitted' }
          : evidence || pending?.payload.evidence
            ? { status: 'unknown' }
            : undefined
    return c.json({
      ...state,
      protection,
      pending:
        !done && pending && (pending.payload.submitted || pending.expiry >= height)
          ? { kind: pending.payload.kind, expiry: pending.expiry, signature: pending.payload.signature }
          : null,
      confirmation: status?.err ? 'failed' : (status?.confirmationStatus ?? null),
    })
  })
  routes.post('/:kind', async (c) => {
    const kind = z
      .enum(['registration', 'submit', 'order', 'cancel', 'exits', 'transfer', 'preview'])
      .parse(c.req.param('kind'))
    const body = await c.req.json()
    const authority = address(owner.parse(body).authority)
    const rpc = createSolanaRpc(up.config.rpcUrl)
    const height = Number(await rpc.getBlockHeight({ commitment: 'finalized' }).send())
    const resolved =
      kind === 'preview'
        ? undefined
        : await reconcileRegistration(
            journal(),
            authority,
            height,
            async (s) =>
              (await rpc.getSignatureStatuses([signature(s)], { searchTransactionHistory: true }).send())
                .value[0],
            () => discover(up, authority),
          )
    const state: Awaited<ReturnType<typeof readAccounts>> = resolved?.state ?? (await discover(up, authority))
    if (kind === 'preview') {
      check(hasAccounts(state), 'ACTIVATION_REQUIRED', 409)
      const { preview, builder, account } = await order(up, state, intentSchema.parse(body), loadBuilder)
      return c.json({ preview, builder, account, slot: state.slot })
    }
    const store = journal()
    const pending = store.read(authority)
    if (pending?.payload.submitted)
      return c.json({ status: 'reconcile', signature: pending.payload.signature }, 409)
    if (kind === 'registration' || kind === 'submit') {
      if (state.status === 'ready') return c.json({ status: 'ready' })
      check(state.status !== 'restricted', 'RESTRICTED')
      if (kind === 'submit') {
        const input = owner
          .extend({ transaction: z.string().max(1644) })
          .strict()
          .parse(body)
        check(pending && pending.expiry >= height, 'EXPIRED_REGISTRATION', 409)
        return c.json(await submitRegistration(up, store, authority, pending.payload, input.transaction))
      }
    }
    check(!pending || pending.expiry < height, 'INTENT_PENDING', 409)
    const lifetime = (await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()).value
    const expiry = Number(lifetime.lastValidBlockHeight)
    check(Number.isSafeInteger(expiry) && expiry >= height, 'EXPIRED_BLOCKHASH', 409)
    if (kind === 'registration') {
      const { standard, requireReferral } = owner
        .extend({ standard: z.boolean().default(false), requireReferral: z.boolean().default(false) })
        .strict()
        .parse(body)
      const built = await buildRegistration(
        up,
        authority,
        state.traderPda,
        state.status === 'unregistered',
        lifetime,
        standard,
        requireReferral,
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
    check(hasAccounts(state), 'ACTIVATION_REQUIRED', 409)
    const selected = kind === 'cancel' ? cancellation.parse(body) : undefined
    const exits = kind === 'exits' ? exitRequest.parse(body) : undefined
    if (exits && (exits.after.tp || exits.after.sl)) await loadBuilder(up)
    const result = exits
      ? await positionExits(up, state, exits)
      : kind === 'order'
        ? await order(up, state, intentSchema.parse(body), loadBuilder)
        : {
            evidence: undefined,
            cancellation: selected,
            account: { authority, traderPdaIndex: 0, traderSubaccountIndex: body.subaccountIndex },
            ...sdkInstructionBuilderResponse(
              kind,
              'rise',
              selected
                ? await cancelLimit(up, state, selected)
                : await funds(up, state, transfer.parse(body)),
            ),
          }
    const { evidence, ...bundle } = result
    const { tx, unsignedTransaction, instructions } = await prepareIntent(
      rpc,
      authority,
      bundle.instructions as RegisterIxInstruction[],
      lifetime,
      state.slot,
      kind !== 'transfer' ? kind : body.action === 'withdraw' ? 'withdraw' : 'transfer',
    )
    bundle.instructions = instructions
    bundle.raw = { ...(bundle.raw as Record<string, unknown>), instructionCount: instructions.length }
    store.claim(authority, height, expiry, {
      kind,
      evidence,
      blockhash: lifetime.blockhash,
      message: message(tx),
    })
    return c.json({ ...bundle, requiredSigners: Object.keys(tx.signatures), expiry, unsignedTransaction })
  })
  return routes
}
