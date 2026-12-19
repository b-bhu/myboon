import DLMM, {
  wrapPosition,
  MAX_BINS_PER_POSITION,
  TOKEN_ACCOUNT_FEE_BN,
  getPositionRentExemption,
  MAX_BIN_PER_LIMIT_ORDER,
  StrategyType,
  toAmountsBothSideByStrategy,
  autoFillXByStrategy,
  autoFillYByStrategy,
  isSupportLimitOrder,
  type LbPosition,
  type PlaceLimitOrderParams,
} from '@meteora-ag/dlmm'
import {
  DlmmDirectSwapQuoteRoute,
  Zap,
  estimateDlmmDirectSwap,
} from '@meteora-ag/zap-sdk'
import { Connection, Keypair, PublicKey, type AccountInfo, type Transaction } from '@solana/web3.js'
import BN from 'bn.js'
import Decimal from 'decimal.js'
import { METEORA_DLMM_PROGRAM_IDS } from './config.js'
import { retryAfterMs } from './retry-after.js'
import { MeteoraClientError } from './errors.js'
import { createMeteoraPoolLoader } from './pool-loader.js'
import {
  assertPoolStateCompatible,
  assertPreviewUsable,
  createLimitOrderPreview,
  createPositionPreview,
  createZapInPreview,
  resolveExecutionDefaults,
} from './execution.js'
import {
  assertAtomicAmount,
  assertBinRange,
  assertBps,
  assertFinitePositiveDecimal,
  assertPublicKey,
  decimalToAtomicAmount,
  strategyToSdkValue,
} from './validation.js'
import type {
  MeteoraBuildAddLiquidityInput,
  MeteoraBuildCreatePositionInput,
  MeteoraBuildLimitOrderActionInput,
  MeteoraBuildPlaceLimitOrderInput,
  MeteoraBuildPositionActionInput,
  MeteoraBuildRemoveLiquidityInput,
  MeteoraAutoFillQuote,
  MeteoraAutoFillRequest,
  MeteoraClientConfig,
  MeteoraCreatePositionPreview,
  MeteoraCreatePositionCostEstimate,
  MeteoraCreatePositionRequest,
  MeteoraExecutionDefaults,
  MeteoraExecutionPoolState,
  MeteoraLimitOrderPreview,
  MeteoraLimitOrderRequest,
  MeteoraRangeQuote,
  MeteoraPoolBinLiquidity,
  MeteoraTransactionBundle,
  MeteoraStrategyBinAllocation,
  MeteoraStrategy,
  MeteoraTransactionPlan,
  MeteoraTransactionPlanStep,
  MeteoraZapInPreview,
  MeteoraZapInRequest,
} from './types.js'

type DlmmPool = Awaited<ReturnType<typeof DLMM.create>>
type PositionRead = {
  pool: DlmmPool
  activeBin: Awaited<ReturnType<DlmmPool['getActiveBin']>>
  readAt: number
}
// Reuse only for editing. Review and signing each recheck the live pair.
const DRAFT_READ_MS = 2_000

function checkPreparation(signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason ?? new Error('Position preparation cancelled')
}

// Never replay submissions, unknown payloads, or mixed batches.
function retryableMethod(body: unknown): string | null {
  if (typeof body !== 'string') return null
  try {
    const payload = JSON.parse(body)
    const calls = Array.isArray(payload) ? payload : [payload]
    if (calls.length && calls.every(call =>
      call?.jsonrpc === '2.0' && typeof call.method === 'string'
      && (/^get[A-Z][a-zA-Z0-9]*$/.test(call.method) || call.method === 'simulateTransaction'))) {
      return calls.length > 1 ? 'batch' : calls[0].method
    }
  } catch { /* Unknown payload */ }
  return null
}

function meteoraRpcFetch(fetcher: typeof fetch): typeof fetch {
  return async (url, init) => {
    for (let attempt = 0; ; attempt++) {
      let response: Response | undefined
      let cause: unknown
      try {
        response = await fetcher(url, init)
        if (![429, 502, 503, 504].includes(response.status)) return response
      } catch (error) {
        cause = error
      }
      const method = retryableMethod(init?.body)
      if (!method || init?.signal?.aborted) {
        if (response) return response
        throw cause
      }
      await response?.body?.cancel?.().catch(() => undefined)
      const hint = retryAfterMs(response?.headers.get('Retry-After') ?? null)
      if (attempt || hint > 2_000) {
        const status = response?.status ?? null
        throw new MeteoraClientError(
          status === 429 ? 'UPSTREAM_RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE',
          `Solana data is temporarily unavailable (${method}, ${status ?? 'network'}). Refresh and try again.`,
          status, cause,
        )
      }
      await new Promise(resolve => setTimeout(resolve, Math.max(hint, 250) + Math.random() * 250))
      if (init?.signal?.aborted) throw init.signal.reason ?? new Error('RPC request cancelled')
    }
  }
}

// Anchor removes the discriminator with subarray(). On Hermes the web3.js
// Buffer shim can drop readUIntLE on that view. The app's native Buffer
// preserves it. DLMM.create reads a batch, but getActiveBin fetches the
// pair again through Anchor's single-account path.
function adaptDlmmAccount(account: AccountInfo<Buffer> | null) {
  if (!account || typeof account.data.subarray(0, 0).readUIntLE === 'function'
    || !Object.values(METEORA_DLMM_PROGRAM_IDS).some(id => id === account.owner.toBase58())
    || !globalThis.Buffer) return account
  return { ...account, data: globalThis.Buffer.from(account.data) }
}

class MeteoraPoolConnection extends Connection {
  override async getAccountInfoAndContext(
    ...args: Parameters<Connection['getAccountInfoAndContext']>
  ) {
    const result = await super.getAccountInfoAndContext(...args)
    return { ...result, value: adaptDlmmAccount(result.value) }
  }

  override async getMultipleAccountsInfoAndContext(
    ...args: Parameters<Connection['getMultipleAccountsInfoAndContext']>
  ) {
    const result = await super.getMultipleAccountsInfoAndContext(...args)
    return { ...result, value: result.value.map(adaptDlmmAccount) }
  }
}

/**
 * Exact official strategy allocation for the dev fixture's legacy SPL test
 * mints. It is intentionally pure: no wallet, RPC, signing, or submission.
 * Production allocations use the pool's actual mints in `getStrategyAllocation`.
 */
export function getMeteoraLegacyMintStrategyAllocation(input: {
  activeBinId: number
  binStep: number
  minBinId: number
  maxBinId: number
  amountXAtomic: string
  amountYAtomic: string
  strategy: MeteoraStrategy
}): MeteoraStrategyBinAllocation[] {
  const legacyMint = { tlvData: new Uint8Array() } as never
  const clock = { epoch: new BN(0) } as never
  return toAmountsBothSideByStrategy(
    input.activeBinId,
    input.binStep,
    input.minBinId,
    input.maxBinId,
    new BN(input.amountXAtomic),
    new BN(input.amountYAtomic),
    new BN(0),
    new BN(0),
    strategyToSdkValue(input.strategy) as StrategyType,
    legacyMint,
    legacyMint,
    clock,
  ).map((amount) => ({
    binId: amount.binId,
    xAtomic: amount.amountX.toString(),
    yAtomic: amount.amountY.toString(),
  }))
}

export class MeteoraSdkClient {
  readonly connection: Connection
  readonly programId: string
  private readonly network: 'mainnet-beta' | 'devnet'
  private readonly executionDefaults: MeteoraExecutionDefaults
  private readonly zap: Zap
  // Only a reviewed object can recover its unsigned build. Keep the ephemeral
  // position signer out of serializable previews, logs and persistent storage.
  private preparedPositions = new WeakMap<MeteoraCreatePositionPreview, {
    walletAddress: string
    bundle: MeteoraTransactionBundle
    pool: DlmmPool
    builtBin: number
  }>()
  private readonly positionCostEstimates = new Map<string, {
    value: Promise<MeteoraCreatePositionCostEstimate>
    at: number
    signal?: AbortSignal
  }>()
  private draftReads = new WeakMap<MeteoraExecutionPoolState, PositionRead>()
  private previewGeneration = 0
  private positionPreview?: {
    poolAddress: string
    positionAddress: string
    wallet: string
    started: number
    value: ReturnType<MeteoraSdkClient['verifiedPosition']>
  }
  private latestDraft?: { address: string; at: number; value: Promise<PositionRead> }
  private rentEstimate?: { bins: number; at: number; value: Promise<number> }
  private readonly pools = createMeteoraPoolLoader<DlmmPool>((poolAddress) => (
    DLMM.create(this.connection, assertPublicKey(poolAddress, 'poolAddress'), { cluster: this.network })
  ))

  constructor(config: MeteoraClientConfig) {
    if (!config.rpcUrl) {
      throw new MeteoraClientError('RPC_NOT_CONFIGURED', 'rpcUrl is required for Meteora SDK operations')
    }
    this.network = config.network ?? 'mainnet-beta'
    this.programId = METEORA_DLMM_PROGRAM_IDS[this.network]
    this.connection = new MeteoraPoolConnection(
      config.rpcUrl,
      {
        commitment: 'confirmed',
        wsEndpoint: config.rpcWsUrl,
        disableRetryOnRateLimit: true, // Only the read-aware wrapper may retry.
        fetch: meteoraRpcFetch(config.fetch ?? ((url, init) => globalThis.fetch(url, init))),
      },
    )
    this.executionDefaults = resolveExecutionDefaults(config.execution)
    this.zap = new Zap(this.connection)
  }

  clearPoolCache(): void {
    this.preparedPositions = new WeakMap()
    this.draftReads = new WeakMap()
    this.latestDraft = undefined
    this.previewGeneration++
    this.positionPreview = undefined
    this.rentEstimate = undefined
    this.pools.clear()
    this.positionCostEstimates.clear()
  }

  async quoteRange(
    poolAddress: string,
    requestedMinPrice: string,
    requestedMaxPrice: string,
  ): Promise<MeteoraRangeQuote> {
    const minPrice = assertFinitePositiveDecimal(requestedMinPrice, 'requestedMinPrice')
    const maxPrice = assertFinitePositiveDecimal(requestedMaxPrice, 'requestedMaxPrice')
    if (minPrice.gte(maxPrice)) {
      throw new MeteoraClientError('INVALID_ARGUMENT', 'requestedMinPrice must be below requestedMaxPrice')
    }

    const pool = await this.getFreshPool(poolAddress)
    const activeBin = await pool.getActiveBin()
    const minBinId = pool.getBinIdFromPrice(minPrice.toNumber(), true)
    const maxBinId = pool.getBinIdFromPrice(maxPrice.toNumber(), false)
    assertBinRange(minBinId, maxBinId)
    this.assertPositionWidth(minBinId, maxBinId)

    const activePrice = new Decimal(activeBin.pricePerToken)
    const step = new Decimal(1).plus(new Decimal(pool.lbPair.binStep).div(10_000))
    const executableMinPrice = activePrice.mul(step.pow(minBinId - activeBin.binId))
    const executableMaxPrice = activePrice.mul(step.pow(maxBinId - activeBin.binId))

    return {
      poolAddress,
      activeBinId: activeBin.binId,
      activePrice: activePrice.toString(),
      requestedMinPrice: minPrice.toString(),
      requestedMaxPrice: maxPrice.toString(),
      minBinId,
      maxBinId,
      executableMinPrice: executableMinPrice.toString(),
      executableMaxPrice: executableMaxPrice.toString(),
      binCount: maxBinId - minBinId + 1,
    }
  }

  async buildCreatePosition(input: MeteoraBuildCreatePositionInput): Promise<MeteoraTransactionBundle> {
    const pool = await this.getFreshPool(input.poolAddress)
    const wallet = assertPublicKey(input.walletAddress, 'walletAddress')
    const position = Keypair.generate()
    const strategy = this.strategy(input)
    const transaction = await pool.initializePositionAndAddLiquidityByStrategy({
      positionPubKey: position.publicKey,
      totalXAmount: new BN(assertAtomicAmount(input.tokenXAtomic, 'tokenXAtomic')),
      totalYAmount: new BN(assertAtomicAmount(input.tokenYAtomic, 'tokenYAtomic')),
      strategy,
      user: wallet,
      slippage: this.slippagePercent(input.slippageBps),
    })

    return this.bundle('create_position', input.poolAddress, position.publicKey.toBase58(), [transaction], [position])
  }

  async buildAddLiquidity(input: MeteoraBuildAddLiquidityInput): Promise<MeteoraTransactionBundle> {
    return this.addToPool(await this.getFreshPool(input.poolAddress), input)
  }

  private async addToPool(pool: DlmmPool, input: MeteoraBuildAddLiquidityInput) {
    const wallet = assertPublicKey(input.walletAddress, 'walletAddress')
    const position = assertPublicKey(input.positionAddress, 'positionAddress')
    const transaction = await pool.addLiquidityByStrategy({
      positionPubKey: position,
      totalXAmount: new BN(assertAtomicAmount(input.tokenXAtomic, 'tokenXAtomic')),
      totalYAmount: new BN(assertAtomicAmount(input.tokenYAtomic, 'tokenYAtomic')),
      strategy: this.strategy(input),
      user: wallet,
      slippage: this.slippagePercent(input.slippageBps),
    })

    return this.bundle('add_liquidity', input.poolAddress, input.positionAddress, [transaction])
  }

  async buildClaim(input: MeteoraBuildPositionActionInput): Promise<MeteoraTransactionBundle> {
    const pool = await this.getPool(input.poolAddress)
    const wallet = assertPublicKey(input.walletAddress, 'walletAddress')
    const position = await pool.getPosition(assertPublicKey(input.positionAddress, 'positionAddress'))
    const transactions = await pool.claimAllRewardsByPosition({ owner: wallet, position })
    return this.bundle('claim', input.poolAddress, input.positionAddress, transactions)
  }

  async buildRemoveLiquidity(input: MeteoraBuildRemoveLiquidityInput): Promise<MeteoraTransactionBundle> {
    assertBinRange(input.fromBinId, input.toBinId)
    if (input.claimAndClose && input.removeBps !== 10_000) {
      throw new MeteoraClientError('INVALID_ARGUMENT', 'Claim and close requires removing all liquidity')
    }
    const pool = await this.getPool(input.poolAddress)
    const wallet = assertPublicKey(input.walletAddress, 'walletAddress')
    const positionAddress = assertPublicKey(input.positionAddress, 'positionAddress')
    const transactions = await pool.removeLiquidity({
      user: wallet,
      position: positionAddress,
      fromBinId: input.fromBinId,
      toBinId: input.toBinId,
      bps: new BN(assertBps(input.removeBps, 'removeBps', 1, 10_000)),
      shouldClaimAndClose: input.claimAndClose ?? false,
    })
    return this.bundle(input.claimAndClose ? 'close_position' : 'remove_liquidity',
      input.poolAddress, input.positionAddress, transactions)
  }

  async buildClosePosition(input: MeteoraBuildPositionActionInput): Promise<MeteoraTransactionBundle> {
    const pool = await this.getPool(input.poolAddress)
    const wallet = assertPublicKey(input.walletAddress, 'walletAddress')
    const position = await pool.getPosition(assertPublicKey(input.positionAddress, 'positionAddress'))
    const transaction = await pool.closePosition({ owner: wallet, position })
    return this.bundle('close_position', input.poolAddress, input.positionAddress, [transaction])
  }

  async buildPlaceLimitOrder(input: MeteoraBuildPlaceLimitOrderInput): Promise<MeteoraTransactionBundle> {
    if (input.params.bins.length > MAX_BIN_PER_LIMIT_ORDER.toNumber()) {
      throw new MeteoraClientError(
        'INVALID_LIMIT_ORDER',
        `Limit order exceeds Meteora's ${MAX_BIN_PER_LIMIT_ORDER.toString()}-bin protocol limit`,
      )
    }
    const pool = await this.getFreshPool(input.poolAddress)
    const wallet = assertPublicKey(input.walletAddress, 'walletAddress')
    const limitOrder = Keypair.generate()
    const transaction = await pool.placeLimitOrder({
      owner: wallet,
      payer: wallet,
      sender: wallet,
      limitOrder: limitOrder.publicKey,
      params: input.params as Omit<PlaceLimitOrderParams, 'padding'>,
    })
    return this.bundle(
      'place_limit_order',
      input.poolAddress,
      limitOrder.publicKey.toBase58(),
      [transaction],
      [limitOrder],
    )
  }

  async getExecutionPoolState(poolAddress: string): Promise<MeteoraExecutionPoolState> {
    return this.readPositionState(poolAddress, true)
  }

  private positionRead(address: string, refresh = false): Promise<PositionRead> {
    const prior = this.latestDraft
    const at = Date.now()
    if (!refresh && prior?.address === address && at >= prior.at && at - prior.at < DRAFT_READ_MS) {
      return prior.value
    }
    const value = this.getFreshPool(address).then(async pool => {
      const activeBin = await pool.getActiveBin()
      // Start the reuse window when the bin arrives. Otherwise a slow first
      // load forces another identical read just to turn the quote into a draft.
      const readAt = Date.now()
      if (this.latestDraft?.value === value) this.latestDraft.at = readAt
      return { pool, activeBin, readAt }
    })
    this.latestDraft = { address, at, value }
    void value.catch(() => {
      if (this.latestDraft?.value === value) this.latestDraft = undefined
    })
    return value
  }

  private draftState(read: PositionRead) {
    const state = this.stateFromActiveBin(read.pool, read.activeBin)
    this.draftReads.set(state, read)
    return state
  }

  private async readPositionState(poolAddress: string, refresh = false) {
    return this.draftState(await this.positionRead(poolAddress, refresh))
  }

  private recentRead(state: MeteoraExecutionPoolState, address: string) {
    const read = this.draftReads.get(state)
    if (!read || read.pool.pubkey.toBase58() !== address || state.poolAddress !== address
      || state.activeBinId !== read.activeBin.binId) return
    const age = Date.now() - read.readAt
    return age >= 0 && age < DRAFT_READ_MS ? read : undefined
  }

  /**
   * Fetch a bounded, real liquidity window from DLMM. This intentionally uses
   * the SDK bin read rather than deriving a second chart series from a user's
   * deposit values.
   */
  async getBinsAroundActiveBin(
    poolAddress: string,
    binsToLeft: number,
    binsToRight: number,
  ): Promise<{ activeBinId: number; bins: MeteoraPoolBinLiquidity[] }> {
    if (!Number.isInteger(binsToLeft) || !Number.isInteger(binsToRight)
      || binsToLeft < 0 || binsToRight < 0 || binsToLeft + binsToRight > 256) {
      throw new MeteoraClientError('INVALID_ARGUMENT', 'Requested liquidity bin window must be between 0 and 256 bins')
    }
    const pool = await this.getFreshPool(poolAddress)
    const result = await pool.getBinsAroundActiveBin(binsToLeft, binsToRight)
    return {
      activeBinId: result.activeBin,
      bins: result.bins.map((bin) => ({
        binId: bin.binId,
        price: new Decimal(bin.pricePerToken).toString(),
        xAtomic: bin.xAmount.toString(),
        yAtomic: bin.yAmount.toString(),
      })),
    }
  }

  /** Read exactly the chart's selected canonical bin window. */
  /**
   * The exact allocator used by `initializePositionAndAddLiquidityByStrategy`.
   * If the active bin moved since the preview snapshot, return null rather
   * than presenting a misleading mixed-bin chart.
   */
  async getStrategyAllocation(
    preview: MeteoraCreatePositionPreview,
  ): Promise<MeteoraStrategyBinAllocation[] | null> {
    const read = this.recentRead(preview.poolState, preview.poolState.poolAddress)
    const pool = read?.pool ?? await this.getFreshPool(preview.poolState.poolAddress)
    const activeBin = read?.activeBin ?? await pool.getActiveBin()
    if (activeBin.binId !== preview.poolState.activeBinId) return null
    const amounts = toAmountsBothSideByStrategy(
      preview.poolState.activeBinId,
      preview.poolState.binStep,
      preview.range.minBinId,
      preview.range.maxBinId,
      new BN(preview.amounts.tokenXAtomic),
      new BN(preview.amounts.tokenYAtomic),
      activeBin.xAmount,
      activeBin.yAmount,
      strategyToSdkValue(preview.strategy) as StrategyType,
      pool.tokenX.mint,
      pool.tokenY.mint,
      pool.clock,
    )
    return amounts.map((amount) => ({
      binId: amount.binId,
      xAtomic: amount.amountX.toString(),
      yAtomic: amount.amountY.toString(),
    }))
  }

  async getBinsBetweenBounds(
    poolAddress: string,
    minBinId: number,
    maxBinId: number,
  ): Promise<{ activeBinId: number; activePrice: string; bins: MeteoraPoolBinLiquidity[] }> {
    if (!Number.isInteger(minBinId) || !Number.isInteger(maxBinId) || minBinId > maxBinId
      || maxBinId - minBinId + 1 > 128) {
      throw new MeteoraClientError('INVALID_ARGUMENT', 'Requested liquidity window must be an ordered range of at most 128 bins')
    }
    const pool = await this.getFreshPool(poolAddress)
    const state = await this.poolState(pool)
    const result = await pool.getBinsBetweenLowerAndUpperBound(minBinId, maxBinId)
    return {
      activeBinId: state.activeBinId,
      activePrice: state.activePrice,
      bins: result.bins.map((bin) => ({
        binId: bin.binId,
        price: new Decimal(bin.pricePerToken).toString(),
        xAtomic: bin.xAmount.toString(),
        yAtomic: bin.yAmount.toString(),
      })),
    }
  }

  async getExecutionCapabilities(poolAddress: string): Promise<{
    createPosition: true
    zapIn: true
    limitOrder: boolean
  }> {
    const pool = await this.getFreshPool(poolAddress)
    return {
      createPosition: true,
      zapIn: true,
      limitOrder: isSupportLimitOrder(pool.lbPair),
    }
  }

  async previewCreatePosition(
    request: MeteoraCreatePositionRequest,
    now?: Date,
    autoFill?: MeteoraAutoFillQuote,
  ): Promise<MeteoraCreatePositionPreview> {
    // Never trust a caller-supplied pool snapshot. Only reuse a matching
    // live SDK read from this instance, rebuilding state from the SDK data.
    const read = autoFill && this.recentRead(autoFill.poolState, request.poolAddress)
    const state = read ? this.draftState(read) : await this.readPositionState(request.poolAddress)
    return createPositionPreview(state, request, {
      defaults: this.executionDefaults,
      now,
    })
  }

  async quoteAutoFill(input: MeteoraAutoFillRequest): Promise<MeteoraAutoFillQuote> {
    const read = await this.positionRead(input.poolAddress)
    const { activeBin } = read
    const state = this.draftState(read)
    const range = createZapInPreview(state, {
      poolAddress: input.poolAddress,
      strategy: input.strategy,
      range: input.range,
      inputToken: input.inputToken,
      amount: input.amount,
    }).range
    if (range.minBinId > state.activeBinId || range.maxBinId < state.activeBinId) {
      throw new MeteoraClientError(
        'INVALID_DEPOSIT_COMBINATION',
        'Auto-Fill requires a range containing the current active bin',
      )
    }

    const inputAtomic = new BN(
      input.inputToken === 'x'
        ? decimalToAtomicAmount(input.amount, state.tokenX.decimals, 'amount')
        : decimalToAtomicAmount(input.amount, state.tokenY.decimals, 'amount'),
    )
    const strategy = strategyToSdkValue(input.strategy) as StrategyType
    const tokenXAtomic = input.inputToken === 'x'
      ? inputAtomic
      : autoFillXByStrategy(
        state.activeBinId,
        state.binStep,
        inputAtomic,
        activeBin.xAmount,
        activeBin.yAmount,
        range.minBinId,
        range.maxBinId,
        strategy,
      )
    const tokenYAtomic = input.inputToken === 'y'
      ? inputAtomic
      : autoFillYByStrategy(
        state.activeBinId,
        state.binStep,
        inputAtomic,
        activeBin.xAmount,
        activeBin.yAmount,
        range.minBinId,
        range.maxBinId,
        strategy,
      )
    if (tokenXAtomic.isZero() || tokenYAtomic.isZero()) {
      throw new MeteoraClientError(
        'INVALID_DEPOSIT_COMBINATION',
        'The selected amount and range cannot produce a two-token Auto-Fill quote',
      )
    }

    return {
      poolState: state,
      range,
      inputToken: input.inputToken,
      tokenXAmount: atomicToDecimal(tokenXAtomic.toString(), state.tokenX.decimals),
      tokenYAmount: atomicToDecimal(tokenYAtomic.toString(), state.tokenY.decimals),
      tokenXAtomic: tokenXAtomic.toString(),
      tokenYAtomic: tokenYAtomic.toString(),
    }
  }

  async buildCreatePositionFromPreview(input: {
    walletAddress: string
    preview: MeteoraCreatePositionPreview
    now?: Date
  }): Promise<MeteoraTransactionBundle> {
    assertPreviewUsable(input.preview, input.now)
    const prepared = this.preparedPositions.get(input.preview)
    if (prepared) {
      this.preparedPositions.delete(input.preview)
      if (prepared.walletAddress !== input.walletAddress) {
        throw new MeteoraClientError('PREVIEW_INPUT_CHANGED', 'Wallet changed after estimating the position')
      }
      // Only the live bin ID is needed here. Read the pair directly, avoiding
      // a second RPC to fetch the bin's allocation amounts before simulation.
      const pair = await prepared.pool.program.account.lbPair.fetch(prepared.pool.pubkey, 'confirmed')
      assertPreviewUsable(input.preview, input.now)
      this.assertBuildBinCompatible(input.preview, input.preview.poolState.activeBinId, pair.activeId)
      this.assertBuildBinCompatible(input.preview, prepared.builtBin, pair.activeId)
      return prepared.bundle
    }
    const pool = await this.getFreshPool(input.preview.poolState.poolAddress)
    assertPoolStateCompatible(input.preview, await this.poolState(pool))
    return this.buildPositionDraft(pool, input)
  }

  private async buildPositionDraft(pool: DlmmPool, input: {
    walletAddress: string
    preview: MeteoraCreatePositionPreview
  }): Promise<MeteoraTransactionBundle> {
    const wallet = assertPublicKey(input.walletAddress, 'walletAddress')
    const position = Keypair.generate()
    const transaction = await pool.initializePositionAndAddLiquidityByStrategy({
      positionPubKey: position.publicKey,
      totalXAmount: new BN(input.preview.amounts.tokenXAtomic),
      totalYAmount: new BN(input.preview.amounts.tokenYAtomic),
      strategy: {
        minBinId: input.preview.range.minBinId,
        maxBinId: input.preview.range.maxBinId,
        strategyType: strategyToSdkValue(input.preview.strategy) as StrategyType,
        ...(input.preview.depositMode === 'single_sided'
          ? { singleSidedX: input.preview.amounts.tokenXAtomic !== '0' }
          : {}),
      },
      user: wallet,
      slippage: this.slippagePercent(input.preview.defaults.liquiditySlippageBps),
    })
    return this.bundle(
      'create_position',
      input.preview.poolState.poolAddress,
      position.publicKey.toBase58(),
      [transaction],
      [position],
      input.preview,
    )
  }

  /**
   * Read-only estimate for the review/MAX reserve. It constructs no signed
   * transaction and never submits one. The official SDK may perform an
   * unsigned compute-unit simulation while assembling its estimate. Account-creation rent is
   * intentionally not guessed here; the build message gives us a concrete
   * position rent and maximum base network fee only.
   */
  async estimateCreatePositionCosts(input: {
    signal?: AbortSignal
    walletAddress: string
    preview: MeteoraCreatePositionPreview
  }): Promise<MeteoraCreatePositionCostEstimate> {
    return (await this.priceCreatePosition(input, 'estimate')).estimate
  }

  private assertBuildBinCompatible(
    preview: MeteoraCreatePositionPreview, builtBin: number, activeBin: number,
  ): void {
    if (!Number.isInteger(activeBin) || !Number.isInteger(builtBin)
      || Math.abs(builtBin - activeBin) > preview.defaults.maxActiveBinSlippage) {
      throw new MeteoraClientError('POOL_STATE_CHANGED', 'Pool moved since transaction preparation. Refresh the preview.')
    }
  }

  /** Price the actual deposit before starting the user's review window. */
  async prepareCreatePositionForReview(input: {
    signal?: AbortSignal
    walletAddress: string
    preview: MeteoraCreatePositionPreview
  }) {
    const { estimate, bundle, pool, builtBin } = await this.priceCreatePosition(input, 'review')
    checkPreparation(input.signal)
    const state = await this.poolState(pool)
    checkPreparation(input.signal)
    const draft = input.preview
    assertPoolStateCompatible(draft, state)
    this.assertBuildBinCompatible(draft, builtBin, state.activeBinId)
    const preview = createPositionPreview(state, draft.request, { defaults: draft.defaults })
    if (preview.range.minBinId !== draft.range.minBinId || preview.range.maxBinId !== draft.range.maxBinId
      || preview.amounts.tokenXAtomic !== draft.amounts.tokenXAtomic || preview.amounts.tokenYAtomic !== draft.amounts.tokenYAtomic
      || preview.strategy !== draft.strategy || preview.depositMode !== draft.depositMode) {
      throw new MeteoraClientError('POOL_STATE_CHANGED', 'Deposit changed during preparation. Refresh the preview.')
    }
    if (estimate.complete && estimate.maximumNetworkFeeLamports !== null) {
      this.preparedPositions.set(preview, {
        walletAddress: input.walletAddress, pool, builtBin,
        bundle: this.bundle('create_position', bundle.poolAddress, bundle.resourceAddress,
          bundle.transactions, bundle.additionalSigners, preview),
      })
      // React Native timers are numeric. Node timers should not keep a CLI alive.
      const timer = setTimeout(() => this.preparedPositions.delete(preview), preview.defaults.previewTtlMs) as number | { unref(): void }
      if (typeof timer === 'object') timer.unref()
    }
    return { preview, estimate }
  }

  /** Reprice the exact unsigned bundle before the controller refreshes its signing blockhash. */
  async buildReviewedPosition(input: {
    walletAddress: string
    preview: MeteoraCreatePositionPreview
    reviewed: MeteoraCreatePositionCostEstimate
  }): Promise<MeteoraTransactionBundle> {
    const { bundle, estimate } = await this.priceCreatePosition(input, 'execute')
    assertPreviewUsable(input.preview)
    if (!estimate.complete || estimate.maximumNetworkFeeLamports === null
      || (Object.keys(estimate) as (keyof MeteoraCreatePositionCostEstimate)[])
        .some(key => estimate[key] !== input.reviewed[key])) {
      throw new MeteoraClientError('PREVIEW_INPUT_CHANGED', 'Position costs changed. Refresh and confirm the new estimate.')
    }
    return bundle
  }

  private positionRent(bins: number, executing: boolean) {
    // Rent depends only on account size on this connection. Reuse the
    // estimate while editing, never for the final reviewed-cost comparison.
    const load = () => getPositionRentExemption(this.connection, new BN(bins))
    if (executing) return load()
    const prior = this.rentEstimate
    if (prior?.bins === bins && Date.now() - prior.at < 30_000) return prior.value
    const value = load()
    this.rentEstimate = { bins, at: Date.now(), value }
    void value.catch(() => {
      if (this.rentEstimate?.value === value) this.rentEstimate = undefined
    })
    return value
  }

  private async priceCreatePosition(input: {
    signal?: AbortSignal
    walletAddress: string
    preview: MeteoraCreatePositionPreview
  }, phase: 'estimate' | 'review' | 'execute') {
    assertPreviewUsable(input.preview)
    checkPreparation(input.signal)
    const state = input.preview.poolState
    const read = phase === 'execute' ? undefined : this.recentRead(state, state.poolAddress)
    const poolReady = read ? Promise.resolve(read.pool) : this.getFreshPool(state.poolAddress)
    const bundleReady = read ? this.buildPositionDraft(read.pool, input)
      : this.buildCreatePositionFromPreview(input)
    const quoteReady = poolReady.then(pool => pool.quoteCreatePosition({
      strategy: {
        minBinId: input.preview.range.minBinId,
        maxBinId: input.preview.range.maxBinId,
        strategyType: strategyToSdkValue(input.preview.strategy) as StrategyType,
        ...(input.preview.depositMode === 'single_sided'
          ? { singleSidedX: input.preview.amounts.tokenXAtomic !== '0' }
          : {}),
      },
    }))
    // Only fee calculation needs the assembled messages. Rent, the account
    // quote and the pricing blockhash are independent of transaction assembly.
    const feesReady = Promise.all([bundleReady, this.connection.getLatestBlockhash('confirmed')])
      .then(([bundle, blockhash]) => {
        checkPreparation(input.signal)
        const payer = assertPublicKey(input.walletAddress, 'walletAddress')
        return Promise.all(bundle.transactions.map(async (transaction) => {
          transaction.recentBlockhash = blockhash.blockhash
          transaction.feePayer = payer
          const value = await this.connection.getFeeForMessage(transaction.compileMessage(), 'confirmed')
          return value.value
        }))
      })
    const [positionRentLamports, bundle, pool, quote, fees] = await Promise.all([
      this.positionRent(input.preview.range.binCount, phase === 'execute'),
      bundleReady, poolReady, quoteReady, feesReady,
    ])
    checkPreparation(input.signal)
    const builtBin = pool.lbPair.activeId
    const ataProgram = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
    const ataCreations = bundle.transactions.flatMap((transaction) => transaction.instructions)
      .filter((instruction) => instruction.programId.toBase58() === ataProgram).length
    // The SDK's token-account constant is exact for legacy SPL accounts. A
    // Token-2022 account may have extensions, so preserve an unavailable
    // result instead of understating its rent.
    // DLMM.create already loaded both mint accounts, including their owners.
    const legacyMints = [pool.tokenX, pool.tokenY].every(token =>
      token.owner?.toBase58() === 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
    const tokenAccountRentLamports = ataCreations === 0 ? '0'
      : legacyMints ? (BigInt(TOKEN_ACCOUNT_FEE_BN.toString()) * BigInt(ataCreations)).toString() : null
    const estimate: MeteoraCreatePositionCostEstimate = {
      positionRentLamports: String(positionRentLamports),
      positionReallocRentLamports: decimalSolToLamports(quote.positionReallocCost),
      binArrayRentLamports: decimalSolToLamports(quote.binArrayCost),
      bitmapExtensionRentLamports: decimalSolToLamports(quote.bitmapExtensionCost),
      tokenAccountRentLamports,
      maximumNetworkFeeLamports: fees.some((fee) => fee === null)
        ? null
        : fees.reduce((total, fee) => total + BigInt(fee ?? 0), 0n).toString(),
      transactionCount: bundle.transactions.length,
      complete: tokenAccountRentLamports !== null,
    }
    return { estimate, bundle, pool, builtBin }
  }

  /**
   * Build a minimal one-atomic-unit position solely to quote account rent and
   * fees for an editable range. It never becomes an executable UI preview.
   */
  async estimatePositionCostsForRange(input: {
    poolAddress: string
    walletAddress: string
    strategy: MeteoraCreatePositionRequest['strategy']
    minPrice: string
    maxPrice: string
    /** Empty forms conservatively quote two token accounts; edited drafts match their deposit shape. */
    depositMode?: 'two_token' | 'single_sided'
    inputToken?: 'x' | 'y'
    cacheKey?: string
    signal?: AbortSignal
  }): Promise<MeteoraCreatePositionCostEstimate> {
    const { signal, ...params } = input
    checkPreparation(signal)
    const key = JSON.stringify(params)
    const existing = this.positionCostEstimates.get(key)
    const at = Date.now()
    if (existing && !existing.signal?.aborted && (!existing.signal || existing.signal === signal)
      && at >= existing.at && at - existing.at < 30_000) return existing.value
    const source = this.latestDraft?.address === input.poolAddress
      ? this.readPositionState(input.poolAddress)
      : this.getExecutionPoolState(input.poolAddress)
    const estimate = source.then((state) => {
      checkPreparation(signal)
      const preview = createPositionPreview(state, input.depositMode === 'single_sided'
        ? {
          poolAddress: input.poolAddress,
          strategy: input.strategy,
          range: { kind: 'manual', minPrice: input.minPrice, maxPrice: input.maxPrice },
          depositMode: 'single_sided',
          inputToken: input.inputToken ?? 'x',
          amount: atomicToDecimal('1', (input.inputToken ?? 'x') === 'x' ? state.tokenX.decimals : state.tokenY.decimals),
        }
        : {
          poolAddress: input.poolAddress,
          strategy: input.strategy,
          range: { kind: 'manual', minPrice: input.minPrice, maxPrice: input.maxPrice },
          depositMode: 'two_token',
          tokenXAmount: atomicToDecimal('1', state.tokenX.decimals),
          tokenYAmount: atomicToDecimal('1', state.tokenY.decimals),
        })
      return this.estimateCreatePositionCosts({ walletAddress: input.walletAddress, preview, signal })
    }).then((result) => {
      // An unavailable fee or rent is retryable; keep concurrent reads joined
      // but do not make a later Retry reuse the same incomplete result.
      const entry = this.positionCostEstimates.get(key)
      if (entry?.value === estimate) {
        if (!result.complete || result.maximumNetworkFeeLamports === null) this.positionCostEstimates.delete(key)
        else entry.signal = undefined
      }
      return result
    }).catch((cause) => {
      if (this.positionCostEstimates.get(key)?.value === estimate) this.positionCostEstimates.delete(key)
      throw cause
    })
    if (this.positionCostEstimates.size >= 32) {
      this.positionCostEstimates.delete(this.positionCostEstimates.keys().next().value!)
    }
    this.positionCostEstimates.set(key, { value: estimate, at, signal })
    return estimate
  }

  async previewLimitOrder(
    request: MeteoraLimitOrderRequest,
    now = new Date(),
  ): Promise<MeteoraLimitOrderPreview> {
    const pool = await this.getFreshPool(request.poolAddress)
    return createLimitOrderPreview(await this.poolState(pool), request, {
      defaults: this.executionDefaults,
      now,
    })
  }

  async buildLimitOrderFromPreview(input: {
    walletAddress: string
    preview: MeteoraLimitOrderPreview
    now?: Date
  }): Promise<MeteoraTransactionBundle> {
    assertPreviewUsable(input.preview, input.now)
    const pool = await this.getFreshPool(input.preview.poolState.poolAddress)
    assertPoolStateCompatible(input.preview, await this.poolState(pool))
    const wallet = assertPublicKey(input.walletAddress, 'walletAddress')
    const limitOrder = Keypair.generate()
    const transaction = await pool.placeLimitOrder({
      owner: wallet,
      payer: wallet,
      sender: wallet,
      limitOrder: limitOrder.publicKey,
      params: {
        isAskSide: input.preview.side === 'sell',
        relativeBin: {
          activeId: input.preview.poolState.activeBinId,
          maxActiveBinSlippage: input.preview.defaults.maxActiveBinSlippage,
        },
        bins: [{
          id: input.preview.relativeBinId,
          amount: new BN(input.preview.inputTokenAtomic),
        }],
      },
    })
    return this.bundle(
      'place_limit_order',
      input.preview.poolState.poolAddress,
      limitOrder.publicKey.toBase58(),
      [transaction],
      [limitOrder],
      input.preview,
    )
  }

  async previewZapIn(
    request: MeteoraZapInRequest,
    now = new Date(),
  ): Promise<MeteoraZapInPreview> {
    const pool = await this.getFreshPool(request.poolAddress)
    const state = await this.poolState(pool)
    const basePreview = createZapInPreview(state, request, {
      defaults: this.executionDefaults,
      now,
    })
    try {
      const estimate = await this.estimateZap(pool, basePreview)
      return createZapInPreview(state, request, {
        defaults: this.executionDefaults,
        now,
        estimate: {
          route: estimate.quote === null
            ? 'none'
            : estimate.quote.route === DlmmDirectSwapQuoteRoute.Dlmm
              ? 'dlmm'
              : 'jupiter',
          swapAmountAtomic: estimate.swapAmount.toString(),
          expectedOutputAtomic: estimate.expectedOutput.toString(),
          minimumOutputAtomic: estimate.quote === null
            ? '0'
            : estimate.quote.route === DlmmDirectSwapQuoteRoute.Dlmm
              ? estimate.quote.originalQuote.minOutAmount.toString()
              : estimate.quote.originalQuote.otherAmountThreshold,
          priceImpactPct: estimate.quote === null
            ? '0'
            : estimate.quote.route === DlmmDirectSwapQuoteRoute.Dlmm
              ? estimate.quote.originalQuote.priceImpact.toString()
              : estimate.quote.originalQuote.priceImpactPct,
          postSwapXAtomic: estimate.postSwapX.toString(),
          postSwapYAtomic: estimate.postSwapY.toString(),
        },
      })
    } catch (cause) {
      if (cause instanceof MeteoraClientError) throw cause
      throw new MeteoraClientError(
        'ZAP_UNAVAILABLE',
        'Meteora could not produce a direct Zap In estimate for this pool token',
        null,
        cause,
      )
    }
  }

  async buildZapInFromPreview(input: {
    walletAddress: string
    preview: MeteoraZapInPreview
    now?: Date
  }): Promise<MeteoraTransactionBundle> {
    assertPreviewUsable(input.preview, input.now)
    const pool = await this.getFreshPool(input.preview.poolState.poolAddress)
    assertPoolStateCompatible(input.preview, await this.poolState(pool))
    const wallet = assertPublicKey(input.walletAddress, 'walletAddress')
    const position = Keypair.generate()
    try {
      const estimate = await this.estimateZap(pool, input.preview)
      const params = await this.zap.getZapInDlmmDirectParams({
        user: wallet,
        lbPair: pool.pubkey,
        inputTokenMint: input.preview.inputToken === 'x'
          ? pool.tokenX.publicKey
          : pool.tokenY.publicKey,
        amountIn: new BN(input.preview.inputTokenAtomic),
        maxActiveBinSlippage: input.preview.defaults.maxActiveBinSlippage,
        minDeltaId: input.preview.range.minBinId - input.preview.poolState.activeBinId,
        maxDeltaId: input.preview.range.maxBinId - input.preview.poolState.activeBinId,
        strategy: strategyToSdkValue(input.preview.strategy) as StrategyType,
        favorXInActiveId: input.preview.defaults.favorXInActiveId,
        maxAccounts: input.preview.defaults.maxAccounts,
        swapSlippageBps: input.preview.defaults.swapSlippageBps,
        maxTransferAmountExtendPercentage:
          input.preview.defaults.maxTransferAmountExtendPercentage,
        directSwapEstimate: estimate,
      })
      const response = await this.zap.buildZapInDlmmTransaction({
        ...params,
        position: position.publicKey,
      })
      const transactions = [
        ...(response.setupTransaction ? [response.setupTransaction] : []),
        ...response.swapTransactions,
        response.ledgerTransaction,
        response.zapInTransaction,
        response.cleanUpTransaction,
      ]
      const stepKinds: MeteoraTransactionPlanStep['kind'][] = [
        ...(response.setupTransaction ? ['setup' as const] : []),
        ...response.swapTransactions.map(() => 'swap' as const),
        'ledger',
        'execute',
        'cleanup',
      ]
      return this.bundle(
        'zap_in',
        input.preview.poolState.poolAddress,
        position.publicKey.toBase58(),
        transactions,
        [position],
        input.preview,
        stepKinds,
      )
    } catch (cause) {
      if (cause instanceof MeteoraClientError) throw cause
      throw new MeteoraClientError(
        'ZAP_UNAVAILABLE',
        'Meteora could not build the direct Zap In transaction plan',
        null,
        cause,
      )
    }
  }

  async buildCancelLimitOrder(input: MeteoraBuildLimitOrderActionInput): Promise<MeteoraTransactionBundle> {
    if (!input.binIds?.length) {
      throw new MeteoraClientError('INVALID_ARGUMENT', 'binIds are required to cancel a limit order')
    }
    const pool = await this.getPool(input.poolAddress)
    const wallet = assertPublicKey(input.walletAddress, 'walletAddress')
    const transaction = await pool.cancelLimitOrder({
      limitOrderPubkey: assertPublicKey(input.limitOrderAddress, 'limitOrderAddress'),
      owner: wallet,
      rentReceiver: wallet,
      binIds: input.binIds,
    })
    return this.bundle('cancel_limit_order', input.poolAddress, input.limitOrderAddress, [transaction])
  }

  async buildCloseLimitOrder(input: MeteoraBuildLimitOrderActionInput): Promise<MeteoraTransactionBundle> {
    const pool = await this.getPool(input.poolAddress)
    const wallet = assertPublicKey(input.walletAddress, 'walletAddress')
    const transaction = await pool.closeLimitOrderIfEmpty({
      limitOrder: assertPublicKey(input.limitOrderAddress, 'limitOrderAddress'),
      owner: wallet,
      rentReceiver: wallet,
    })
    return this.bundle('close_limit_order', input.poolAddress, input.limitOrderAddress, [transaction])
  }

  /** Bind a fresh position read to its actual pair and rent-bearing account. */
  private async verifiedPosition(poolAddress: string, positionAddress: string) {
    const key = assertPublicKey(positionAddress, 'positionAddress')
    const [pool, account] = await Promise.all([
      this.getFreshPool(poolAddress),
      this.connection.getAccountInfo(key, 'confirmed'),
    ])
    if (!account || !account.owner.equals(pool.program.programId)
      || !wrapPosition(pool.program, key, account).lbPair().equals(pool.pubkey)) {
      throw new MeteoraClientError('INVALID_ARGUMENT', 'The position does not belong to this pool.')
    }
    const position = await pool.getPosition(key)
    return { pool, account, position }
  }

  // Share one chart/preview read, including work still in flight. Measure
  // from request start so slow responses never renew their own lifetime.
  private previewPosition(poolAddress: string, positionAddress: string, wallet: string, maxAge = 8_000) {
    const cached = this.positionPreview
    const started = Date.now()
    if (cached && cached.poolAddress === poolAddress && cached.positionAddress === positionAddress
      && cached.wallet === wallet && started >= cached.started && started - cached.started < maxAge) return cached

    const generation = this.previewGeneration
    const value = this.verifiedPosition(poolAddress, positionAddress).then(result => {
      if (generation !== this.previewGeneration) {
        throw new MeteoraClientError('INVALID_ARGUMENT', 'Position changed. Refresh your position.')
      }
      if (result.position.positionData.owner.toBase58() !== wallet) {
        throw new MeteoraClientError('INVALID_ARGUMENT', 'The connected wallet does not own this position.')
      }
      return result
    })
    this.positionPreview = { poolAddress, positionAddress, wallet, started, value }
    void value.catch(() => {
      if (this.positionPreview?.value === value) this.positionPreview = undefined
    })
    return this.positionPreview
  }

  async getPositionForChart(poolAddress: string, positionAddress: string, wallet: string): Promise<LbPosition> {
    return (await this.previewPosition(poolAddress, positionAddress, wallet).value).position
  }

  async getVerifiedPosition(poolAddress: string, positionAddress: string): Promise<LbPosition> {
    return (await this.verifiedPosition(poolAddress, positionAddress)).position
  }

  private manageAmounts(pool: DlmmPool, position: LbPosition, lamports: number) {
    const tokens = [pool.tokenX, pool.tokenY, ...pool.rewards.filter(Boolean)]
    if (tokens.some(token => token?.owner.toBase58() !== 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')) {
      throw new MeteoraClientError('INVALID_ARGUMENT', 'Cannot verify transfer fees for this token program.')
    }
    return {
      data: position.positionData,
      activeBinId: pool.lbPair.activeId,
      lamports,
      mintDecimals: Object.fromEntries(tokens.flatMap(token =>
        token ? [[token.publicKey.toBase58(), token.mint.decimals] as const] : [])),
      mintX: pool.tokenX.publicKey.toBase58(),
      mintY: pool.tokenY.publicKey.toBase58(),
      rewardMints: pool.lbPair.rewardInfos.map(info => info.mint.equals(PublicKey.default) ? null : info.mint.toBase58()),
    }
  }

  // Display only. Keep the original read time even if a chart loaded it.
  async readManageSnapshot(poolAddress: string, positionAddress: string, wallet: string, refresh = false) {
    const read = this.previewPosition(poolAddress, positionAddress, wallet, refresh ? 0 : 60_000)
    const { pool, account, position } = await read.value
    return {
      wallet, poolAddress, positionAddress, asOf: new Date(read.started).toISOString(),
      ...this.manageAmounts(pool, position, account.lamports),
    }
  }

  async readManagePosition(poolAddress: string, positionAddress: string, preview?: { wallet: string }) {
    const { pool, account, position } = preview
      ? await this.previewPosition(poolAddress, positionAddress, preview.wallet).value
      : await this.verifiedPosition(poolAddress, positionAddress)
    return {
      // Bind unsigned builders to this verified read only. Execution obtains
      // another fresh read, even when the pool loader has a cached entry.
      buildClaim: async () => this.bundle('claim', poolAddress, positionAddress,
        await pool.claimAllRewardsByPosition({ owner: position.positionData.owner, position })),
      buildClosePosition: async () => this.bundle('close_position', poolAddress, positionAddress,
        [await pool.closePosition({ owner: position.positionData.owner, position })]),
      buildAddLiquidity: (amounts: Pick<MeteoraBuildAddLiquidityInput, 'tokenXAtomic' | 'tokenYAtomic' | 'strategy'>) =>
        this.addToPool(pool, {
          ...amounts, walletAddress: position.positionData.owner.toBase58(), poolAddress, positionAddress,
          minBinId: position.positionData.lowerBinId, maxBinId: position.positionData.upperBinId,
        }),
      ...this.manageAmounts(pool, position, account.lamports),
      // Resolve the installed program's instruction layout instead of
      // hard-coding discriminators and account indexes in the application.
      instructionLayout: pool.program.idl.instructions.map(ix => ({
        name: String(ix.name), discriminator: Array.from<number>(ix.discriminator),
        accounts: ix.accounts.map(a => String(a.name)),
      })),
    }
  }

  async getPosition(poolAddress: string, positionAddress: string): Promise<LbPosition> {
    const pool = await this.getPool(poolAddress)
    return pool.getPosition(assertPublicKey(positionAddress, 'positionAddress'))
  }

  /** A missing signature needs stronger evidence than the post-confirmation UI check. */
  async inspectPreparedCreate(input: {
    resourceAddress: string | null
    walletAddress: string
    poolAddress: string
    preparedLastValidBlockHeight: number | null
  }): Promise<'visible' | 'expired_absent' | 'unknown'> {
    if (!input.resourceAddress) return 'unknown'
    try {
      const address = assertPublicKey(input.resourceAddress, 'resourceAddress')
      // Pin both reads past expiry even when the gateway load-balances RPC nodes.
      const { absoluteSlot, blockHeight } = await this.connection.getEpochInfo('finalized')
      const config = { commitment: 'finalized' as const, minContextSlot: absoluteSlot }
      const account = await this.connection.getAccountInfoAndContext(address, config)
      if (!Number.isSafeInteger(absoluteSlot) || !(account.context.slot >= absoluteSlot)) return 'unknown'
      if (account.value !== null) {
        const position = await this.getVerifiedPosition(input.poolAddress, input.resourceAddress)
        return position.positionData.owner.toBase58() === input.walletAddress ? 'visible' : 'unknown'
      }
      const expiry = input.preparedLastValidBlockHeight
      if (expiry === null || expiry <= 0 || blockHeight === undefined || !Number.isSafeInteger(blockHeight) || !(blockHeight > expiry)) return 'unknown'
      // An already closed position must not be called an unsubmitted create.
      const history = await this.connection.getSignaturesForAddress(
        address, { limit: 1, minContextSlot: account.context.slot }, 'finalized',
      )
      return history.length === 0 ? 'expired_absent' : 'unknown'
    } catch {
      return 'unknown'
    }
  }

  async isExecutionResourceVisible(input: {
    action: string
    poolAddress: string
    resourceAddress: string | null
  }): Promise<boolean> {
    if (!input.resourceAddress) return false
    try {
      if (input.action === 'create_position' || input.action === 'zap_in') {
        await this.getPosition(input.poolAddress, input.resourceAddress)
        return true
      }
      const account = await this.connection.getAccountInfo(
        assertPublicKey(input.resourceAddress, 'resourceAddress'),
        'confirmed',
      )
      // A confirmed close returns rent and removes the position account.
      // An RPC failure is still unknown and falls through to the catch.
      return input.action === 'close_position' ? account === null : account !== null
    } catch {
      return false
    }
  }

  private getPool(poolAddress: string): Promise<DlmmPool> {
    assertPublicKey(poolAddress, 'poolAddress')
    return this.pools.get(poolAddress).catch((cause) => {
      throw new MeteoraClientError('SDK_ERROR', 'Failed to load Meteora pool state', null, cause)
    })
  }

  private getFreshPool(poolAddress: string): Promise<DlmmPool> {
    assertPublicKey(poolAddress, 'poolAddress')
    return this.pools.getFresh(poolAddress).catch((cause) => {
      throw new MeteoraClientError('SDK_ERROR', 'Failed to refresh Meteora pool state', null, cause)
    })
  }

  private async poolState(pool: DlmmPool): Promise<MeteoraExecutionPoolState> {
    return this.stateFromActiveBin(pool, await pool.getActiveBin())
  }

  private stateFromActiveBin(
    pool: DlmmPool, activeBin: Awaited<ReturnType<DlmmPool['getActiveBin']>>,
  ): MeteoraExecutionPoolState {
    return {
      poolAddress: pool.pubkey.toBase58(),
      activeBinId: activeBin.binId,
      activePrice: new Decimal(activeBin.pricePerToken).toString(),
      protocolMinBinId: pool.lbPair.parameters?.minBinId,
      protocolMaxBinId: pool.lbPair.parameters?.maxBinId,
      binStep: pool.lbPair.binStep,
      tokenX: {
        address: pool.tokenX.publicKey.toBase58(),
        symbol: 'X',
        decimals: pool.tokenX.mint.decimals,
      },
      tokenY: {
        address: pool.tokenY.publicKey.toBase58(),
        symbol: 'Y',
        decimals: pool.tokenY.mint.decimals,
      },
      refreshedAt: new Date().toISOString(),
    }
  }

  private estimateZap(
    pool: DlmmPool,
    preview: MeteoraZapInPreview,
  ) {
    const expectedMint = preview.inputToken === 'x' ? pool.tokenX.publicKey : pool.tokenY.publicKey
    const previewMint = preview.inputToken === 'x'
      ? preview.poolState.tokenX.address
      : preview.poolState.tokenY.address
    if (expectedMint.toBase58() !== previewMint) {
      throw new MeteoraClientError('TOKEN_NOT_IN_POOL', 'Zap input token no longer matches the selected pool')
    }
    return estimateDlmmDirectSwap({
      amountIn: new BN(preview.inputTokenAtomic),
      inputTokenMint: expectedMint,
      lbPair: pool.pubkey,
      connection: this.connection,
      swapSlippageBps: preview.defaults.swapSlippageBps,
      minDeltaId: preview.range.minBinId - preview.poolState.activeBinId,
      maxDeltaId: preview.range.maxBinId - preview.poolState.activeBinId,
      strategy: strategyToSdkValue(preview.strategy) as StrategyType,
    }).then(({ result }) => result)
  }

  private strategy(input: {
    minBinId: number
    maxBinId: number
    strategy: MeteoraBuildCreatePositionInput['strategy']
  }): { minBinId: number; maxBinId: number; strategyType: StrategyType } {
    assertBinRange(input.minBinId, input.maxBinId)
    this.assertPositionWidth(input.minBinId, input.maxBinId)
    return {
      minBinId: input.minBinId,
      maxBinId: input.maxBinId,
      strategyType: strategyToSdkValue(input.strategy) as StrategyType,
    }
  }

  private assertPositionWidth(minBinId: number, maxBinId: number): void {
    const binCount = maxBinId - minBinId + 1
    const maxBins = MAX_BINS_PER_POSITION.toNumber()
    if (binCount > maxBins) {
      throw new MeteoraClientError(
        'INVALID_ARGUMENT',
        `Position range exceeds Meteora's ${maxBins}-bin limit`,
      )
    }
  }

  private slippagePercent(slippageBps = 100): number {
    return assertBps(slippageBps, 'slippageBps', 0, 5_000) / 100
  }

  private bundle(
    action: MeteoraTransactionBundle['action'],
    poolAddress: string,
    resourceAddress: string | null,
    transactions: Transaction[],
    additionalSigners: Keypair[] = [],
    preview?: MeteoraCreatePositionPreview | MeteoraLimitOrderPreview | MeteoraZapInPreview,
    stepKinds?: MeteoraTransactionPlanStep['kind'][],
  ): MeteoraTransactionBundle {
    const createdAt = new Date().toISOString()
    const kinds = stepKinds ?? transactions.map(() => 'execute' as const)
    const plan: MeteoraTransactionPlan = {
      planId: `plan_${preview?.inputHash ?? createdAt}_${transactions.length}`,
      previewId: preview?.previewId ?? null,
      createdAt,
      expiresAt: preview?.expiresAt ?? null,
      steps: transactions.map((_, transactionIndex) => {
        const kind = kinds[transactionIndex] ?? 'execute'
        return {
          id: `${kind}_${transactionIndex + 1}`,
          kind,
          label: this.stepLabel(kind, action),
          transactionIndex,
          requiresWalletSignature: true,
        }
      }),
    }
    return { action, poolAddress, resourceAddress, transactions, additionalSigners, plan }
  }

  private stepLabel(
    kind: MeteoraTransactionPlanStep['kind'],
    action: MeteoraTransactionBundle['action'],
  ): string {
    if (kind === 'setup') return 'Prepare token accounts'
    if (kind === 'swap') return 'Balance pool tokens'
    if (kind === 'ledger') return 'Record Zap balances'
    if (kind === 'cleanup') return 'Close temporary accounts'
    if (action === 'zap_in') return 'Create position and add liquidity'
    if (action === 'place_limit_order') return 'Place limit order'
    if (action === 'create_position') return 'Create position and add liquidity'
    return action.replaceAll('_', ' ')
  }
}

function decimalSolToLamports(value: Decimal.Value): string {
  return new Decimal(value).mul(1_000_000_000).toDecimalPlaces(0, Decimal.ROUND_CEIL).toFixed(0)
}

function atomicToDecimal(value: string, decimals: number): string {
  if (decimals === 0) return value
  const padded = value.padStart(decimals + 1, '0')
  const whole = padded.slice(0, -decimals) || '0'
  const fraction = padded.slice(-decimals).replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole
}
