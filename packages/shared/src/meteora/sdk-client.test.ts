import assert from 'node:assert/strict'
import test from 'node:test'
import DLMM, { getEstimatedComputeUnitIxWithBuffer, getOrCreateATAInstruction } from '@meteora-ag/dlmm'
import { MeteoraClientError, meteoraPreparationErrorMessage } from './errors.js'
import BN from 'bn.js'
import { Connection, PublicKey, SystemProgram, Transaction } from '@solana/web3.js'
import { assertPreviewUsable } from './execution.js'
import { METEORA_DLMM_PROGRAM_IDS } from './config.js'
import { MeteoraSdkClient } from './sdk-client.js'

test('both the pool batch and the active-bin read preserve Buffer methods after slicing', async t => {
  const { connection } = new MeteoraSdkClient({ rpcUrl: 'http://localhost:8899' })
  const key = new PublicKey('5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6')
  const owner = new PublicKey(METEORA_DLMM_PROGRAM_IDS['mainnet-beta'])
  const data = Buffer.alloc(10)
  data.writeUInt16LE(513, 8)
  // Reproduce the Hermes shim returning a plain typed array after Anchor
  // removes the eight-byte discriminator.
  Object.defineProperty(data, 'subarray', { value: (from: number, to?: number) =>
    new Uint8Array(data.buffer, data.byteOffset, data.length).subarray(from, to) })
  const account = { owner, data, lamports: 1, executable: false, rentEpoch: 0 }
  const other = { ...account, owner: PublicKey.default }
  const context = { slot: 42 }
  t.mock.method(Connection.prototype, 'getAccountInfoAndContext', async () => ({ context, value: account }))
  t.mock.method(Connection.prototype, 'getMultipleAccountsInfoAndContext', async () => ({
    context, value: [account, other, null],
  }))
  const single = await connection.getAccountInfoAndContext(key)
  const batch = await connection.getMultipleAccountsInfoAndContext([key, PublicKey.default, owner])
  for (const result of [single.value, batch.value[0]]) {
    assert.ok(result)
    assert.equal(result.data.subarray(8).readUIntLE(0, 2), 513)
    assert.deepEqual([...result.data], [...data])
  }
  assert.equal(single.context.slot, 42)
  assert.equal(batch.value[1], other)
  assert.equal(batch.value[2], null)
})

test('claim and close uses a full removal and only reconciles a confirmed absent account', async t => {
  const sdk = new MeteoraSdkClient({ rpcUrl: 'http://localhost:8899' })
  const input = {
    poolAddress: '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6',
    walletAddress: PublicKey.default.toBase58(),
    positionAddress: 'So11111111111111111111111111111111111111112',
    fromBinId: -7273, toBinId: -7204, removeBps: 10_000,
  }
  const flags: boolean[] = []
  t.mock.method(DLMM, 'create', async () => ({
    removeLiquidity: async ({ shouldClaimAndClose }: { shouldClaimAndClose: boolean }) => {
      flags.push(shouldClaimAndClose)
      return [new Transaction()]
    },
  }))
  const close = await sdk.buildRemoveLiquidity({ ...input, claimAndClose: true })
  assert.equal(close.action, 'close_position')
  assert.equal(close.resourceAddress, input.positionAddress)
  const remove = await sdk.buildRemoveLiquidity(input)
  assert.equal(remove.action, 'remove_liquidity')
  await assert.rejects(sdk.buildRemoveLiquidity({ ...input, claimAndClose: true, removeBps: 5000 }), { code: 'INVALID_ARGUMENT' })
  assert.deepEqual(flags, [true, false])
  let status = 'open'
  t.mock.method(sdk.connection, 'getAccountInfo', async () => {
    if (status === 'unknown') throw new Error('RPC unavailable')
    return status === 'open' ? {} : null
  })
  assert.equal(await sdk.isExecutionResourceVisible(close), false)
  assert.equal(await sdk.isExecutionResourceVisible(remove), true)
  status = 'unknown'
  assert.equal(await sdk.isExecutionResourceVisible(close), false)
  status = 'closed'
  assert.equal(await sdk.isExecutionResourceVisible(close), true)
  assert.equal(await sdk.isExecutionResourceVisible(remove), false)
})

test('range estimate, fresh auto-fill, parallel pricing and execution have distinct freshness boundaries', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 18) })
  const sdk = new MeteoraSdkClient({ rpcUrl: 'http://localhost:8899' })
  const pubkey = new PublicKey('5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6')
  const poolAddress = pubkey.toBase58()
  const walletAddress = 'So11111111111111111111111111111111111111112'
  const owner = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
  let loads = 0, bins = 0, rents = 0, fees = 0, liveChecks = 0
  let gate: Promise<void> | undefined
  let quoting = false, gettingHash = false
  const pool = {
    pubkey, lbPair: { activeId: 0, binStep: 100 },
    program: { account: { lbPair: { fetch: async () => { liveChecks++; return { activeId: 0 } } } } },
    tokenX: { publicKey: new PublicKey(walletAddress), mint: { decimals: 6 }, owner },
    tokenY: { publicKey: PublicKey.default, mint: { decimals: 6 }, owner },
    getActiveBin: async () => {
      if (++bins === 1) t.mock.timers.tick(3_000) // Even a slow first read warms the range.
      return { binId: 0, pricePerToken: '1', xAmount: new BN(100), yAmount: new BN(100) }
    },
    initializePositionAndAddLiquidityByStrategy: async () => {
      await gate
      return new Transaction().add({
        programId: new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),
        keys: [], data: Buffer.alloc(0),
      })
    },
    quoteCreatePosition: async () => {
      quoting = true
      return { positionReallocCost: 0, binArrayCost: 0, bitmapExtensionCost: 0 }
    },
  }
  t.mock.method(DLMM, 'create', async () => { loads++; return pool })
  t.mock.method(sdk.connection, 'getMinimumBalanceForRentExemption', async () => { rents++; return 1000 })
  t.mock.method(sdk.connection, 'getLatestBlockhash', async () => { gettingHash = true; return { blockhash: poolAddress } })
  t.mock.method(sdk.connection, 'getFeeForMessage', async () => { fees++; return { value: 10000 } })
  const range = { kind: 'manual' as const, minPrice: '0.98', maxPrice: '1.02' }
  await sdk.getExecutionPoolState(poolAddress)
  const initial = await sdk.estimatePositionCostsForRange({ poolAddress, walletAddress, strategy: 'spot', ...range })
  assert.equal(initial.complete, true)
  assert.deepEqual([loads, bins, rents], [1, 1, 1])

  const quote = await sdk.quoteAutoFill({ poolAddress, strategy: 'spot', inputToken: 'x', amount: '1', range })
  const request = { poolAddress, range, strategy: 'spot' as const, depositMode: 'two_token' as const,
    tokenXAmount: quote.tokenXAmount, tokenYAmount: quote.tokenYAmount }
  const draft = await sdk.previewCreatePosition(request, undefined, quote)
  const edited = await sdk.quoteAutoFill({ poolAddress, strategy: 'spot', inputToken: 'x', amount: '2', range })
  assert.notEqual(edited.tokenXAtomic, quote.tokenXAtomic)
  assert.deepEqual([loads, bins], [1, 1], 'default range and edits share only the fresh pool/bin')
  const cancel = new AbortController()
  const superseded = sdk.prepareCreatePositionForReview({ walletAddress, preview: draft, signal: cancel.signal })
  cancel.abort()
  await assert.rejects(superseded, { name: 'AbortError' })
  assert.equal(fees, 1, 'obsolete assembly stops before fee RPC')
  let release!: () => void
  gate = new Promise(resolve => { release = resolve })
  quoting = gettingHash = false
  const reviewing = sdk.prepareCreatePositionForReview({ walletAddress, preview: draft })
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(quoting && gettingHash, 'both requests start before assembly finishes')
  release()
  const { preview, estimate } = await reviewing
  assert.deepEqual([loads, bins, rents, fees], [1, 2, 1, 2])
  await sdk.buildReviewedPosition({ walletAddress, preview, reviewed: estimate })
  assert.deepEqual([loads, liveChecks, rents, fees], [2, 1, 2, 3])

  t.mock.timers.tick(2100)
  await sdk.previewCreatePosition(request, undefined, quote)
  assert.equal(loads, 3)
  sdk.clearPoolCache()
  pool.tokenY.owner = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
  const unsupported = await sdk.estimatePositionCostsForRange({ poolAddress, walletAddress, strategy: 'spot', ...range })
  assert.equal(unsupported.complete, false)
  assert.equal(unsupported.tokenAccountRentLamports, null)
})

test('slow create pricing gets a fresh review window and reuses only the wallet-bound unsigned build', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 18) })
  const sdk = new MeteoraSdkClient({ rpcUrl: 'http://localhost:8899' })
  const pubkey = new PublicKey('5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6')
  const walletAddress = 'So11111111111111111111111111111111111111112'
  const poolAddress = pubkey.toBase58()
  let binId = 1000
  let builds = 0
  let reads = 0
  const pool = {
    pubkey, lbPair: { activeId: binId, binStep: 100 },
    program: { account: { lbPair: { fetch: async () => { reads++; return { activeId: binId } } } } },
    tokenX: { publicKey: new PublicKey(walletAddress), mint: { decimals: 9 } },
    tokenY: { publicKey: PublicKey.default, mint: { decimals: 6 } },
    getActiveBin: async () => {
      reads++
      return { binId, pricePerToken: '100' }
    },
    initializePositionAndAddLiquidityByStrategy: async ({ user, positionPubKey }: { user: PublicKey; positionPubKey: PublicKey }) => {
      builds++
      t.mock.timers.tick(55_000)
      return new Transaction().add(SystemProgram.createAccount({
        fromPubkey: user, newAccountPubkey: positionPubKey, lamports: 1, space: 1, programId: pubkey,
      }))
    },
    quoteCreatePosition: async () => ({ positionReallocCost: 0, binArrayCost: 0, bitmapExtensionCost: 0 }),
  }
  t.mock.method(DLMM, 'create', async () => pool)
  t.mock.method(sdk.connection, 'getMinimumBalanceForRentExemption', async () => 1000)
  t.mock.method(sdk.connection, 'getLatestBlockhash', async () => ({ blockhash: poolAddress }))
  t.mock.method(sdk.connection, 'getFeeForMessage', async () => ({ value: 10000 }))
  let reviewed: import('./types.js').MeteoraCreatePositionCostEstimate
  const prepare = async () => {
    const draft = await sdk.previewCreatePosition({
      poolAddress, strategy: 'spot', depositMode: 'two_token', tokenXAmount: '0.009', tokenYAmount: '0.50',
      range: { kind: 'manual', minPrice: '95', maxPrice: '105' },
    })
    const result = await sdk.prepareCreatePositionForReview({ walletAddress, preview: draft })
    assert.throws(() => assertPreviewUsable(draft), { code: 'PREVIEW_EXPIRED' })
    assert.notEqual(result.preview.previewId, draft.previewId)
    assert.equal(Date.parse(result.preview.expiresAt) - Date.now(), 30_000)
    reviewed = result.estimate
    return result.preview
  }
  const preview = await prepare()
  assert.equal(reads, 2) // One draft read, then one authoritative post-build refresh.
  const bundle = await sdk.buildCreatePositionFromPreview({ walletAddress, preview })
  assert.equal(reads, 3) // A live pair check still gates execution.
  assert.equal(builds, 1)
  assert.equal(bundle.plan?.previewId, preview.previewId)
  assert.equal(bundle.plan?.expiresAt, preview.expiresAt)
  assert.equal(bundle.transactions[0]?.signatures.length, 0)
  assert.equal(bundle.additionalSigners[0]?.publicKey.toBase58(), bundle.resourceAddress)
  const other = await prepare()
  await assert.rejects(sdk.buildCreatePositionFromPreview({ walletAddress: poolAddress, preview: other }), { code: 'PREVIEW_INPUT_CHANGED' })
  const expired = await prepare()
  t.mock.timers.tick(30_000)
  await assert.rejects(sdk.buildCreatePositionFromPreview({ walletAddress, preview: expired }), { code: 'PREVIEW_EXPIRED' })
  const changed = await prepare()
  await assert.rejects(sdk.buildReviewedPosition({
    walletAddress, preview: changed, reviewed: { ...reviewed!, maximumNetworkFeeLamports: '0' },
  }), { code: 'PREVIEW_INPUT_CHANGED' })
  const same = await prepare()
  const matched = await sdk.buildReviewedPosition({ walletAddress, preview: same, reviewed: reviewed! })
  assert.equal(matched.plan?.previewId, same.previewId)
  const moved = await prepare()
  binId += 4
  await assert.rejects(sdk.buildCreatePositionFromPreview({ walletAddress, preview: moved }), { code: 'POOL_STATE_CHANGED' })
})

test('signatureless create requires finalized absence past expiry and empty history', async t => {
  const sdk = new MeteoraSdkClient({ rpcUrl: 'http://localhost:8899' })
  const input = {
    resourceAddress: '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6',
    walletAddress: PublicKey.default.toBase58(), poolAddress: PublicKey.default.toBase58(),
    preparedLastValidBlockHeight: 100,
  }
  let height = 100, readFailed = false, history: unknown[] = []
  const epoch = t.mock.method(sdk.connection, 'getEpochInfo', async () => ({ absoluteSlot: 150, blockHeight: height }))
  const lookup = t.mock.method(sdk.connection, 'getAccountInfoAndContext', async () => {
    if (readFailed) throw new Error('RPC unavailable')
    return { context: { slot: 151 }, value: null }
  })
  const signatures = t.mock.method(sdk.connection, 'getSignaturesForAddress', async () => history)
  assert.equal(await sdk.inspectPreparedCreate(input), 'unknown')
  height++
  readFailed = true
  assert.equal(await sdk.inspectPreparedCreate(input), 'unknown')
  assert.equal(signatures.mock.callCount(), 0)
  readFailed = false
  history = [{}]
  assert.equal(await sdk.inspectPreparedCreate(input), 'unknown')
  history = []
  assert.equal(await sdk.inspectPreparedCreate(input), 'expired_absent')
  assert.equal(epoch.mock.calls[0]?.arguments[0], 'finalized')
  assert.deepEqual(lookup.mock.calls[0]?.arguments[1], { commitment: 'finalized', minContextSlot: 150 })
  assert.deepEqual(signatures.mock.calls[0]?.arguments.slice(1), [{ limit: 1, minContextSlot: 151 }, 'finalized'])
})

test('read-only retries respect provider budget, including token account reads, with no replay on send', async () => {
  const calls: string[] = []
  const sdk = new MeteoraSdkClient({ rpcUrl: 'http://localhost:8899', fetch: async (_, init) => {
    const { method } = JSON.parse(String(init?.body))
    calls.push(method)
    return new Response('busy', {
      status: method === 'getAccountInfo' ? 502 : 429,
      headers: { 'Retry-After': method === 'getBalance' ? '60' : '0' },
    })
  } })
  await assert.rejects(sdk.connection.getAccountInfo(PublicKey.default), /getAccountInfo, 502/)
  await assert.rejects(sdk.connection.getBalance(PublicKey.default), /getBalance, 429/)
  await assert.rejects(sdk.connection.sendRawTransaction(new Uint8Array([1])), /429/)
  assert.deepEqual(calls, ['getAccountInfo', 'getAccountInfo', 'getBalance', 'sendTransaction'])
})

test('a failed compute estimate keeps the SDK fallback without logging the raw simulation', async t => {
  const log = t.mock.method(console, 'error', () => {})
  const sdk = new MeteoraSdkClient({ rpcUrl: 'http://localhost:8899', fetch: async () => {
    throw new Error('Simulation unavailable')
  } })
  const ix = await getEstimatedComputeUnitIxWithBuffer(sdk.connection, [], PublicKey.default)
  assert.equal(ix.data.readUInt32LE(1), 1_400_000)
  assert.equal(log.mock.callCount(), 0)
})

test('an unavailable token account read stops the SDK and offers a safe preview retry', async t => {
  const log = t.mock.method(console, 'error', () => {})
  const methods: string[] = []
  let unavailable = true
  const sdk = new MeteoraSdkClient({ rpcUrl: 'http://localhost:8899', fetch: async (_, init) => {
    const { method, id } = JSON.parse(String(init?.body))
    methods.push(method)
    return unavailable
      ? new Response('gateway unavailable', { status: 502 })
      : Response.json({ jsonrpc: '2.0', id, result: { context: { slot: 42 }, value: null } })
  } })
  const read = () => getOrCreateATAInstruction(
    sdk.connection, new PublicKey('So11111111111111111111111111111111111111112'), PublicKey.default,
  )
  await assert.rejects(read(), (error: Error) => {
    assert.match(error.message, /failed to get info about account .*502/)
    assert.equal(meteoraPreparationErrorMessage(error), 'Solana account data is temporarily unavailable. Retry the preview.')
    assert.equal(meteoraPreparationErrorMessage(new MeteoraClientError('SDK_ERROR', 'SDK failure', null, error)),
      meteoraPreparationErrorMessage(error))
    return true
  })
  assert.deepEqual(methods, ['getAccountInfo', 'getAccountInfo'])
  assert.equal(log.mock.callCount(), 0)
  unavailable = false
  assert.ok((await read()).ix, 'a successful null response can request account creation')
  assert.deepEqual(methods, ['getAccountInfo', 'getAccountInfo', 'getAccountInfo'])
  const invalid = new MeteoraClientError('INVALID_ARGUMENT', 'Choose a valid range.')
  assert.equal(meteoraPreparationErrorMessage(invalid), invalid.message)
})

test('chart and unsigned review share only a recent verified position for the same wallet, pool and address', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 })
  const sdk = new MeteoraSdkClient({ rpcUrl: 'http://localhost:8899' })
  const owner = PublicKey.default
  const wallet = owner.toBase58()
  const token = {
    owner: new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'),
    publicKey: owner, mint: { decimals: 6 },
  }
  const pool = {
    tokenX: token, tokenY: token, rewards: [], lbPair: { activeId: -49, rewardInfos: [] },
    program: { idl: { instructions: [] } },
  }
  let reads = 0
  const source = sdk as unknown as { verifiedPosition: () => Promise<unknown> }
  t.mock.method(source, 'verifiedPosition', async () => ({
    position: { positionData: { owner } }, account: { lamports: ++reads }, pool,
  }))
  const review = () => sdk.readManagePosition('pool', 'position', { wallet })
  const chart = sdk.getPositionForChart('pool', 'position', wallet)
  const first = review()
  assert.equal((await chart).positionData, (await first).data)
  t.mock.timers.tick(7_999)
  assert.equal((await review()).lamports, 1)
  t.mock.timers.tick(1)
  assert.equal((await review()).lamports, 2)
  assert.equal((await sdk.readManagePosition('pool', 'position')).lamports, 3)
  await sdk.getVerifiedPosition('pool', 'position')
  assert.equal(reads, 4)
  sdk.clearPoolCache()
  assert.equal((await review()).lamports, 5)
  await sdk.getPositionForChart('other', 'position', wallet)
  await sdk.getPositionForChart('other', 'different', wallet)
  assert.equal(reads, 7)
  await assert.rejects(sdk.getPositionForChart('other', 'different', 'another wallet'), /does not own/)
  await assert.rejects(sdk.getPositionForChart('other', 'different', 'another wallet'), /does not own/)
  assert.equal(reads, 9)
  // Unsupported token programs remain chartable but cannot be priced.
  token.owner = owner
  await sdk.getPositionForChart('pool', 'position', wallet)
  await assert.rejects(review(), /token program/)
  assert.equal(reads, 10)

  token.owner = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
  const snapshot = (refresh = false) => sdk.readManageSnapshot('pool', 'position', wallet, refresh)
  const start = Date.now()
  t.mock.timers.tick(59_999)
  const cached = await snapshot()
  assert.equal(cached.lamports, 10)
  assert.equal(cached.activeBinId, -49)
  assert.equal(Date.parse(cached.asOf), start)
  assert.equal('buildClaim' in cached, false)
  t.mock.timers.tick(1)
  assert.equal((await snapshot()).lamports, 11)
  assert.equal((await snapshot(true)).lamports, 12)
  assert.equal((await snapshot()).lamports, 12)
  assert.equal((await sdk.readManagePosition('pool', 'position')).lamports, 13)
  const pending = snapshot(true)
  sdk.clearPoolCache()
  await assert.rejects(pending, /Position changed/)
  assert.equal((await snapshot()).lamports, 15)
})
