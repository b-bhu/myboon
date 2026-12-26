import type { AppSummary, PerpPositionsResponse, PhoenixSummary, PhoenixTraderRecord, WalletPerpPosition, WalletPerpPositionDetail } from '@myboon/shared/wallet-summary'
import { toNumber, toUsd } from '@myboon/shared/wallet-summary'
import { getPhoenixTraderState, type PhoenixUpstream } from '../../phoenix/index.js'
import { check, discover, fresh, type Account } from '../../phoenix/accounts.js'
import { checkWithdrawalWindow } from '../../phoenix/foundation.js'
import { asRecord } from '@myboon/shared/guards'
import { notConnectedApp, type WalletFetchContext, type WalletVenue } from '../service.js'

/**
 * Differs from @myboon/shared/guards asString: returns the trimmed value and
 * never stringifies numbers (#896).
 */
function asStringTrimmed(input: unknown): string | null {
  return typeof input === 'string' && input.trim().length > 0 ? input.trim() : null
}

/**
 * One row per open position with full detail (#916) — the shape the wallet
 * positions route (#899) will serve and the portfolio Positions tab (#849)
 * will render. Reads the legacy detail data (every trader's
 * `positions` array, each item through `asRecord`; a row with no symbol or a
 * zero/null `positionSize` is skipped) and keeps the same `|valueUsd|`
 * descending sort, null counting as 0. Only the phone's raw keys
 * (normalizePositions, phoenix.portfolio.tsx): mark falls back to
 * `oraclePrice`, and the v1 TP/SL triggers are already merged upstream into
 * `takeProfitPrice`/`stopLossPrice`. A field the upstream does not give is
 * null, never 0.
 */
export function toPhoenixPositionDetails(traders: PhoenixTraderRecord[]): WalletPerpPositionDetail[] {
  const rows: Array<WalletPerpPositionDetail & { sortValueUsd: number }> = []

  for (const trader of traders) {
    const positions = Array.isArray(trader.positions) ? trader.positions : []
    for (const item of positions) {
      const record = asRecord(item)
      if (!record) continue
      const symbol = asStringTrimmed(record.symbol)
      const size = toNumber(record.positionSize)
      if (!symbol || size === null || size === 0) continue

      const absSize = Math.abs(size)
      const valueUsd = toUsd(record.positionValue)
      const entryPriceUsd = toUsd(record.entryPrice)
      const unrealizedPnlUsd = toUsd(record.unrealizedPnl)
      // P&L against the entry notional; null inputs or a zero divisor
      // (entry price 0 or null) stay null.
      const divisor = entryPriceUsd !== null ? entryPriceUsd * absSize : null
      const pnlPct =
        unrealizedPnlUsd !== null && divisor !== null && divisor !== 0
          ? (unrealizedPnlUsd / divisor) * 100
          : null
      const leverage = toNumber(record.leverage)
      // Phoenix writes -1 when no liquidation boundary can be computed (its
      // get-trader-state contract): a value <= 0 is no price at all, so the
      // row sends null and the phone shows "—" instead of "-1.00" (#1012).
      const liquidationPrice = toUsd(record.liquidationPrice)
      const liquidationPriceUsd = liquidationPrice !== null && liquidationPrice > 0 ? liquidationPrice : null

      rows.push({
        symbol,
        side: size >= 0 ? 'long' : 'short',
        size: absSize,
        leverage: leverage !== null && leverage > 0 ? leverage : null,
        valueUsd,
        entryPriceUsd,
        markPriceUsd: toUsd(record.markPrice ?? record.oraclePrice),
        liquidationPriceUsd,
        unrealizedPnlUsd,
        pnlPct,
        takeProfitPriceUsd: toUsd(record.takeProfitPrice),
        stopLossPriceUsd: toUsd(record.stopLossPrice),
        traderPdaIndex: toNumber(trader.traderPdaIndex) ?? 0,
        traderSubaccountIndex: toNumber(trader.traderSubaccountIndex) ?? 0,
        sortValueUsd: Math.abs(valueUsd ?? 0),
      })
    }
  }

  rows.sort((a, b) => b.sortValueUsd - a.sortValueUsd)
  return rows.map(({ sortValueUsd: _sortValueUsd, ...detail }) => detail)
}

/**
 * The reader behind GET /wallet/phoenix/positions (#899): the primary
 * account's trader state (pdaIndex 0, as the summary reads it) through
 * toPhoenixPositionDetails. No address = not connected, with no upstream
 * call. Never throws: a failed trader-state call (429 included) answers
 * `unavailable`, as the summary slot does.
 */
export function createPhoenixPositionsReader(upstream: PhoenixUpstream) {
  return async function readPhoenixPositions(solana: string | null): Promise<PerpPositionsResponse> {
    if (!solana) return { status: 'not_connected', positions: [] }
    try {
      const result = await getPhoenixTraderState(upstream, solana, '0')
      if (result.status !== 200) {
        throw new Error(`Phoenix trader state unavailable (${result.status}): ${result.body.error}`)
      }
      const traders = result.body.traders
        .map(asRecord)
        .filter((record): record is PhoenixTraderRecord => record !== null)
      return { status: 'ok', positions: toPhoenixPositionDetails(traders) }
    } catch (error) {
      console.error('[api] wallet-phoenix-positions failed:', error)
      return { status: 'unavailable', positions: [], error: 'phoenix_positions_failed' }
    }
  }
}

type Discovery = Awaited<ReturnType<typeof discover>>
type Portfolio = Extract<Discovery, { accounts: Account[] }>

function decimal(input?: string) {
  return typeof input === 'string' && /^-?(?:\d+\.?\d*|\.\d+)$/.test(input) && Number.isFinite(Number(input))
    ? Number(input)
    : null
}

function lots(input: string) {
  return typeof input === 'string' && /^-?\d+$/.test(input) ? BigInt(input) : null
}

function withdrawable(state: Portfolio, cross: Account) {
  try {
    checkWithdrawalWindow(state)
  } catch {
    return null
  }
  const permission = (cross.capabilities ?? state.capabilities).capabilities.withdrawCollateral
  if (permission?.immediate !== true) return null
  const raw = cross.margin?.withdrawableQuoteCollateral?.ui
  if (!raw || decimal(raw) === null || raw.startsWith('-') || cross.withdrawableUsdc === null) return null
  // Truncate the wire decimal before conversion. Multiplication of a float can
  // lose one micro-unit (or grant an additional one near a rounding boundary).
  const [whole, fraction = ''] = raw.split('.')
  const micros = BigInt(whole || '0') * 1_000_000n + BigInt(fraction.slice(0, 6).padEnd(6, '0'))
  if (micros > BigInt(Number.MAX_SAFE_INTEGER)) return null
  const amount = Number(micros) / 1e6
  return amount <= cross.withdrawableUsdc ? amount : null
}

function previews(accounts: Account[]) {
  const rows: Array<WalletPerpPosition & { notional: number }> = []
  let positionCount = 0
  for (const account of accounts) {
    for (const position of account.positions) {
      const base = lots(position.basePositionLots)
      if (!base) continue
      positionCount++
      const symbol = asStringTrimmed(position.symbol)
      const units = decimal(position.basePositionUnits)
      if (!symbol || !units || (units < 0) !== (base < 0n)) continue
      const value = decimal(account.margin?.positions?.[symbol]?.positionValue?.ui)
      const notional = Math.abs(value ?? 0)
      const valueLots = Math.round(Math.sign(units) * notional * 1e6)
      const quote = lots(position.virtualQuotePositionLots)
      const pnl = value !== null && Number.isSafeInteger(valueLots) && quote !== null
        ? Number(BigInt(valueLots) + quote) / 1e6
        : null
      rows.push({ symbol, size: Math.abs(units), unrealizedPnlUsd: Number.isFinite(pnl) ? pnl : null, notional })
    }
  }
  rows.sort((a, b) => b.notional - a.notional)
  return { positionCount, positions: rows.map(({ notional: _, ...position }) => position) }
}

export function projectPhoenixSummary(state: Discovery, authority: string): PhoenixSummary {
  check(state.authority === authority && state.traderPdaIndex === 0, 'ACCOUNT_MISMATCH')
  check(Number.isSafeInteger(state.head) && state.head > 0, 'STALE_SNAPSHOT')
  if (state.status === 'unregistered') {
    check(!('accounts' in state), 'INCOMPLETE_ACCOUNTS')
    return {
      equityUsd: 0, collateralUsd: null, quoteCollateralUsdc: 0, availableMarginUsd: 0,
      withdrawableUsdc: 0, unrealizedPnlUsd: 0, positionCount: 0, positions: [],
    }
  }
  check('accounts' in state && (state.status === 'ready' || state.status === 'restricted'), 'INCOMPLETE_ACCOUNTS')
  fresh(state.slot, state.head)
  const { accounts, equityUsd } = state
  const cross = accounts.find((a) => a.subaccountIndex === 0)
  check(cross && new Set(accounts.map((a) => a.subaccountIndex)).size === accounts.length, 'INCOMPLETE_ACCOUNTS')
  check(Number.isFinite(equityUsd) && accounts.every((a) => Number.isFinite(a.equityUsd)), 'INCOMPLETE_ACCOUNTS')

  let quote: bigint | null = 0n
  let pnl: number | null = 0
  for (const account of accounts) {
    const balance = lots(account.collateral)
    quote = quote === null || balance === null ? null : quote + balance
    const unrealized = decimal(account.margin?.unrealizedPnl?.ui)
    pnl = pnl === null || unrealized === null ? null : pnl + unrealized
  }
  const collateral = quote === null ? null : Number(quote) / 1e6
  return {
    equityUsd,
    collateralUsd: null,
    quoteCollateralUsdc: Number.isFinite(collateral) ? collateral : null,
    availableMarginUsd: Number.isFinite(cross.availableMarginUsd) ? cross.availableMarginUsd : null,
    withdrawableUsdc: withdrawable(state, cross),
    unrealizedPnlUsd: Number.isFinite(pnl) ? pnl : null,
    ...previews(accounts),
  }
}

export function createPhoenixVenue(upstream: PhoenixUpstream, read = discover) {
  return {
    id: 'phoenix',
    async fetch({ solana }: WalletFetchContext): Promise<AppSummary<PhoenixSummary>> {
      if (!solana) return notConnectedApp()
      try {
        const summary = projectPhoenixSummary(await read(upstream, solana, 'wallet'), solana)
        return { status: 'ok', valueUsd: summary.equityUsd, summary }
      } catch {
        // The summary service logs venue errors. Keep SDK payloads and identifiers out.
        throw new Error('Phoenix account unavailable')
      }
    },
  } satisfies WalletVenue
}
