import type { MeteoraLiquidityActivity } from '@myboon/shared/meteora/discovery'

type Result = MeteoraLiquidityActivity | 'not_found' | 'unavailable'
interface Options {
  solanaRpcUrl?: string
  fetchImpl?: typeof fetch
  now?: () => number
}

export function createLiquidityActivity({ solanaRpcUrl, fetchImpl = fetch, now = Date.now }: Options) {
  const cache = new Map<string, { at: number; data: MeteoraLiquidityActivity }>()
  const pending = new Map<string, Promise<Result>>()

  async function scan(poolAddress: string): Promise<Result> {
    if (!solanaRpcUrl) return 'unavailable'
    const url = solanaRpcUrl
    const { decodePool, decodeTransactions } = await import('./liquidity-decoder.js')
    const signal = AbortSignal.timeout(5_000)
    async function batch(calls: [string, unknown[]][]) {
      const body = calls.map(([method, params], id) => ({ jsonrpc: '2.0', id, method, params }))
      const response = await fetchImpl(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body), signal, redirect: 'error',
      })
      if (!response.ok) throw new Error('RPC unavailable')
      const rows = await response.json()
      if (!Array.isArray(rows)) throw new Error('Invalid RPC batch')
      return body.map(({ id }) => rows.find(row => row?.id === id)?.result)
    }
    const commitment = 'finalized'
    const [account] = await batch([['getAccountInfo', [poolAddress, { commitment, encoding: 'base64' }]]])
    if (account?.value === undefined) throw new Error('Missing account')
    const pool = decodePool(account.value)
    if (!pool) return 'not_found'

    const [signatures, mints] = await batch([
      ['getSignaturesForAddress', [poolAddress, { commitment, limit: 20 }]],
      ['getMultipleAccounts', [[pool.mintX, pool.mintY], { commitment, encoding: 'jsonParsed' }]],
    ])
    if (!Array.isArray(signatures)) throw new Error('Missing signatures')
    const unique = new Set<string>()
    for (const row of signatures.slice(0, 20)) {
      if (typeof row?.signature !== 'string' || !row.signature || row.err === undefined) throw new Error('Invalid signature')
      if (row.err === null) unique.add(row.signature)
    }
    const base = { poolAddress, stale: false, asOf: new Date(now()).toISOString() }
    if (!unique.size) return { ...base, events: [], partial: false }
    const decimals = (index: number): number => {
      const value = mints?.value?.[index]?.data?.parsed?.info?.decimals
      if (!Number.isInteger(value) || value < 0 || value > 255) throw new Error('Missing mint decimals')
      return value
    }
    const details = { ...pool, poolAddress, decimalsX: decimals(0), decimalsY: decimals(1) }
    const ids = [...unique]
    const transactions = await batch(ids.map(id => ['getTransaction', [id, {
      commitment, encoding: 'json', maxSupportedTransactionVersion: 1,
    }]]))
    return { ...base, ...decodeTransactions(details, ids, transactions) }
  }

  return (address: string): Promise<Result> => {
    const hit = cache.get(address)
    if (hit && now() - hit.at < 15_000) return Promise.resolve(hit.data)
    const inflight = pending.get(address)
    if (inflight) return inflight
    const request = scan(address).then(data => {
      if (typeof data !== 'string') {
        cache.delete(address)
        if (cache.size >= 256) cache.delete(cache.keys().next().value!)
        cache.set(address, { at: now(), data })
      }
      return data
    }).catch((): Result => hit && now() - hit.at < 120_000
      ? { ...hit.data, stale: true } : 'unavailable'
    ).finally(() => pending.delete(address))
    pending.set(address, request)
    return request
  }
}
