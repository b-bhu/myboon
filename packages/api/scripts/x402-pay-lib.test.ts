import assert from 'node:assert/strict'
import test from 'node:test'
import { encodePaymentRequiredHeader, encodePaymentResponseHeader } from '@x402/core/http'
import { SOLANA_DEVNET_CAIP2, SOLANA_MAINNET_CAIP2, USDC_DEVNET_ADDRESS, USDC_MAINNET_ADDRESS } from '@x402/svm'
import { getBase58Decoder } from '@solana/kit'
import {
  EXIT_ERROR,
  EXIT_OK,
  EXIT_OVER_CAP,
  explorerTxUrl,
  formatPaidResult,
  formatUsd,
  judgeQuote,
  parseMenu,
  parsePayArgs,
  parseSvmSecretKey,
  parseUsdToBaseUnits,
  pickRows,
  quoteFromPaymentRequired,
  readReceipt,
  runX402Pay,
  type PayDeps,
} from './x402-pay-lib.js'

// Test-only values. The secret is deterministic and fake; nothing here is a real wallet.
const SECRET = new Uint8Array(64).map((_, i) => (i * 37 + 11) % 256)
const KEY_B58 = getBase58Decoder().decode(SECRET)
const KEY_JSON = JSON.stringify(Array.from(SECRET))
const PAY_TO = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'
const SIG = 'fake-tx-signature-for-tests'
const MENU = [
  { name: 'entities', sort: 'updated_at', columns: ['id', 'slug'], filters: ['since', 'limit', 'type', 'q'] },
  { name: 'latest-updates', sort: 'published_at', columns: ['id'], filters: ['since', 'limit', 'entity'] },
]

function quoteHeader(amount: string, overrides: { network?: string; scheme?: string; asset?: string } = {}): string {
  return encodePaymentRequiredHeader({
    x402Version: 2,
    resource: { url: 'http://localhost:3000/x402/v1/entities' },
    accepts: [{
      scheme: overrides.scheme ?? 'exact',
      network: (overrides.network ?? SOLANA_DEVNET_CAIP2) as `${string}:${string}`,
      asset: overrides.asset ?? USDC_DEVNET_ADDRESS,
      amount,
      payTo: PAY_TO,
      maxTimeoutSeconds: 60,
      extra: {},
    }],
  })
}

function receiptHeader(success = true): string {
  return encodePaymentResponseHeader({
    success,
    transaction: SIG,
    network: SOLANA_DEVNET_CAIP2,
    ...(success ? {} : { errorReason: 'insufficient_funds' }),
  })
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function asFetch(handler: (url: string) => Promise<Response>): typeof fetch {
  return ((input: string | URL | Request) => handler(String(input))) as unknown as typeof fetch
}

type BuildInput = Parameters<PayDeps['buildPayingFetch']>[0]

/** Free menu, a 402 probe at `amount`, and a paid 200 with four rows. */
function happyRoute(amount: string, overrides?: Parameters<typeof quoteHeader>[1]) {
  return async (url: string): Promise<Response> => {
    if (url.endsWith('/x402/v1')) return json({ resources: MENU })
    if (url.includes('/x402/v1/entities')) {
      return new Response('', { status: 402, headers: { 'PAYMENT-REQUIRED': quoteHeader(amount, overrides) } })
    }
    return new Response('nope', { status: 404 })
  }
}

function paidOk(): Response {
  return new Response(
    JSON.stringify({ entities: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }], nextCursor: 'cursor-2' }),
    { status: 200, headers: { 'content-type': 'application/json', 'PAYMENT-RESPONSE': receiptHeader(true) } },
  )
}

function harness(
  route: (url: string) => Promise<Response>,
  paid?: (url: string, input: BuildInput) => Promise<Response>,
) {
  const out: string[] = []
  const err: string[] = []
  const calls: string[] = []
  const payingCalls: string[] = []
  const built: BuildInput[] = []
  const deps: PayDeps = {
    env: { SVM_PRIVATE_KEY: KEY_B58 },
    fetch: asFetch(async (url) => {
      calls.push(url)
      return route(url)
    }),
    buildPayingFetch: async (input) => {
      built.push(input)
      return asFetch(async (url) => {
        payingCalls.push(url)
        return paid ? paid(url, input) : paidOk()
      })
    },
    log: (line) => out.push(line),
    error: (line) => err.push(line),
  }
  return { deps, out, err, calls, payingCalls, built }
}

const BASE = ['--base', 'http://localhost:3000', '--resource', 'entities']
const everything = (h: { out: string[]; err: string[] }) => [...h.out, ...h.err].join('\n')

// ---- argument parsing -------------------------------------------------------

test('parsePayArgs: defaults are devnet, 0.05 cap, origin only', () => {
  const r = parsePayArgs(['--base', 'http://localhost:3000/', '--resource', 'entities'])
  assert.ok(r.ok)
  assert.deepEqual(r.value, { base: 'http://localhost:3000', resource: 'entities', query: '', maxUsd: '0.05', cluster: 'devnet' })
})

test('parsePayArgs: a leading -- forwarded by pnpm is ignored', () => {
  const r = parsePayArgs(['--', '--base', 'http://localhost:3000', '--resource', 'entities'])
  assert.ok(r.ok)
  assert.equal(r.value.resource, 'entities')
})

test('parsePayArgs: reads --query (leading ? dropped), --max-usd and --network', () => {
  const r = parsePayArgs([...BASE, '--query', '?since=24h&limit=10', '--max-usd', '0.2', '--network', 'devnet'])
  assert.ok(r.ok)
  assert.equal(r.value.query, 'since=24h&limit=10')
  assert.equal(r.value.maxUsd, '0.2')
})

test('parsePayArgs: --base and --resource are required', () => {
  assert.equal(parsePayArgs(['--resource', 'entities']).ok, false)
  assert.equal(parsePayArgs(['--base', 'http://localhost:3000']).ok, false)
})

test('parsePayArgs: refuses mainnet without --allow-mainnet, allows it with the flag', () => {
  const refused = parsePayArgs([...BASE, '--network', 'mainnet'])
  assert.equal(refused.ok, false)
  assert.match(refused.ok ? '' : refused.error, /--allow-mainnet/)
  const byId = parsePayArgs([...BASE, '--network', SOLANA_MAINNET_CAIP2])
  assert.equal(byId.ok, false)
  const allowed = parsePayArgs([...BASE, '--network', 'mainnet', '--allow-mainnet'])
  assert.ok(allowed.ok)
  assert.equal(allowed.value.cluster, 'mainnet')
})

test('parsePayArgs: accepts the devnet CAIP-2 id, rejects other networks', () => {
  const r = parsePayArgs([...BASE, '--network', SOLANA_DEVNET_CAIP2])
  assert.ok(r.ok)
  assert.equal(r.value.cluster, 'devnet')
  assert.equal(parsePayArgs([...BASE, '--network', 'testnet']).ok, false)
})

test('parsePayArgs: --max-usd must be a positive amount with up to 6 decimals', () => {
  for (const bad of ['0', 'abc', '0.0000001', '-1', '']) {
    assert.equal(parsePayArgs([...BASE, '--max-usd', bad]).ok, false, `should reject ${JSON.stringify(bad)}`)
  }
  const tiny = parsePayArgs([...BASE, '--max-usd', '0.000001'])
  assert.ok(tiny.ok)
})

test('parsePayArgs: a positional argument (a pasted key, say) is refused and never echoed', () => {
  const r = parsePayArgs([...BASE, KEY_B58])
  assert.equal(r.ok, false)
  assert.equal(r.ok ? '' : r.error.includes(KEY_B58), false)
})

// ---- price and cap ----------------------------------------------------------

test('parseUsdToBaseUnits and formatUsd convert both ways', () => {
  assert.equal(parseUsdToBaseUnits('0.05'), 50000n)
  assert.equal(parseUsdToBaseUnits('1'), 1000000n)
  assert.equal(parseUsdToBaseUnits('0.000001'), 1n)
  assert.equal(formatUsd(10000n), '0.01')
  assert.equal(formatUsd(50000n), '0.05')
  assert.equal(formatUsd(1000000n), '1.00')
})

test('judgeQuote cap: below the cap pays, equal pays, above exits 2', () => {
  const args = { cluster: 'devnet' as const, maxUsd: '0.05' }
  const quote = (amount: string) => {
    const q = quoteFromPaymentRequired(quoteHeader(amount))
    assert.ok(q.ok)
    return q.value
  }
  assert.deepEqual(judgeQuote(quote('10000'), args), { ok: true })
  assert.deepEqual(judgeQuote(quote('50000'), args), { ok: true })
  const over = judgeQuote(quote('50001'), args)
  assert.equal(over.ok, false)
  assert.equal(over.ok ? 0 : over.exit, EXIT_OVER_CAP)
  assert.match(over.ok ? '' : over.error, /over --max-usd \$0\.05/)
})

test('judgeQuote refuses another network, another scheme and a non-USDC asset (exit 1)', () => {
  const args = { cluster: 'devnet' as const, maxUsd: '0.05' }
  const cases = [
    quoteHeader('10000', { network: SOLANA_MAINNET_CAIP2 }),
    quoteHeader('10000', { scheme: 'upto' }),
    quoteHeader('10000', { asset: USDC_MAINNET_ADDRESS }),
  ]
  for (const header of cases) {
    const q = quoteFromPaymentRequired(header)
    assert.ok(q.ok)
    const verdict = judgeQuote(q.value, args)
    assert.equal(verdict.ok, false)
    assert.equal(verdict.ok ? 0 : verdict.exit, EXIT_ERROR)
  }
})

test('quoteFromPaymentRequired: a header that does not decode is an error, not a throw', () => {
  const q = quoteFromPaymentRequired('not base64 json !!!')
  assert.equal(q.ok, false)
})

// ---- key ----------------------------------------------------------------------

test('parseSvmSecretKey: base58 and JSON forms give the same 32-byte seed', () => {
  const fromBase58 = parseSvmSecretKey(KEY_B58)
  const fromJson = parseSvmSecretKey(KEY_JSON)
  assert.ok(fromBase58.ok && fromJson.ok)
  assert.deepEqual(fromBase58.value, SECRET.slice(0, 32))
  assert.deepEqual(fromJson.value, SECRET.slice(0, 32))
})

test('parseSvmSecretKey: wrong shapes are refused, and the error never shows the input', () => {
  const bad = [
    getBase58Decoder().decode(SECRET.slice(0, 32)), // 32 bytes, not 64
    '[1,2,3]',
    '[' + Array.from({ length: 64 }, () => 256).join(',') + ']', // out of range
    '[' + Array.from({ length: 63 }, () => 1).join(',') + ']',
    '{"not":"a key"}',
    'contains0OIl-not-base58',
  ]
  for (const input of bad) {
    const r = parseSvmSecretKey(input)
    assert.equal(r.ok, false, `should refuse ${input.slice(0, 12)}…`)
    assert.equal(r.ok ? '' : r.error.includes(input), false)
  }
})

// ---- menu, receipt, output ------------------------------------------------------

test('parseMenu: reads names and filters, refuses a body with no list', () => {
  const r = parseMenu({ resources: MENU })
  assert.ok(r.ok)
  assert.deepEqual(r.value.map((m) => m.name), ['entities', 'latest-updates'])
  assert.deepEqual(r.value[0].filters, ['since', 'limit', 'type', 'q'])
  assert.equal(parseMenu({ nope: true }).ok, false)
  assert.equal(parseMenu(null).ok, false)
})

test('readReceipt: takes the transaction from PAYMENT-RESPONSE; a failed settle or no header is an error', () => {
  const ok = readReceipt(receiptHeader(true))
  assert.ok(ok.ok)
  assert.equal(ok.value.signature, SIG)
  assert.equal(readReceipt(receiptHeader(false)).ok, false)
  assert.equal(readReceipt(null).ok, false)
  assert.equal(readReceipt('garbage').ok, false)
})

test('explorerTxUrl: devnet has the cluster param, mainnet has none', () => {
  assert.equal(explorerTxUrl('abc', 'devnet'), 'https://explorer.solana.com/tx/abc?cluster=devnet')
  assert.equal(explorerTxUrl('abc', 'mainnet'), 'https://explorer.solana.com/tx/abc')
})

test('pickRows: first array-valued key, and nextCursor', () => {
  const picked = pickRows({ results: [1, 2], other: [3], nextCursor: 'x' })
  assert.equal(picked.key, 'results')
  assert.deepEqual(picked.rows, [1, 2])
  assert.equal(picked.nextCursor, 'x')
  assert.equal(pickRows({ nextCursor: null }).key, undefined)
})

test('formatPaidResult: tx, explorer link, at most 3 rows, nextCursor; no key', () => {
  const lines = formatPaidResult({
    status: 200,
    signature: SIG,
    cluster: 'devnet',
    responseKey: 'entities',
    rows: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }],
    nextCursor: 'c2',
  })
  const text = lines.join('\n')
  assert.match(text, new RegExp(`Settlement tx: ${SIG}`))
  assert.match(text, /explorer\.solana\.com\/tx\/.*\?cluster=devnet/)
  assert.equal(lines.filter((l) => l.startsWith('  {')).length, 3)
  assert.match(text, /nextCursor: c2/)
  assert.equal(text.includes(KEY_B58), false)
})

// ---- the run (fake fetch, no network) ---------------------------------------------

test('runX402Pay: a missing SVM_PRIVATE_KEY exits 1 before any request', async () => {
  const h = harness(happyRoute('10000'))
  const code = await runX402Pay([...BASE], { ...h.deps, env: {} })
  assert.equal(code, EXIT_ERROR)
  assert.equal(h.calls.length, 0)
  assert.match(h.err.join('\n'), /set SVM_PRIVATE_KEY/)
})

test('runX402Pay: mainnet without --allow-mainnet exits 1 with no request', async () => {
  const h = harness(happyRoute('10000'))
  const code = await runX402Pay([...BASE, '--network', 'mainnet'], h.deps)
  assert.equal(code, EXIT_ERROR)
  assert.equal(h.calls.length, 0)
  assert.equal(h.built.length, 0)
})

test('runX402Pay: a resource not in the free menu exits 1, lists the menu, and never asks for a price', async () => {
  const h = harness(happyRoute('10000'))
  const code = await runX402Pay(['--base', 'http://localhost:3000', '--resource', 'signals'], h.deps)
  assert.equal(code, EXIT_ERROR)
  assert.equal(h.calls.some((u) => u.includes('/x402/v1/signals')), false)
  assert.equal(h.built.length, 0)
  assert.match(h.out.join('\n'), /entities\s+filters: since, limit, type, q/)
  assert.match(h.out.join('\n'), /latest-updates/)
})

test('runX402Pay: a 400, 404 or 500 on the probe exits 1 with no payment', async () => {
  for (const status of [400, 404, 500]) {
    const h = harness(async (url) => {
      if (url.endsWith('/x402/v1')) return json({ resources: MENU })
      return new Response('bad query', { status })
    })
    const code = await runX402Pay([...BASE], h.deps)
    assert.equal(code, EXIT_ERROR, `status ${status}`)
    assert.equal(h.built.length, 0, `status ${status} must not build a payer`)
    assert.match(h.err.join('\n'), new RegExp(`HTTP ${status}`))
  }
})

test('runX402Pay: a price over --max-usd prints the price, exits 2, and makes no payment', async () => {
  const h = harness(happyRoute('50001'))
  const code = await runX402Pay([...BASE], h.deps)
  assert.equal(code, EXIT_OVER_CAP)
  assert.equal(h.built.length, 0)
  assert.equal(h.payingCalls.length, 0)
  assert.match(h.out.join('\n'), /Price: \$0\.050001 \(50001 base units\)/)
})

test('runX402Pay: a price equal to the cap pays, exits 0, and prints the tx and first 3 rows', async () => {
  const h = harness(happyRoute('50000'))
  const code = await runX402Pay([...BASE, '--query', 'since=24h&limit=10'], h.deps)
  assert.equal(code, EXIT_OK, h.err.join('\n'))
  assert.equal(h.built.length, 1)
  assert.equal(h.built[0].maxBaseUnits, 50000n)
  assert.equal(h.built[0].network, SOLANA_DEVNET_CAIP2)
  assert.equal(h.calls.some((u) => u.endsWith('/x402/v1/entities?since=24h&limit=10')), true)
  const text = h.out.join('\n')
  assert.match(text, new RegExp(`Settlement tx: ${SIG}`))
  assert.match(text, /\?cluster=devnet/)
  assert.equal(text.split('\n').filter((l) => l.startsWith('  {')).length, 3)
  assert.match(text, /nextCursor: cursor-2/)
  assert.equal(text.includes(KEY_B58), false)
  assert.equal(text.includes(KEY_JSON), false)
})

test('runX402Pay: the signer refuses a price that rose after the probe (exit 2)', async () => {
  const h = harness(
    happyRoute('10000'),
    async (_url, input) => {
      input.onOverCap('60000')
      throw new Error('payment creation aborted')
    },
  )
  const code = await runX402Pay([...BASE], h.deps)
  assert.equal(code, EXIT_OVER_CAP)
  assert.match(h.err.join('\n'), /changed to \$0\.06/)
})

test('runX402Pay: a 200 with no PAYMENT-RESPONSE receipt exits 1', async () => {
  const h = harness(happyRoute('10000'), async () => json({ entities: [] }, 200))
  const code = await runX402Pay([...BASE], h.deps)
  assert.equal(code, EXIT_ERROR)
  assert.match(h.err.join('\n'), /no PAYMENT-RESPONSE receipt/)
})

test('runX402Pay: a price in another asset is refused before paying (exit 1)', async () => {
  const h = harness(happyRoute('10000', { asset: USDC_MAINNET_ADDRESS }))
  const code = await runX402Pay([...BASE], h.deps)
  assert.equal(code, EXIT_ERROR)
  assert.equal(h.built.length, 0)
})

test('runX402Pay: a network the server does not offer for --network is refused before paying', async () => {
  const h = harness(happyRoute('10000', { network: SOLANA_MAINNET_CAIP2 }))
  const code = await runX402Pay([...BASE], h.deps)
  assert.equal(code, EXIT_ERROR)
  assert.equal(h.built.length, 0)
})
