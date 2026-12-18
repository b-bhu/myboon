import assert from 'node:assert/strict'
import test from 'node:test'
import { bs58, IDL, programId } from '@myboon/shared/meteora/dlmm-codec'
import { createLiquidityActivity } from './liquidity-activity.js'
import { createMeteoraRoutes } from './routes.js'

const key = (n: number) => bs58.encode(Buffer.alloc(32, n))
const pool = key(1)
const poolData = Buffer.alloc(904)
poolData.set(IDL.accounts.find(a => a.name === 'LbPair')!.discriminator)
poolData.fill(2, 88, 120)
poolData.fill(3, 120, 152)
const account = { owner: programId, data: [poolData.toString('base64'), 'base64'] }

function event(deposit = true, pair = 1) {
  const data = Buffer.alloc(124)
  data.set(IDL.events.find(e => e.name === (deposit ? 'AddLiquidity' : 'RemoveLiquidity'))!.discriminator)
  data.fill(pair, 8, 40)
  data.fill(4, 40, 72)
  data.fill(5, 72, 104)
  data.writeBigUInt64LE(12345678901234567890n, 104)
  return data
}

function tx(id: string, nested = false, version: 'legacy' | number = nested ? 0 : 'legacy') {
  const call = {
    programIdIndex: 3, accounts: [1, 2], stackHeight: nested ? 2 : 1,
    data: bs58.encode(IDL.instructions.find(ix => ix.name === (nested ? 'remove_liquidity' : 'add_liquidity'))!.discriminator),
  }
  const router = { programIdIndex: 0, accounts: [], data: '' }
  const cpi = { ...call, stackHeight: 3, data: bs58.encode(Buffer.concat([Buffer.from('e445a52e51cb9a1d', 'hex'), event(false)])) }
  return {
    version, slot: 5, blockTime: 1700000000,
    transaction: { signatures: [id], message: {
      transactionConfig: version === 1 ? {} : undefined,
      accountKeys: nested ? [key(6), key(5)] : [key(6), key(5), pool, programId],
      instructions: [nested ? router : call],
    } },
    meta: {
      err: null as unknown,
      loadedAddresses: nested ? { writable: [pool], readonly: [programId] } : undefined,
      innerInstructions: nested ? [{ index: 0, instructions: [call, cpi] }] : [],
      logMessages: nested ? [
        'Program ' + key(6) + ' invoke [1]', 'Program data: ' + event().toString('base64'),
        'Program ' + programId + ' invoke [2]', 'Program ' + programId + ' invoke [3]',
        'Program ' + programId + ' success', 'Program ' + programId + ' success', 'Program ' + key(6) + ' success',
      ] : [
        'Program ' + programId + ' invoke [1]',
        ...[event(), event(true, 9), event()].map(e => 'Program data: ' + e.toString('base64')),
        'Program ' + programId + ' success',
      ],
    },
  }
}

function fixture(ids: string[]) {
  const calls: string[] = []
  const data = {
    account: account as typeof account | null, failing: false,
    transaction: (id: string): ReturnType<typeof tx> | null => tx(id, id === 'nested'),
  }
  const fetchImpl: typeof fetch = async (_, init) => {
    if (data.failing) throw new DOMException('endpoint-secret', 'TimeoutError')
    const batch = JSON.parse(String(init?.body)) as { id: number; method: string; params: [string, Record<string, unknown>] }[]
    return Response.json(batch.map(({ id, method, params }) => {
      calls.push(method)
      if (method === 'getAccountInfo') return { id, result: { value: data.account } }
      if (method === 'getMultipleAccounts') return { id, result: { value: [9, 6].map(decimals => ({ data: { parsed: { info: { decimals } } } })) } }
      if (method === 'getSignaturesForAddress') {
        assert.deepEqual(params[1], { commitment: 'finalized', limit: 20 })
        return { id, result: ids.map(signature => ({ signature, err: null })) }
      }
      assert.equal(method, 'getTransaction')
      assert.equal(params[1].encoding, 'json')
      assert.equal(params[1].commitment, 'finalized')
      const result = data.transaction(params[0])
      const maxVersion = params[1].maxSupportedTransactionVersion
      if (result && typeof result.version === 'number' && (typeof maxVersion !== 'number' || result.version > maxVersion)) {
        return { id, error: { code: -32015, message: 'Unsupported transaction version' } }
      }
      return { id, result }
    }).reverse())
  }
  return { data, calls, options: { fetchImpl, solanaRpcUrl: 'https://endpoint-secret.invalid' } }
}

test('legacy and nested v0 events are scoped, exact, distinct and newest first', async () => {
  const { options } = fixture(['nested', 'legacy', 'legacy'])
  const result = await createLiquidityActivity(options)(pool)
  assert.ok(typeof result !== 'string')
  assert.equal(result.partial, false)
  assert.deepEqual(result.events.map(e => e.id), ['nested:0.0:0', 'legacy:0:2', 'legacy:0:0'])
  assert.deepEqual(result.events[0], {
    id: 'nested:0.0:0', signature: 'nested', kind: 'withdrawal', slot: 5, at: '2023-11-14T22:13:20.000Z',
    actor: key(4), owner: null, classification: null, positionAddress: key(5), mintX: key(2), mintY: key(3),
    amountX: '12345678901.23456789', amountY: '0', valueUsd: null,
  })
})

test('a v1-only scan returns exact amounts instead of a total RPC failure', async () => {
  const { options, data } = fixture(['v1'])
  data.transaction = id => {
    const row = tx(id, false, 1)
    const deposit = event()
    deposit.writeBigUInt64LE(1234567n, 112)
    row.meta.logMessages.splice(1, 3, 'Program data: ' + deposit.toString('base64'))
    return row
  }
  const result = await createLiquidityActivity(options)(pool)
  assert.ok(typeof result !== 'string')
  assert.equal(result.partial, false)
  assert.deepEqual(result.events.map(({ id, amountX, amountY }) => ({ id, amountX, amountY })), [
    { id: 'v1:0:0', amountX: '12345678901.23456789', amountY: '1.234567' },
  ])
})

test('unsupported future versions leave v1 and v0 rows intact in a partial scan', async () => {
  const { options, data } = fixture(['v1', 'future', 'nested'])
  data.transaction = id => tx(id, id === 'nested', id === 'future' ? 2 : id === 'v1' ? 1 : 0)
  const result = await createLiquidityActivity(options)(pool)
  assert.ok(typeof result !== 'string' && result.partial)
  assert.deepEqual(result.events.map(e => e.id), ['v1:0:2', 'v1:0:0', 'nested:0.0:0'])
})

test('failed, missing and truncated transactions keep proven events and mark incomplete coverage', async () => {
  const { options, data } = fixture(['fail', 'truncated', 'missing'])
  data.transaction = id => {
    const row = tx(id)
    if (id === 'fail') row.meta.err = {}
    if (id === 'missing') return null
    row.meta.logMessages.pop()
    row.meta.logMessages.push('Log truncated')
    return row
  }
  const result = await createLiquidityActivity(options)(pool)
  assert.ok(typeof result !== 'string' && result.partial)
  assert.deepEqual(result.events.map(e => e.signature), ['truncated', 'truncated'])
})

test('healthy empty, fresh, stale timeout, hard failure and absent configuration', async () => {
  const { options, data } = fixture([])
  let time = 0
  const read = createLiquidityActivity({ ...options, now: () => time })
  const original = await read(pool)
  assert.ok(typeof original !== 'string')
  assert.equal(original.partial, false)
  assert.deepEqual(original.events, [])
  data.failing = true
  time = 14999
  assert.deepEqual(await read(pool), original)
  time = 16000
  assert.deepEqual(await read(pool), { ...original, stale: true })
  time = 120001
  assert.equal(await read(pool), 'unavailable')
  assert.equal(await createLiquidityActivity({})(pool), 'unavailable')
})

test('route validates before reads, shares bounded scan across limits and keeps RPC private', async () => {
  const { options, calls, data } = fixture(Array.from({ length: 30 }, (_, i) => String(i)))
  const app = createMeteoraRoutes({ ...options, coingecko: { get() { throw new Error('unexpected') } } })
  const path = '/pools/' + pool + '/liquidity-activity'
  for (const bad of [path.replace(pool, 'bad'), path + '?limit=0', path + '?limit=7']) {
    assert.equal((await app.request(bad)).status, 400)
  }
  assert.equal(calls.length, 0)
  const responses = await Promise.all([app.request(path), app.request(path + '?limit=1')])
  const bodies = await Promise.all(responses.map(response => response.json()))
  assert.deepEqual(bodies.map(body => body.events.length), [6, 1])
  assert.equal(calls.filter(method => method === 'getTransaction').length, 20)
  assert.ok(!JSON.stringify(bodies).includes('endpoint-secret'))
  data.account = null
  assert.equal((await app.request(path.replace(pool, key(8)))).status, 404)
  data.account = account
  data.transaction = () => null
  assert.equal((await app.request(path.replace(pool, key(9)))).status, 503)
})
