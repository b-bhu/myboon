import test from 'node:test'
import assert from 'node:assert/strict'
import { createPhoenixClient } from '@ellipsis-labs/rise'
import { createSolanaRpc, getAddressDecoder } from '@solana/kit'
import { foundation } from './foundation.js'
import { collectionState } from './conditional-state.js'
import type { PhoenixUpstream } from './upstream.js'

const rpcUrl = 'http://localhost:9999'
const key = getAddressDecoder().decode(Buffer.alloc(32, 7))

test('TP/SL rent estimate needs only conditional PDA and rent, with explicit diagnostics on failure', async t => {
  const client = createPhoenixClient({
    apiUrl: rpcUrl,
    ws: false,
    exchangeMetadata: { stream: false, rpc: { enabled: false } },
  })
  t.after(() => client.dispose())
  const up = { config: { rpcUrl }, getSdkClient: () => client } as unknown as PhoenixUpstream
  const app = foundation(up, async () => { throw Error('no discovery on cost estimate') })
  const calls: string[] = []
  let failure = ''
  const warnings = t.mock.method(console, 'warn', () => {})
  t.mock.method(globalThis, 'fetch', async (_: unknown, init: RequestInit) => {
    const { method, id, params } = JSON.parse(String(init.body))
    calls.push(method)
    if (method === failure) throw Error('secret RPC url')
    if (method === 'getAccountInfo') {
      assert.equal(params[1].minContextSlot, undefined)
      return Response.json({ jsonrpc: '2.0', id, result: { context: { slot: 100 }, value: null } })
    }
    assert.equal(method, 'getMinimumBalanceForRentExemption')
    return Response.json({ jsonrpc: '2.0', id, result: 9870000 })
  })
  const quote = () => app.request('/accounts/' + key + '/exit-setup/1')
  const result = await quote()
  assert.deepEqual(await result.json(), {
    account: { authority: key, traderPdaIndex: 0, traderSubaccountIndex: 1 },
    rentLamports: '9870000',
  })
  assert.deepEqual(calls, ['getAccountInfo', 'getMinimumBalanceForRentExemption'])
  for (const [method, stage] of [['getAccountInfo','collection'], ['getMinimumBalanceForRentExemption','rent']] as const) {
    failure = method
    const response = await quote()
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { code: 'EXIT_SETUP_' + stage.toUpperCase() + '_UNAVAILABLE' })
    const log = JSON.stringify(warnings.mock.calls.at(-1)?.arguments)
    assert.ok(log.includes(stage) && !log.includes(key) && !log.includes('secret'))
  }
})

test('collection read retries only RPC slot lag with the same required minimum slot', async t => {
  const rpc = createSolanaRpc(rpcUrl)
  let attempts = 0
  t.mock.method(globalThis, 'fetch', async (_: unknown, init: RequestInit) => {
    const { id, params } = JSON.parse(String(init.body))
    assert.equal(params[1].minContextSlot, 100)
    attempts++
    if (attempts === 1) return Response.json({jsonrpc:'2.0', id, error: {
      code: -32016, message: 'Minimum context slot has not been reached', data: {contextSlot:99},
    }})
    return Response.json({jsonrpc:'2.0', id, result:{context:{slot: attempts === 2 ? 100 : 99}, value:null}})
  })
  assert.equal(await collectionState(rpc,key,key,100),null)
  assert.equal(attempts,2)
  await assert.rejects(collectionState(rpc,key,key,100),/STALE_SNAPSHOT/)
  assert.equal(attempts,3)
})
