import assert from 'node:assert/strict'
import test from 'node:test'
import DLMM from '@meteora-ag/dlmm'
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
  assert.equal(reads, 3)
  const bundle = await sdk.buildCreatePositionFromPreview({ walletAddress, preview })
  assert.equal(reads, 4)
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
