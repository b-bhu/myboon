import { createSolanaRpc, address } from '@solana/kit'
import {
  getReferralActivationTraderState,
  referralActivationExchangeAccountsFromSnapshot,
  flight,
  type TraderStateSnapshotResponse,
  type TraderStateSubaccountSnapshot,
} from '@ellipsis-labs/rise'
import { phoenixWithdrawalMicros } from '@myboon/shared/wallet-summary'
import type { PhoenixUpstream } from './upstream.js'
import { sdkAuthority } from './sdk.js'

export class IntentError extends Error {
  constructor(
    readonly code: string,
    readonly status: 400 | 409 | 422 | 503 = 422,
  ) {
    super(code)
  }
}
export function check(value: unknown, code: string, status?: 400 | 409 | 422 | 503): asserts value {
  if (!value) throw new IntentError(code, status)
}
export function fresh(slot: number, head: number) {
  check(Number.isSafeInteger(slot) && slot > 0 && Math.abs(head - slot) <= 32, 'STALE_SNAPSHOT', 503)
}
export function decimal(input?: string) {
  return typeof input === 'string' && /^-?(?:\d+\.?\d*|\.\d+)$/.test(input) && Number.isFinite(Number(input))
    ? Number(input)
    : null
}

function usd(amount?: { ui: string }) {
  if (amount == null || !amount.ui.trim()) return null
  const value = decimal(amount.ui)
  check(value !== null, 'MALFORMED_AMOUNT', 503)
  return value
}
// Wallet needs portfolio values even when optional margin metrics are unusable.
// Keep the strict parser for Profile and every intent.
type ReadMode = 'strict' | 'wallet'
export function normalizeSubaccount(row: TraderStateSubaccountSnapshot, mode: ReadMode = 'strict') {
  const metric = mode === 'strict' ? usd : (amount?: { ui: string }) => decimal(amount?.ui)
  const m = row.marginError ? undefined : row.margin
  const withdrawal = metric(m?.withdrawableQuoteCollateral) === null
    ? null
    : phoenixWithdrawalMicros(m?.withdrawableQuoteCollateral?.ui)
  const initial = metric(m?.initialMargin)
  const effective = metric(m?.effectiveCollateral)
  const equity = usd(m?.portfolioValue)
  const notionals = row.positions.map((p) => {
    const risk = mode === 'wallet' ? m?.positions?.[p.symbol] : m?.positions[p.symbol]
    return metric(risk?.positionValue)
  })
  const exposure = notionals.includes(null) ? null : notionals.reduce<number>((n, v) => n + Math.abs(v!), 0)
  check(
    Number.isInteger(row.subaccountIndex) &&
      row.subaccountIndex >= 0 &&
      (mode === 'wallet' || /^-?\d+$/.test(row.collateral)),
    'INVALID_ACCOUNT',
    503,
  )
  return {
    ...row,
    margin: m,
    mode: row.subaccountIndex === 0 ? 'cross' : 'isolated',
    equityUsd: equity,
    depositedUsdc: Number(row.collateral) / 1e6,
    exposureUsd: exposure,
    availableMarginUsd: initial !== null && effective !== null ? Math.max(0, effective - initial) : null,
    withdrawableUsdc: withdrawal === null ? null : Number(withdrawal) / 1e6,
    effectiveCollateralUsd: effective,
    maintenanceMarginUsd: metric(m?.maintenanceMargin),
    initialMarginUsd: initial,
    marginUtilization: effective && effective > 0 && initial !== null ? initial / effective : null,
    grossLeverage: equity && equity > 0 && exposure !== null ? exposure / equity : null,
  }
}
export type Account = ReturnType<typeof normalizeSubaccount>
export function snapshot(raw: TraderStateSnapshotResponse, authority: string, head: number, mode: ReadMode = 'strict') {
  check(raw.authority === authority && raw.traderPdaIndex === 0, 'ACCOUNT_MISMATCH', 503)
  fresh(raw.slot, head)
  const accounts = raw.snapshot.subaccounts.map((row) => normalizeSubaccount(row, mode))
  const cross = accounts.find((a) => a.subaccountIndex === 0)
  check(
    cross && new Set(accounts.map((a) => a.subaccountIndex)).size === accounts.length,
    'INCOMPLETE_ACCOUNTS',
    503,
  )
  const status = raw.snapshot.capabilities.state
  const restricted = status === 'frozen' || status === 'reduceOnly'
  check(status !== 'uninitialized', 'INCOMPLETE_ACCOUNTS', 503)
  return {
    version: 1,
    authority,
    traderPdaIndex: 0,
    slot: raw.slot,
    head,
    slotIndex: raw.slotIndex,
    status: restricted ? ('restricted' as const) : ('ready' as const),
    equityUsd: accounts.every((a) => a.equityUsd !== null) ? accounts.reduce((n, a) => n + a.equityUsd!, 0) : null,
    capabilities: raw.snapshot.capabilities,
    accounts,
  }
}

export function activationStatus(activation: 'missing' | 'registered' | 'activated', activity?: string) {
  if (activation === 'missing') return 'unregistered'
  if (activity === 'frozen' || activity === 'reduceOnly') return 'restricted'
  if (activation === 'registered')
    return activity === 'uninitialized' || activity === 'cold' ? 'activation_required' : 'restricted'
  return 'ready'
}
export async function discover(up: PhoenixUpstream, authority: string, mode: ReadMode = 'strict') {
  const client = up.getRawSdkClient()
  const rpc = createSolanaRpc(up.config.rpcUrl)
  const exchange = await client.api.exchange().getSnapshot()
  const exchangeAccounts = await referralActivationExchangeAccountsFromSnapshot(exchange.exchange)
  const activation = await getReferralActivationTraderState({ rpc, exchangeAccounts, traderAuthority: authority })
  const head = Number(await rpc.getSlot({ commitment: 'confirmed' }).send())
  const base = { version: 1, authority, traderPdaIndex: 0, traderPda: activation.traderPda, head }
  if (activation.status === 'missing') {
    // Confirm absence against a current slot, not just an empty indexed payload.
    const proof = await rpc
      .getAccountInfo(address(activation.traderPda), {
        encoding: 'base64',
        commitment: 'confirmed',
        minContextSlot: BigInt(head),
      })
      .send()
    fresh(Number(proof.context.slot), head)
    check(proof.value === null, 'REFRESH_REGISTRATION', 409)
    return { ...base, status: 'unregistered' as const }
  }
  check(activation.trader?.authority === authority, 'ACCOUNT_MISMATCH', 503)
  if (activation.status === 'registered') {
    const raw = await client.api.traders().getTraderStateSnapshot(authority, { traderPdaIndex: 0 })
    fresh(raw.slot, head)
    check(raw.authority === authority && raw.traderPdaIndex === 0, 'ACCOUNT_MISMATCH', 503)
    const state = raw.snapshot.capabilities.state
    return { ...base, status: activationStatus(activation.status, state) }
  }
  const raw = await client.api.traders().getTraderStateSnapshot(authority, { traderPdaIndex: 0 })
  return {
    ...snapshot(raw, authority, head, mode),
    traderPda: activation.traderPda,
    withdrawalsAvailable: exchange.exchange.withdrawalsAvailable,
  }
}
export async function registeredBuilder(up: PhoenixUpstream) {
  const { builderAuthority, builderPdaIndex, builderSubaccountIndex, rpcUrl } = up.config
  const authority = sdkAuthority(builderAuthority)
  const client = up.getSdkClient()
  const rpc = createSolanaRpc(rpcUrl)
  const trader = await client.pda.getTraderAddress({
    authority,
    traderPdaIndex: builderPdaIndex,
    subaccountIndex: builderSubaccountIndex,
  })
  const state = await flight.fetchBuilderState({
    authority,
    skipCache: true,
    client: {
      fetchAccount: async (key) => {
        const row = (
          await rpc.getAccountInfo(address(key), { encoding: 'base64', commitment: 'confirmed' }).send()
        ).value
        check(row?.owner === flight.FLIGHT_PROGRAM_ADDRESS, 'BUILDER_NOT_REGISTERED', 503)
        return { data: Buffer.from(row.data[0], 'base64') }
      },
    },
  })
  check(state.isActive && state.authorityKey === authority && state.traderKey === trader, 'BUILDER_MISMATCH', 503)
  return { authority, trader, feeBps: Number(state.feeBps) }
}
