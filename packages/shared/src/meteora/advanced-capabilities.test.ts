import assert from 'node:assert/strict'
import test from 'node:test'
import DLMM, { createProgram, deriveBinArray, StrategyType } from '@meteora-ag/dlmm'
import { Connection, PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js'
import BN from 'bn.js'
import { rangeForPoolBins } from './execution.js'

// SDK 1.9.13. Status describes the tested unsigned path only. Transaction
// counts use separate setup when the SDK returns separate instruction lists.
const capabilities = {
  wide: {
    status: 'unsupported', requiredSigners: 2, transactions: 1, requiresSwap: false,
    rentEffect: 'New position, missing token accounts and bin arrays',
    remainingExposure: 'None on rejection. Keep the draft and choose a supported width.',
    evidence: 'The SDK encodes 140 bins but the beta rejects them. No proof of on-chain allocation.',
  },
  reinvest: {
    status: 'supported', requiredSigners: 1, transactions: 2, requiresSwap: false,
    rentEffect: 'Missing token accounts only for existing arrays and position',
    remainingExposure: 'Claimed tokens stay in the wallet. Re-read credited balances and review add only.',
    evidence: 'Separate claim and same-range Spot add with unequal amounts. No atomic guarantee.',
  },
  rebalance: {
    status: 'unverified', requiredSigners: 1, transactions: 2, requiresSwap: false,
    rentEffect: 'New array in setup, bitmap and missing token accounts during rebalance',
    remainingExposure: 'Setup rent committed, old liquidity unchanged. Refresh the quote before continuing.',
    evidence: 'Single remove/add instruction, separate array setup. Real simulation amounts and rent remain unverified.',
  },
} as const

const key = (id: number) => new PublicKey(Buffer.alloc(32, id))
const owner = key(1)
const position = key(2)
const pair = key(3)
const tokenProgram = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const token = (id: number) => ({ publicKey: key(id), owner: tokenProgram, transferHookAccountMetas: [] })
const tokenX = token(4)
const tokenY = token(5)
const lbPair = {
  activeId: 0, binStep: 25, tokenXMint: tokenX.publicKey, tokenYMint: tokenY.publicKey,
  reserveX: key(6), reserveY: key(7),
}
const blockhash = key(8).toBase58()
const strategy = { minBinId: -35, maxBinId: 34, strategyType: StrategyType.Spot }
const amounts = { totalXAmount: new BN(1200), totalYAmount: new BN(300) }
const input = { user: owner, positionPubKey: position, strategy, slippage: 0.5, ...amounts }

function fixture(missingArrays: number) {
  // Only account reads and compute estimation are stubbed. No signing or
  // submission method exists. Anchor builds and encodes the instructions.
  const existing = new Set<string>()
  const connection = {
    getLatestBlockhash: async () => ({ blockhash, lastValidBlockHeight: 100 }),
    getAccountInfo: async (key: PublicKey) => existing.has(key.toBase58()) ? { owner: pair } : null,
    getMultipleAccountsInfo: async (keys: PublicKey[]) =>
      keys.map((_, i) => i < missingArrays ? null : { owner: pair }),
    simulateTransaction: async () => ({ value: { err: null, unitsConsumed: 150000 } }),
  } as unknown as Connection
  const program = createProgram(connection)
  for (const index of [-1, 0].slice(missingArrays)) {
    existing.add(deriveBinArray(pair, new BN(index), program.programId)[0].toBase58())
  }
  const pool: DLMM = Object.assign(Object.create(DLMM.prototype), {
    pubkey: pair, program, lbPair, tokenX, tokenY,
  })
  const coder = program.coder.instruction as unknown as {
    decode(data: Buffer): { name: string; data: Record<string, unknown> }
  }
  function inspect(txs: Transaction[], capability: keyof typeof capabilities) {
    const expected = capabilities[capability]
    assert.equal(txs.length, expected.transactions)
    return txs.map(tx => {
      const message = tx.compileMessage()
      assert.equal(message.header.numRequiredSignatures, expected.requiredSigners)
      assert.equal(message.accountKeys[0]!.equals(owner), true)
      assert.equal(tx.signature, null)
      return tx.instructions.filter(ix => ix.programId.equals(program.programId)).map(ix => coder.decode(ix.data))
    })
  }
  return { pool, inspect }
}

function tokenAccountCreates(tx: Transaction) {
  return tx.instructions.filter(ix =>
    ix.programId.toBase58() === 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL').length
}

test('wide preserves a single 140-bin request and fails the shared limit', async () => {
  const { pool, inspect } = fixture(2)
  const state = {
    poolAddress: pair.toBase58(), activeBinId: 0, activePrice: '1000', binStep: 25,
    tokenX: { address: key(4).toBase58(), symbol: 'X', decimals: 9 },
    tokenY: { address: key(5).toBase58(), symbol: 'Y', decimals: 6 }, refreshedAt: new Date(0).toISOString(),
  }
  assert.equal(rangeForPoolBins(state, -35, 34).binCount, 70)
  assert.throws(() => rangeForPoolBins(state, -70, 69), { code: 'RANGE_TOO_WIDE' })
  const tx = await pool.initializePositionAndAddLiquidityByStrategy({
    ...input, strategy: { ...strategy, minBinId: -70, maxBinId: 69 },
  })
  const [ops] = inspect([tx], 'wide')
  assert.deepEqual(ops!.map(op => op.name), ['initializePosition', 'initializeBinArray', 'initializeBinArray', 'addLiquidityByStrategy2'])
  assert.equal(ops![0]!.data.width, 140)
  const params = ops![3]!.data.liquidityParameter as { maxActiveBinSlippage: number }
  assert.equal(params.maxActiveBinSlippage, 2)
  assert.equal(tokenAccountCreates(tx), 2)
  assert.ok(tx.compileMessage().accountKeys[1]!.equals(position))
})

test('reinvest can stop after claim without adding from unrelated balances', async () => {
  const { pool, inspect } = fixture(0)
  const positionData = {
    feeOwner: PublicKey.default, feeX: amounts.totalXAmount, feeY: amounts.totalYAmount,
    positionBinData: [-35, 34].map(binId => ({ binId, binLiquidity: '1' })),
  }
  const claim = await pool.claimSwapFee({
    owner, position: { publicKey: position, positionData },
  } as unknown as Parameters<DLMM['claimSwapFee']>[0])
  const resume = (creditedX: BN, creditedY: BN) => {
    if (creditedX.lt(positionData.feeX) || creditedY.lt(positionData.feeY)) return null
    return pool.addLiquidityByStrategy(input)
  }
  assert.equal(resume(new BN(1199), new BN(300)), null)
  assert.equal(resume(new BN(1200), new BN(299)), null)
  const add = await resume(positionData.feeX, positionData.feeY)
  assert.ok(add)
  assert.equal(tokenAccountCreates(claim[0]!), 2)
  for (const tx of [...claim, add]) {
    assert.ok(tx.compileMessage().accountKeys.some(k => k.equals(position)))
  }
  const ops = inspect([...claim, add], 'reinvest')
  assert.deepEqual(ops.map(group => group.map(op => op.name)), [['claimFee2'], ['addLiquidityByStrategy2']])
  const params = ops[1]![0]!.data.liquidityParameter as {
    amountX: BN; amountY: BN; maxActiveBinSlippage: number; strategyParameters: typeof strategy
  }
  assert.deepEqual([params.amountX.toNumber(), params.amountY.toNumber()], [1200, 300])
  assert.equal(params.maxActiveBinSlippage, 2)
  assert.deepEqual([params.strategyParameters.minBinId, params.strategyParameters.maxBinId], [-35, 34])
})

test('recenter keeps removal and deposit together but may leave setup rent behind', async () => {
  const { pool, inspect } = fixture(1)
  const padding = Array(16).fill(0)
  const response = {
    rebalancePosition: { lbPair, owner, address: position, shouldClaimFee: false, shouldClaimReward: false },
    simulationResult: {
      depositParams: [{ minDeltaId: -35, maxDeltaId: 34, x0: new BN(100), y0: new BN(200),
        deltaX: new BN(0), deltaY: new BN(0), bitFlag: 0, favorXInActiveId: false, padding }],
      withdrawParams: [{ minBinId: 0, maxBinId: 69, bps: 10000, padding }],
      actualAmountXDeposited: new BN(100), actualAmountYDeposited: new BN(0),
      actualAmountXWithdrawn: new BN(0), actualAmountYWithdrawn: new BN(200),
    },
  } as unknown as Parameters<DLMM['rebalancePosition']>[0]
  const plan = await pool.rebalancePosition(response, new BN(2), owner, 1)
  const tx = (ixs: TransactionInstruction[]) => new Transaction({ feePayer: owner, recentBlockhash: blockhash }).add(...ixs)
  const setup = tx(plan.initBinArrayInstructions)
  const move = tx(plan.rebalancePositionInstruction)
  assert.equal(tokenAccountCreates(move), 2)
  const ops = inspect([setup, move], 'rebalance')
  assert.deepEqual(ops.map(group => group.map(op => op.name)), [['initializeBinArray'], ['initializeBinArrayBitmapExtension', 'rebalanceLiquidity']])
  assert.ok(!setup.compileMessage().accountKeys.some(k => k.equals(position)))
  assert.ok(move.compileMessage().accountKeys.some(k => k.equals(position)))
  const params = ops[1]![1]!.data.params as {
    maxDepositXAmount: BN; minWithdrawYAmount: BN; maxActiveBinSlippage: number
    adds: { minDeltaId: number; maxDeltaId: number }[]
    removes: { minBinId: number; maxBinId: number; bps: number }[]
  }
  assert.deepEqual(params.adds.map(a => [a.minDeltaId, a.maxDeltaId]), [[-35, 34]])
  assert.deepEqual(params.removes.map(r => [r.minBinId, r.maxBinId, r.bps]), [[0, 69, 10000]])
  assert.equal(params.maxDepositXAmount.toNumber(), 101)
  assert.equal(params.minWithdrawYAmount.toNumber(), 198)
  assert.equal(params.maxActiveBinSlippage, 2)
})
