// #1186: the pool trades mapping against the real fixture (side mapping,
// drops, order, nulls) and derived edits of it, plus the service flow with a
// fake client (path, policy, statuses) and the cache windows through the real
// CoinGecko client with an injected fetch and clock.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createCoingeckoClient } from '../coingecko/client.js'
import type { CoingeckoClient, CoingeckoFailure, CoingeckoResult } from '../coingecko/client.js'
import { createMeteoraTrades, mapPoolTrades } from './trades.js'
import type { MeteoraTradesService } from './trades.js'
import type { MeteoraPoolTrade } from '@myboon/shared/meteora/discovery'

const BODY = JSON.parse(
  readFileSync(new URL('./__fixtures__/trades.json', import.meta.url), 'utf8'),
) as unknown

interface TradeItem {
  id: string
  type: string
  attributes: Record<string, unknown>
}
const ITEMS = (BODY as { data: TradeItem[] }).data
const KEPT = ITEMS.filter((item) => item.attributes.is_anomalous !== true)
const MAPPED = mapPoolTrades(BODY)
const FIRST = ITEMS[0]!
const SECOND = ITEMS[1]!

const POOL_ADDRESS = '8eZJxyZxZWyjdtekDhY9R4XGb7Kk85yAf9bJxtnW6SU1'
const SOL = 'So11111111111111111111111111111111111111112'
const AURA = 'AURA7HMWMRn7qrDYGPaN5LcQgXcpVV16ohCEnAebpURe'

// The three fixture edits the issue requires, appended to the curl body.
const TEST_SELL = 'TESTSELL1186HASHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
const TEST_ANOMALOUS = 'TESTANOMALOUS1186HASHBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'
const TEST_NO_VOLUME = 'TESTNOVOLUME1186HASHCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC'

function itemByHash(hash: string): TradeItem {
  return ITEMS.find((item) => item.attributes.tx_hash === hash)!
}
function tradeByHash(trades: MeteoraPoolTrade[], hash: string): MeteoraPoolTrade {
  return trades.find((trade) => trade.txHash === hash)!
}
/** A two-item body: a cloned copy of the first fixture trade, then the second one untouched. */
function twoItemBody(mutate: (first: TradeItem) => void): unknown {
  const first = { ...FIRST, attributes: { ...FIRST.attributes } }
  mutate(first)
  return { data: [first, SECOND] }
}

// --- Mapping ---

test('flow follows provider legs regardless of side and preserves exact decimals', () => {
  for (const [from, to] of [[SOL, AURA], [AURA, SOL]]) {
    const amount = '0.00000000000000012345678901234567890'
    const [row] = mapPoolTrades(twoItemBody(({ attributes }) => Object.assign(attributes, {
      kind: 'buy', from_token_address: from, from_token_amount: amount,
      to_token_address: to, to_token_amount: '3.40',
    })))
    assert.deepEqual(row?.paid, { mint: from, amount })
    assert.deepEqual(row?.received, { mint: to, amount: '3.40' })
  }
})

test('invalid legs clear the pair without losing a legacy row', () => {
  for (const patch of [{ from_token_address: 'abc' }, { to_token_address: FIRST.attributes.from_token_address },
    ...[null, undefined, '0', '-1', '1e9', 'Infinity', '0x10', '9'.repeat(400)].map(to_token_amount => ({ to_token_amount }))]) {
    const [row] = mapPoolTrades(twoItemBody(({ attributes }) => Object.assign(attributes, patch)))
    assert.equal(row?.txHash, FIRST.attributes.tx_hash)
    assert.equal(row?.paid, null)
    assert.equal(row?.received, null)
  }
})

test('the fixture buy maps to side buy with the base token as what was received', () => {
  const item = ITEMS.find((entry) => entry.attributes.kind === 'buy')!
  assert.equal(item.attributes.from_token_address, SOL, 'a buy sends the quote (SOL)')
  assert.equal(item.attributes.to_token_address, AURA, 'a buy receives the base token')
  const trade = tradeByHash(MAPPED, item.attributes.tx_hash as string)
  assert.equal(trade.side, 'buy')
  assert.equal(trade.baseAmount, Number(item.attributes.to_token_amount))
  assert.equal(trade.quoteAmount, Number(item.attributes.from_token_amount))
  assert.equal(trade.priceUsd, Number(item.attributes.price_to_in_usd))
  assert.equal(trade.valueUsd, Number(item.attributes.volume_in_usd))
  assert.equal(trade.at, item.attributes.block_timestamp)
  assert.equal(trade.trader, item.attributes.tx_from_address)
  assert.equal(trade.txHash, item.attributes.tx_hash)
  assert.equal(typeof trade.baseAmount, 'number', 'amount strings come back as numbers')
})

test('the added fixture sell maps to side sell with the base token as what was sent', () => {
  const item = itemByHash(TEST_SELL)
  assert.equal(item.attributes.from_token_address, AURA, 'a sell sends the base token')
  const trade = tradeByHash(MAPPED, TEST_SELL)
  assert.equal(trade.side, 'sell')
  assert.equal(trade.baseAmount, Number(item.attributes.from_token_amount), '1000.5')
  assert.equal(trade.quoteAmount, Number(item.attributes.to_token_amount))
  assert.equal(trade.priceUsd, Number(item.attributes.price_from_in_usd), 'the base price for a sell')
  assert.equal(trade.valueUsd, Number(item.attributes.volume_in_usd))
  assert.equal(trade.priceUsd, 0.00009864)
})

test('anomalous and incomplete trades are dropped, the upstream order is kept', () => {
  assert.equal(ITEMS.length, 303, 'the curl body plus the three required edits')
  assert.equal(KEPT.length, 302, 'the fixture itself holds only the added anomalous trade back')
  assert.equal(MAPPED.length, KEPT.length)
  assert.deepEqual(MAPPED.map((trade) => trade.txHash), KEPT.map((item) => item.attributes.tx_hash as string))
  assert.equal(tradeByHash(MAPPED, TEST_ANOMALOUS), undefined)
  assert.equal(MAPPED[0]!.at, '2026-12-11T18:47:25Z', 'CoinGecko order (newest first) is kept')
})

test('a trade missing tx_hash, block_timestamp or tx_from_address is dropped', () => {
  for (const key of ['tx_hash', 'block_timestamp', 'tx_from_address']) {
    for (const how of ['remove', 'null', 'empty'] as const) {
      const body = twoItemBody((first) => {
        if (how === 'remove') delete first.attributes[key]
        else first.attributes[key] = how === 'null' ? null : ''
      })
      const kept = mapPoolTrades(body)
      assert.deepEqual(kept.map((trade) => trade.txHash), [SECOND.attributes.tx_hash], `${key} ${how}`)
    }
  }
})

test('a kind other than buy or sell cannot produce the contract side and is dropped', () => {
  const kept = mapPoolTrades(twoItemBody((first) => { first.attributes.kind = 'swap' }))
  assert.deepEqual(kept.map((trade) => trade.txHash), [SECOND.attributes.tx_hash])
})

test('numbers come from the strings; non-finite or missing stay null, never NaN', () => {
  assert.equal(tradeByHash(MAPPED, TEST_NO_VOLUME).valueUsd, null, 'the trade without volume_in_usd')
  const patched = mapPoolTrades({
    data: [
      {
        id: 'x',
        type: 'trade',
        attributes: {
          ...itemByHash(TEST_SELL).attributes,
          tx_hash: 'PATCHED',
          price_from_in_usd: 'Infinity',
          volume_in_usd: 'n/a',
        },
      },
    ],
  })
  const trade = patched[0]!
  assert.equal(trade.side, 'sell')
  assert.equal(trade.baseAmount, 1000.5)
  assert.equal(trade.priceUsd, null, 'Infinity is non-finite')
  assert.equal(trade.valueUsd, null, 'an unparseable string is not a number')
  assert.equal(Number.isNaN(trade.priceUsd as unknown as number), false)
})

// --- The service flow with a fake client ---

interface LoggedCall {
  path: string
  query: Record<string, string | number | boolean | undefined>
  policy: unknown
}

function fakeClient(respond: (call: LoggedCall) => CoingeckoResult<unknown>): {
  client: CoingeckoClient
  calls: LoggedCall[]
} {
  const calls: LoggedCall[] = []
  return {
    calls,
    client: {
      get(path, query, policy) {
        calls.push({ path, query, policy })
        return Promise.resolve(respond(calls[calls.length - 1]!)) as unknown as Promise<CoingeckoResult<never>>
      },
    },
  }
}

function ok(data: unknown, overrides: { fetchedAt?: number; stale?: boolean } = {}): CoingeckoResult<unknown> {
  return { ok: true, data, fetchedAt: overrides.fetchedAt ?? 1_765_400_000_000, stale: overrides.stale ?? false }
}

function failure(reason: CoingeckoFailure): CoingeckoResult<unknown> {
  return { ok: false, reason }
}

type TradesOutcome = Awaited<ReturnType<MeteoraTradesService['trades']>>
const asServiceOk = (outcome: TradesOutcome) => outcome as Extract<TradesOutcome, { ok: true }>

test('the service reads the trades path with the exact policy and maps the body', async () => {
  const { client, calls } = fakeClient(() => ok(BODY))
  const service = createMeteoraTrades({ coingecko: client })
  const outcome = asServiceOk(await service.trades(POOL_ADDRESS))
  assert.deepEqual(calls, [
    {
      path: `/onchain/networks/solana/pools/${POOL_ADDRESS}/trades`,
      query: {},
      policy: { freshMs: 15_000, staleMs: 120_000 },
    },
  ])
  assert.equal(outcome.fetchedAt, 1_765_400_000_000)
  assert.equal(outcome.stale, false)
  assert.equal(outcome.trades.length, KEPT.length)
  assert.equal(outcome.trades[0]!.txHash, KEPT[0]!.attributes.tx_hash as string)
})

test('every client failure reason passes through to the route', async () => {
  const cases: CoingeckoFailure[] = [
    'not_found',
    'not_configured',
    'rate_limited',
    'plan_required',
    'upstream_error',
    'timeout',
  ]
  for (const reason of cases) {
    const { client } = fakeClient(() => failure(reason))
    const outcome = await createMeteoraTrades({ coingecko: client }).trades(POOL_ADDRESS)
    assert.deepEqual(outcome, { ok: false, reason }, reason)
  }
})

test('a stale client answer keeps stale true; an empty list stays a normal ok', async () => {
  const stale = fakeClient(() => ok(BODY, { stale: true, fetchedAt: 5_000 }))
  const staleOutcome = asServiceOk(await createMeteoraTrades({ coingecko: stale.client }).trades(POOL_ADDRESS))
  assert.equal(staleOutcome.stale, true)
  assert.equal(staleOutcome.fetchedAt, 5_000)
  assert.equal(staleOutcome.trades.length, KEPT.length)

  const empty = fakeClient(() => ok({ data: [] }))
  const emptyOutcome = asServiceOk(await createMeteoraTrades({ coingecko: empty.client }).trades(POOL_ADDRESS))
  assert.equal(emptyOutcome.stale, false)
  assert.deepEqual(emptyOutcome.trades, [])
})

// --- The cache windows through the real CoinGecko client ---

test('two requests inside 15 seconds make one upstream call; the stale cover lasts 120 seconds', async () => {
  let now = 0
  let failing = false
  const fetched: string[] = []
  const client = createCoingeckoClient({
    apiKey: 'test-key',
    apiBase: 'https://upstream.test',
    rpm: 100,
    now: () => now,
    fetchImpl: async (input) => {
      fetched.push(String(input))
      return failing
        ? new Response('boom', { status: 500 })
        : new Response(JSON.stringify(BODY), { status: 200 })
    },
  })
  const service = createMeteoraTrades({ coingecko: client })
  const read = async () => service.trades(POOL_ADDRESS)

  const first = asServiceOk(await read())
  assert.equal(fetched.length, 1)
  assert.equal(first.fetchedAt, 0)
  assert.ok(fetched[0]!.endsWith(`/onchain/networks/solana/pools/${POOL_ADDRESS}/trades`))

  now = 10_000
  const second = asServiceOk(await read())
  assert.equal(fetched.length, 1, 'a second request inside 15 seconds makes one upstream call in total')
  assert.equal(second.stale, false, 'the cached answer is fresh')
  assert.equal(second.fetchedAt, 0, 'what is served is the cached read')

  failing = true
  now = 20_000
  const third = await read()
  assert.equal(fetched.length, 2, 'past the fresh window the read goes upstream again')
  assert.equal(third.ok, true)
  assert.equal(asServiceOk(third).stale, true, 'a failure within the 120-second stale window answers from cache')
  assert.deepEqual(asServiceOk(third).trades[0]?.paid, first.trades[0]?.paid)

  now = 121_000
  const fourth = await read()
  assert.equal(fetched.length, 3)
  assert.deepEqual(fourth, { ok: false, reason: 'upstream_error' }, 'past 120 seconds the failure surfaces')
})
