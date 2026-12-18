import assert from 'node:assert/strict'
import test from 'node:test'
import { PublicKey, SystemProgram, Transaction } from '@solana/web3.js'
import { MeteoraDataApiClient } from './data-api.js'
import { MeteoraSdkClient } from './sdk-client.js'

const pool = '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6'
const wallet = 'So11111111111111111111111111111111111111112'
const rpcUrl = 'http://localhost:8899'
const gatewayFailure = () => Response.json({
  jsonrpc: '2.0', id: null, error: { code: -32002, message: 'RPC upstream returned invalid JSON' },
}, { status: 502 })

test('Meteora RPC recovers a transient 502 for reads and preview simulation', async () => {
  const methods: string[] = []
  const { connection } = new MeteoraSdkClient({ rpcUrl, fetch: async (_, init) => {
    const { method, id } = JSON.parse(String(init?.body))
    methods.push(method)
    if (methods.at(-2) !== method) return gatewayFailure()
    const value = method === 'getLatestBlockhash'
      ? { blockhash: pool, lastValidBlockHeight: 500 }
      : { err: null, logs: [], unitsConsumed: 45000 }
    return Response.json({ jsonrpc: '2.0', id, result: { context: { slot: 42 }, value } })
  } })
  const tx = new Transaction({ feePayer: new PublicKey(wallet) }).add(
    SystemProgram.transfer({ fromPubkey: new PublicKey(wallet), toPubkey: new PublicKey(pool), lamports: 1 }),
  )
  const simulation = await connection.simulateTransaction(tx)
  assert.equal(simulation.value.unitsConsumed, 45000)
  assert.deepEqual(methods, ['getLatestBlockhash', 'getLatestBlockhash', 'simulateTransaction', 'simulateTransaction'])
})

test('repeated 502 stops after one retry, with no replay of a submission', async () => {
  const methods: string[] = []
  const { connection } = new MeteoraSdkClient({ rpcUrl, fetch: async (_, init) => {
    methods.push(JSON.parse(String(init?.body)).method)
    return gatewayFailure()
  } })
  await assert.rejects(connection.getBalance(new PublicKey(wallet)), /temporarily unavailable/)
  await assert.rejects(connection.sendRawTransaction(new Uint8Array([1, 2, 3])), /502/)
  assert.deepEqual(methods, ['getBalance', 'getBalance', 'sendTransaction'])
})

function positions(...addresses: string[]) {
  return Response.json({
    positions: addresses.map(positionAddress => ({ positionAddress })),
    totalCount: addresses.length, pageSize: 20, page: 1, hasNext: false,
  })
}

test('a position refresh bypasses cache and an older request cannot put a closed position back', async () => {
  let calls = 0
  let release!: (value: Response) => void
  const beforeClose = new Promise<Response>(resolve => { release = resolve })
  const client = new MeteoraDataApiClient({ fetch: async () => {
    calls++
    if (calls === 1) return positions('old')
    if (calls === 2) return beforeClose
    return positions('other')
  } })
  const read = (refresh = false) => client.getPositions(pool, wallet, { status: 'open', refresh })
  assert.equal((await read()).data.items[0]?.address, 'old')
  const slow = read(true)
  assert.equal((await read(true)).data.items[0]?.address, 'other')
  release(positions('old'))
  await slow
  assert.deepEqual((await read()).data.items.map(item => item.address), ['other'])
  assert.equal(calls, 3)
})

test('explicit wallet refresh skips cached pools', async () => {
  let calls = 0
  const client = new MeteoraDataApiClient({ fetch: async () =>
    Response.json({ pools: [], totalCount: ++calls }) })
  assert.equal((await client.getOpenPortfolio(wallet)).data.totalPools, 1)
  assert.equal((await client.getOpenPortfolio(wallet, { refresh: true })).data.totalPools, 2)
  assert.equal((await client.getOpenPortfolio(wallet)).data.totalPools, 2)
})
