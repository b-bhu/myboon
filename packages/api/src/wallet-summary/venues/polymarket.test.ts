/**
 * Polymarket venue tests (#745): one file, mocked data-api and mocked RPC
 * (the venue factory takes `fetch` in its options, so nothing here replaces
 * globalThis.fetch and no upstream call happens). Cases the issue names:
 * rows under $0.01 do not count as ready to collect · many pages stop at
 * the ceiling · cash from the RPC result (6 decimals) · no `evm` is
 * `not_connected` · RPC failure gives a null cash and value · data-api
 * failure is `unavailable` · the `evm` address is used as given (no
 * re-derivation) and the RPC is called with that exact address.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { AppSummary, PolymarketSummary } from '@myboon/shared/wallet-summary'
import { PUSD_TOKEN_ADDRESS } from '../../polymarket/read/cash-balance.js'
import { DATA_API_V2_HOST } from '../../polymarket/read/data-api-v2.js'
import { createPolymarketVenue } from './polymarket.js'
import { APP_FAILED_ERROR, APP_TIMED_OUT_ERROR, createWalletSummaryService, type WalletFetchContext } from '../service.js'
import { createWalletSummaryRoutes } from '../routes.js'

// The deposit wallet as the phone sends it — checksummed, mixed case. The
// address is passed as given everywhere (no re-derivation, no rewrite).
const EVM = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'

const DATA_HOST = new URL(DATA_API_V2_HOST).host
const POLYGON_RPC = 'https://polygon-test.example'
const RPC_HOST = new URL(POLYGON_RPC).host
// balanceOf(address) data prefix on an eth_call to the pUSD token.
const CASH_CALLDATA_PREFIX = `0x70a08231${EVM.slice(2).padStart(64, '0')}`

// File-wide counter: unique token ids keep the merge's assetId dedupe
// honest (identical rows would collapse and make the sums lie).
let tokenSeq = 0

const row = (overrides: Record<string, unknown> = {}) => {
  tokenSeq += 1
  return {
    proxy_wallet: EVM,
    token_id: String(tokenSeq),
    condition_id: `0xc${tokenSeq}`,
    current_size: 10,
    avg_price: 0.4,
    current_value: 4,
    unrealized_pnl: 0.5,
    percent_pnl: 12.5,
    current_price: 0.45,
    title: 'T',
    slug: 's',
    event_slug: 'e',
    outcome: 'Yes',
    outcome_index: 0,
    icon: null,
    end_date: '2026-12-01',
    negative_risk: false,
    ...overrides,
  }
}

interface Call {
  url: URL
  init: RequestInit | undefined
}

type Responder = (call: Call) => Response | Promise<Response>

/** A venue whose every fetch is routed through the test responder. */
function venueFor(respond: Responder) {
  const calls: Call[] = []
  const venue = createPolymarketVenue({
    polygonRpcUrl: POLYGON_RPC,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const call: Call = { url: new URL(String(input)), init }
      calls.push(call)
      return respond(call)
    },
  })
  return { venue, calls }
}

// Envelope shape checked live (Nov 27, 2026): data + pagination cursor.
const v2Page = (rows: unknown[], hasMore: boolean, cursor: string | null = null): Response =>
  Response.json({ data: rows, pagination: { limit: 500, offset: 0, has_more: hasMore, next_cursor: cursor } })

// A real-looking eth_call answer: the balance is the hex of the 6-decimal
// micro-USD integer, zero-padded to 32 bytes.
const cashCall = (microUsd: number): Response =>
  Response.json({ jsonrpc: '2.0', id: 1, result: `0x${BigInt(microUsd).toString(16).padStart(64, '0')}` })

const ok = (slot: AppSummary<PolymarketSummary>) => {
  assert.equal(slot.status, 'ok')
  assert.ok(slot.summary, 'expected an ok summary')
  return slot.summary
}

const context = (evm: string | null): WalletFetchContext => ({
  solana: null,
  evm,
  signal: new AbortController().signal,
})

// Router helpers: the two upstreams the venue is allowed to call.
const isData = (call: Call) => call.url.host === DATA_HOST
const isCash = (call: Call) => call.url.host === RPC_HOST

test('rows under $0.01 do not count as ready to collect', async () => {
  // Exact dyadic floats keep the sum asserts exact: 0.0078125 is the
  // under-threshold row; 0.03125 and 4.5 collect (the $0.01 bar is
  // inclusive, so a row at exactly the bar still counts).
  const redeemable = [
    row({ current_value: 0.0078125, unrealized_pnl: 0 }),
    row({ current_value: 0.03125, unrealized_pnl: 0.0625 }),
    row({ current_value: 4.5, unrealized_pnl: 0.0625 }),
  ]
  const open = [
    row({ current_value: 4, unrealized_pnl: 0.5 }),
    row({ current_value: 2.25, unrealized_pnl: -0.25 }),
  ]
  const { venue } = venueFor((call) => {
    if (isCash(call)) return cashCall(12_500_000)
    if (isData(call)) {
      const status = call.url.searchParams.get('status')
      if (status === 'open') return v2Page(open, false)
      if (status === 'redeemable') return v2Page(redeemable, false)
    }
    throw new Error(`unexpected call ${call.url.host}${call.url.pathname}`)
  })

  const slot = await venue.fetch(context(EVM))
  const summary = ok(slot)
  assert.deepEqual(summary, {
    cashUsd: 12.5,
    openPositionsValueUsd: 6.25, // only the two genuinely open outcomes
    readyToCollectUsd: 4.53125, // the 0.0078125 row is not ready to collect
    totalPnlUsd: 0.375,
    openPositionCount: 2,
  })
  // valueUsd is cash + open positions + ready to collect (shared definition).
  assert.equal(slot.valueUsd, 23.28125)
})

test('the walk stops at the ceiling and refuses a partial subtotal', async () => {
  // 25 open pages exist (2 rows of 1.00 each, always has_more) but the
  // shared walkAllPages 20-page ceiling must stop after 20 consumed pages —
  // page 21 is never requested. Redeemable ends after one empty page.
  let openPagesServed = 0
  const { venue, calls } = venueFor((call) => {
    if (isCash(call)) return cashCall(12_500_000)
    if (isData(call)) {
      if (call.url.searchParams.get('status') === 'redeemable') return v2Page([], false)
      if (openPagesServed >= 25) throw new Error('walked past the fixture pages')
      openPagesServed += 1
      return v2Page(
        [row({ current_value: 1, unrealized_pnl: 0 }), row({ current_value: 1, unrealized_pnl: 0 })],
        true,
        'cursor-' + openPagesServed,
      )
    }
    throw new Error(`unexpected call ${call.url.host}${call.url.pathname}`)
  })

  const slot = await venue.fetch(context(EVM))
  assert.equal(slot.status, 'unavailable')
  assert.equal(slot.summary, null)
  assert.equal(slot.valueUsd, null)
  const openCalls = calls.filter((call) => isData(call) && call.url.searchParams.get('status') === 'open')
  assert.equal(openCalls.length, 20) // 20 pages consumed, page 21 never fetched
  assert.equal(openCalls[0]?.url.searchParams.get('cursor'), null)
  assert.equal(openCalls[1]?.url.searchParams.get('cursor'), 'cursor-1')
  assert.equal(openCalls.at(-1)?.url.searchParams.get('cursor'), 'cursor-19')
  // The cash read still runs once next to the bounded position walks.
  assert.equal(calls.filter(isCash).length, 1)
})

test('cash from the RPC result (6 decimals)', async () => {
  const { venue, calls } = venueFor((call) => {
    if (isCash(call)) return cashCall(12_500_000) // 12500000 micro = 12.5 USD
    if (isData(call)) {
      const status = call.url.searchParams.get('status')
      if (status === 'open') return v2Page([row({ current_value: 4, unrealized_pnl: 0.5 })], false)
      if (status === 'redeemable') return v2Page([row({ current_value: 2.25, unrealized_pnl: 0.25 })], false)
    }
    throw new Error(`unexpected call ${call.url.host}${call.url.pathname}`)
  })

  const slot = await venue.fetch(context(EVM))
  const summary = ok(slot)
  assert.equal(summary.cashUsd, 12.5)
  assert.equal(summary.openPositionsValueUsd, 4)
  assert.equal(summary.readyToCollectUsd, 2.25)
  assert.equal(summary.totalPnlUsd, 0.75)
  assert.equal(summary.openPositionCount, 1)
  assert.equal(slot.valueUsd, 18.75)

  // One eth_call to the pUSD token: balanceOf selector, the exact address,
  // latest block.
  const cashCalls = calls.filter(isCash)
  assert.equal(cashCalls.length, 1)
  assert.equal(cashCalls[0]?.init?.method, 'POST')
  const body = JSON.parse(String(cashCalls[0]?.init?.body)) as {
    method: string
    params: [{ to: string; data: string }, string]
  }
  assert.equal(body.method, 'eth_call')
  assert.equal(body.params[0].to, PUSD_TOKEN_ADDRESS)
  assert.equal(body.params[0].data, CASH_CALLDATA_PREFIX)
  assert.equal(body.params[1], 'latest')
})

test('no evm is not_connected', async () => {
  const { venue, calls } = venueFor(() => {
    throw new Error('upstream must not be called without an evm address')
  })
  const slot = await venue.fetch(context(null))
  assert.equal(slot.status, 'not_connected')
  assert.equal(slot.valueUsd, null)
  assert.equal(slot.summary, null)
  assert.equal(slot.error, undefined)
  assert.equal(calls.length, 0)
})

test('RPC failure gives a null cash and value', async () => {
  const { venue } = venueFor((call) => {
    if (isCash(call)) return new Response('rpc boom', { status: 503 })
    if (isData(call)) {
      const status = call.url.searchParams.get('status')
      if (status === 'open') return v2Page([row({ current_value: 4, unrealized_pnl: 0.5 })], false)
      if (status === 'redeemable') return v2Page([row({ current_value: 2.25, unrealized_pnl: 0.25 })], false)
    }
    throw new Error(`unexpected call ${call.url.host}${call.url.pathname}`)
  })

  const slot = await venue.fetch(context(EVM))
  // Cash unknown, positions fine: ok with null cash and a null value, never
  // an error — positions value is still real and served.
  const summary = ok(slot)
  assert.equal(summary.cashUsd, null)
  assert.equal(slot.valueUsd, null)
  assert.equal(summary.openPositionsValueUsd, 4)
  assert.equal(summary.readyToCollectUsd, 2.25)
  assert.equal(summary.openPositionCount, 1)
})

test('data-api failure is unavailable', async () => {
  const consoleErrors: string[] = []
  const originalConsoleError = console.error
  console.error = (...parts: unknown[]) => { consoleErrors.push(parts.map(String).join(' ')) }
  try {
    const { venue } = venueFor((call) => {
      if (isCash(call)) return cashCall(12_500_000)
      if (isData(call)) return new Response('{"detail":"rate limited"}', { status: 429 })
      throw new Error(`unexpected call ${call.url.host}${call.url.pathname}`)
    })

    const slot = await venue.fetch(context(EVM))
    // This app alone: unavailable with a short reason, the positions and
    // cash numbers dropped together.
    assert.equal(slot.status, 'unavailable')
    assert.equal(slot.valueUsd, null)
    assert.equal(slot.summary, null)
    assert.equal(slot.error, 'data-api HTTP 429')
    // No [api] log here: the venue answers unavailable itself (the service
    // logs when a venue throws instead of answering).
    assert.equal(consoleErrors.length, 0)
  } finally {
    console.error = originalConsoleError
  }
})

test('evm is passed as given: the RPC is called with that exact address', async () => {
  const { venue, calls } = venueFor((call) => {
    if (isCash(call)) return cashCall(12_500_000)
    if (isData(call)) {
      const status = call.url.searchParams.get('status')
      if (status === 'open') return v2Page([row()], false)
      if (status === 'redeemable') return v2Page([], false)
    }
    throw new Error(`unexpected call ${call.url.host}${call.url.pathname}`)
  })

  const slot = await venue.fetch(context(EVM))
  ok(slot)
  // The data-api reads the same address, byte for byte (no derived wallet,
  // no lowercase rewrite — the caller owns the resolution).
  for (const call of calls.filter(isData)) {
    assert.equal(call.url.searchParams.get('user'), EVM)
  }
  // And the cash read's calldata carries the exact address after the
  // balanceOf selector, left-padded to 32 bytes.
  const cashBody = JSON.parse(String(calls.filter(isCash)[0]?.init?.body)) as {
    params: [{ to: string; data: string }, string]
  }
  assert.equal(cashBody.params[0].data, CASH_CALLDATA_PREFIX)
  // Only the two real upstreams: no CREATE2/beacon derivation call.
  assert.deepEqual([...new Set(calls.map((call) => call.url.host))].sort(), [DATA_HOST, RPC_HOST])
})

function held(open: unknown[], ready: unknown[] = [], rpc = cashCall(3_000_000)) {
  const { venue } = venueFor((call) => {
    if (isCash(call)) return rpc
    return v2Page(call.url.searchParams.get('status') === 'open' ? open : ready, false)
  })
  return venue.fetch(context(EVM))
}

test('a matching winner belongs to only one bucket, including across pages and legacy responses', async () => {
  const bet = row({ status: 'OPEN', redeemable: false, current_value: 2, unrealized_pnl: 1 })
  const legacy = row({ current_value: 4, unrealized_pnl: 3 })
  const win = { ...legacy, proxy_wallet: EVM.toLowerCase(), status: 'REDEEMABLE', redeemable: true }
  const expected = {
    cashUsd: 3, openPositionCount: 1, openPositionsValueUsd: 2, readyToCollectUsd: 4, totalPnlUsd: 4,
  }
  for (const slot of [
    await held([bet, win], [win]),
    await held([bet], [win, win]),
    await held([legacy, bet], [legacy]),
    await held([win, bet]),
    await held([bet, { ...legacy, redeemable: true }]),
    await held([bet, { ...legacy, status: 'REDEEMABLE' }]),
  ]) {
    assert.equal(slot.valueUsd, 9)
    assert.deepEqual(ok(slot), expected)
  }

  const { venue, calls } = venueFor((call) => {
    if (isCash(call)) return cashCall(3_000_000)
    const open = call.url.searchParams.get('status') === 'open'
    const cursor = call.url.searchParams.get('cursor')
    // Same opaque cursor in independent walks, including an empty intermediate page.
    if (!cursor) return v2Page(open ? [legacy] : [win], true, 'page+1')
    if (cursor === 'page+1') return v2Page([], true, 'page/2')
    assert.equal(cursor, 'page/2')
    return v2Page(open ? [bet, win] : [win], false)
  })
  assert.deepEqual(ok(await venue.fetch(context(EVM))), expected)
  assert.equal(calls.length, 7)
  for (const call of calls.filter(isData)) {
    assert.equal(call.url.pathname, '/v2/positions')
    assert.equal(call.url.searchParams.get('limit'), '500')
  }
})

test('wire aliases and unknown metadata preserve one winner in either order', async () => {
  const winner = row({
    token_id: '2', condition_id: '0x' + 'Ab'.repeat(32), opposite_token_id: '3',
    status: 'REDEEMABLE', redeemable: true, metadata: { module: 'binary', module_id: 1 },
  })
  for (const patch of [
    { token_id: '02' }, { condition_id: '0x' + 'ab'.repeat(32) }, { opposite_token_id: '03' },
    { outcome_index: 999 }, { opposite_token_id: '' }, { metadata: undefined },
  ]) {
    const other = { ...winner, ...patch }
    for (const slot of [await held([winner], [other]), await held([other], [winner])]) {
      assert.equal(slot.valueUsd, 7)
      assert.equal(ok(slot).readyToCollectUsd, 4)
      assert.equal(ok(slot).totalPnlUsd, 0.5)
    }
  }
  const ids = ['9007199254740992', '9007199254740993', '0A2', 'A2', 'a2']
  const distinct = ids.map((token_id) => row({ token_id }))
  assert.equal(ok(await held([...distinct, { ...distinct[1], token_id: '09007199254740993' }])).openPositionCount, 5)
})

test('explicit identity conflicts cannot be hidden by a duplicate with missing metadata', async () => {
  const common = row({ token_id: '2', condition_id: '0x' + 'ab'.repeat(32), outcome_index: 999 })
  const directional = { module: 'directional', module_id: 4 }
  const instrument = { kind: 'bucket', index: 1, bucket_count: 5 }
  const withInstrument = (patch = {}) => ({ metadata: { ...directional, instrument: { ...instrument, ...patch } } })
  const known = withInstrument()
  const binary = { module: 'binary', module_id: 1 }
  for (const [a, b] of [
    [{ opposite_token_id: '3' }, { opposite_token_id: '4' }],
    [{ condition_id: '0x' + 'ab'.repeat(31) }, {}],
    [{ outcome_index: 0 }, { outcome_index: 1 }],
    [{ metadata: binary }, { metadata: { module: 'v1_ctf', module_id: 0 } }],
    [known, withInstrument({ index: 2 })],
    [known, withInstrument({ kind: 'threshold' })],
    [known, withInstrument({ bucket_count: 6 })],
  ]) {
    const left = { ...common, ...a }
    const right = { ...common, ...b }
    for (const rows of [[common, left, right], [right, common, left]]) {
      assert.equal((await held(rows)).status, 'unavailable')
    }
  }
  for (const patch of [
    { metadata: { module: 'binary', module_id: 0 } }, { metadata: { ...binary, instrument } },
    { opposite_token_id: '002' },
  ]) assert.equal((await held([{ ...common, ...patch }])).status, 'unavailable')
  assert.equal(ok(await held([{ ...common, metadata: directional }, { ...common, ...known }])).openPositionCount, 1)
})

test('keeps opposing tokens, zero marks, and exact threshold while leaving incomplete P&L unknown', async () => {
  const a = row({ current_value: '0', current_size: '2.5', unrealized_pnl: '-2' })
  const b = row({ condition_id: a.condition_id, outcome_index: 1, outcome: 'No', current_value: '0.5' })
  const dust = row({ status: 'REDEEMABLE', current_value: '0.009' })
  const penny = row({ current_value: '0.01', unrealized_pnl: '0.25' })
  const slot = await held([a, b, dust], [penny, dust])
  assert.deepEqual(ok(slot), {
    cashUsd: 3, openPositionCount: 2, openPositionsValueUsd: 0.5, readyToCollectUsd: 0.01, totalPnlUsd: -0.75,
  })
  for (const unrealized_pnl of [undefined, null, '', 'broken']) {
    const partial = await held([a, { ...b, unrealized_pnl }])
    assert.equal(ok(partial).totalPnlUsd, null)
    assert.equal(partial.valueUsd, 3.5)
  }
})

test('rejects contradictory rows in both orders and never discloses the provider response', async () => {
  const original = row({ status: 'OPEN', redeemable: false })
  const bad = { status: 'unavailable', valueUsd: null, summary: null, error: APP_FAILED_ERROR }
  for (const patch of [
    { condition_id: 'different' }, { outcome_index: 1 }, { current_price: '0.46' },
    { current_value: 3 }, { current_size: 12 }, { redeemable: true, status: 'REDEEMABLE' },
  ]) {
    const conflict = { ...original, ...patch }
    assert.deepEqual(await held([original, conflict]), bad)
    assert.deepEqual(await held([conflict, original]), bad)
  }
  assert.deepEqual(await held([original], [original]), bad)
  for (const patch of [
    { proxy_wallet: '0x' + '1'.repeat(40) }, { proxy_wallet: '' }, { proxy_wallet: undefined },
    { condition_id: ' ' }, { token_id: '' }, { status: 'CLOSED' }, { redeemable: true },
    { status: 'REDEEMABLE', redeemable: false }, { current_size: '0' }, { current_size: -1 },
    { current_price: -1 }, { current_price: null }, { current_value: -1 }, { current_value: null },
    { current_value: undefined }, { current_value: '0x14' }, { current_value: '  ' },
    { current_value: '9'.repeat(400) }, { current_value: true },
  ]) assert.deepEqual(await held([{ ...original, ...patch }]), bad)
  assert.deepEqual(await held([row({ current_value: Number.MAX_SAFE_INTEGER }), row()]), bad)
  assert.deepEqual(await held([row({ current_value: Number.MAX_SAFE_INTEGER })]), bad)
  const { venue } = venueFor(() => { throw new Error('sensitive ' + EVM) })
  assert.deepEqual(await venue.fetch(context(EVM)), bad)
})

test('requires one complete RPC word with the right id and exact micro-units', async () => {
  const zero = { jsonrpc: '2.0', id: 1, result: '0x' + '0'.repeat(64) }
  const empty = await held([], [], Response.json(zero))
  assert.equal(empty.valueUsd, 0)
  assert.deepEqual(ok(empty), {
    cashUsd: 0, openPositionCount: 0, openPositionsValueUsd: 0, readyToCollectUsd: 0, totalPnlUsd: 0,
  })
  assert.equal(ok(await held([], [], cashCall(1))).cashUsd, 0.000001)
  for (const response of [
    Response.json({ ...zero, id: 2 }), Response.json({ ...zero, jsonrpc: '1.0' }),
    Response.json({ ...zero, error: { code: 1 } }), Response.json({ ...zero, result: '0x' }),
    Response.json({ ...zero, result: '0x0' }), Response.json({ ...zero, result: zero.result + '1' }),
    Response.json({ ...zero, result: '0x' + 'g'.repeat(64) }), Response.json({ ...zero, result: '0x' + 'f'.repeat(64) }),
    cashCall(9_007_199_254_740_989), // rounds to 9007199254.74099 when sent as a number
    new Response('invalid JSON'),
  ]) {
    const slot = await held([row()], [], response)
    assert.equal(ok(slot).cashUsd, null)
    assert.equal(slot.valueUsd, null)
    assert.equal(ok(slot).openPositionsValueUsd, 4)
  }
})

test('accepts a terminal page at the ceiling but rejects stalled or missing cursors', async () => {
  for (const cursor of [null, '  ', 'stuck']) {
    const { venue, calls } = venueFor((call) => {
      if (isCash(call)) return cashCall(1)
      if (call.url.searchParams.get('status') === 'open') return v2Page([], false)
      return v2Page([row()], true, cursor)
    })
    assert.equal((await venue.fetch(context(EVM))).status, 'unavailable')
    assert.equal(calls.length, cursor === 'stuck' ? 4 : 3)
  }
  const inconsistent = venueFor((call) => isCash(call) ? cashCall(0) : v2Page([], false, 'next'))
  assert.equal((await inconsistent.venue.fetch(context(EVM))).status, 'unavailable')
  let pages = 0
  const { venue } = venueFor((call) => {
    if (isCash(call)) return cashCall(0)
    if (call.url.searchParams.get('status') === 'open') return v2Page([], false)
    pages++
    return pages === 20 ? v2Page([row()], false) : v2Page([], true, String(pages))
  })
  assert.equal(ok(await venue.fetch(context(EVM))).readyToCollectUsd, 4)
  assert.equal(pages, 20)
})

test('summary route isolates deposit pairs during reversed reads and shares identical requests', async () => {
  const second = '0x' + '1'.repeat(40)
  let resolveFirst!: (response: Response) => void
  const slow = new Promise<Response>((resolve) => { resolveFirst = resolve })
  const { venue, calls } = venueFor((call) => {
    if (isCash(call)) return cashCall(1_000_000)
    if (call.url.searchParams.get('status') !== 'open') return v2Page([], false)
    if (call.url.searchParams.get('user') === EVM) return slow
    return v2Page([row({ proxy_wallet: second, current_value: 2 })], false)
  })
  const api = createWalletSummaryRoutes({ service: createWalletSummaryService({ venues: [venue] }) })
  const read = async (address: string) => {
    const response = await api.request('/summary?evm=' + address)
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.equal(result.evm, address)
    return result.apps.polymarket.valueUsd
  }
  const first = read(EVM)
  const repeated = read(EVM)
  assert.equal(await read(second), 3)
  resolveFirst(v2Page([row()], false))
  assert.equal(await first, 5)
  assert.equal(await repeated, 5)
  assert.equal(await read(second), 3)
  assert.equal(calls.length, 6)
})

test('a timed out read aborts, leaves other venues alone and cannot overwrite the retry', async () => {
  let slow = true
  let resolveFirst!: (response: Response) => void
  const delayed = new Promise<Response>((resolve) => { resolveFirst = resolve })
  const { venue, calls } = venueFor((call) => {
    if (isCash(call)) return cashCall(1_000_000)
    if (call.url.searchParams.get('status') !== 'open') return v2Page([], false)
    return slow ? delayed : v2Page([row()], false)
  })
  const spot = { status: 'ok', valueUsd: 12, summary: null } as const
  let now = 0
  const service = createWalletSummaryService({
    venues: [venue, { id: 'spot', fetch: async () => spot }],
    timeoutMs: 30,
    now: () => new Date(now),
  })
  const query = { evm: EVM, solana: null }
  const result = await service.getSummary(query)
  assert.equal(result.apps.polymarket.error, APP_TIMED_OUT_ERROR)
  assert.deepEqual(result.apps.spot, spot)
  assert.ok(calls.every(({ init }) => init?.signal?.aborted))
  slow = false
  now += 3_001
  assert.equal((await service.getSummary(query)).apps.polymarket.valueUsd, 5)
  resolveFirst(v2Page([row({ current_value: 50 })], true, 'late'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal((await service.getSummary(query)).apps.polymarket.valueUsd, 5)
  assert.equal(calls.length, 6)
})
