// #1185: the safety rule table (flag order, thresholds, levels, fact
// mapping) against the real fixture and derived edits of it, the pool token
// choice against edited pool bodies, and the cache windows through the real
// CoinGecko client with an injected fetch and clock.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { buildPoolSafety, chooseAssessedMint, createMeteoraSafety } from './safety.js'
import type { MeteoraSafetyService } from './safety.js'
import { createCoingeckoClient } from '../coingecko/client.js'
import type { CoingeckoClient, CoingeckoFailure, CoingeckoResult } from '../coingecko/client.js'
import type { MeteoraPoolSafety } from '@myboon/shared/meteora/discovery'

const TOKEN_INFO = JSON.parse(
  readFileSync(new URL('./__fixtures__/token-info.json', import.meta.url), 'utf8'),
) as { data: { attributes: Record<string, unknown> } }
const POOL_BODY = JSON.parse(
  readFileSync(new URL('./__fixtures__/pool.json', import.meta.url), 'utf8'),
) as unknown
const ATTRS = TOKEN_INFO.data.attributes

const POOL_ADDRESS = '8eZJxyZxZWyjdtekDhY9R4XGb7Kk85yAf9bJxtnW6SU1'
const AURA = 'AURA7HMWMRn7qrDYGPaN5LcQgXcpVV16ohCEnAebpURe'
const SOL = 'So11111111111111111111111111111111111111112'
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'

/** A derived attributes object: clone the fixture (minus removed keys), then patch. */
function attrs(patch: Record<string, unknown> = {}, removed: string[] = []): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...ATTRS }
  for (const key of removed) delete copy[key]
  return { ...copy, ...patch }
}

/** Holders/score neutral attributes: the flags under test are the only raisable ones. */
function quiet(patch: Record<string, unknown>): Record<string, unknown> {
  return attrs({
    gt_score: 100,
    holders: { count: 1000, distribution_percentage: { top_10: '0' } },
    mint_authority: null,
    freeze_authority: null,
    is_honeypot: 'unknown',
    websites: ['https://aurapure.club'],
    twitter_handle: 'token_aurapure',
    telegram_handle: null,
    ...patch,
  })
}

function codesOf(safety: MeteoraPoolSafety): string[] {
  return safety.flags.map((flag) => flag.code)
}

function flagOf(safety: MeteoraPoolSafety, code: string): MeteoraPoolSafety['flags'][number] | undefined {
  return safety.flags.find((flag) => flag.code === code)
}

// --- Token choice ---

test('the pool token choice matrix picks the long-tail side', () => {
  const pool = (base: string, quote: string) => ({
    data: {
      relationships: {
        base_token: { data: { id: `solana_${base}` } },
        quote_token: { data: { id: `solana_${quote}` } },
      },
    },
  })
  assert.equal(chooseAssessedMint(pool(AURA, SOL)), AURA, 'a long-tail base stays the base')
  assert.equal(chooseAssessedMint(pool(USDC, AURA)), AURA, 'a USDC base assesses the long-tail quote')
  assert.equal(chooseAssessedMint(pool(SOL, USDC)), SOL, 'two majors keep the base')
  assert.equal(chooseAssessedMint(pool(USDT, AURA)), AURA, 'a USDT base assesses the long-tail quote')
  assert.equal(chooseAssessedMint(pool(USDC, USDT)), USDC, 'two majors keep the base')
  assert.equal(chooseAssessedMint(POOL_BODY), AURA, 'the real fixture is AURA (base) / SOL (quote)')
})

test('the solana_ prefix is stripped and unusable pool bodies answer null', () => {
  assert.equal(chooseAssessedMint({ data: { relationships: { base_token: { data: { id: `solana_${AURA}` } } } } }), AURA)
  assert.equal(chooseAssessedMint({ data: { relationships: {} } }), null)
  assert.equal(chooseAssessedMint({ data: {} }), null)
  assert.equal(chooseAssessedMint({}), null)
  assert.equal(chooseAssessedMint(null), null)
})

// --- Flags, thresholds, labels ---

test('a non-null mint authority raises mint_authority with the exact label and risk high', () => {
  const safety = buildPoolSafety(POOL_ADDRESS, AURA, attrs({ mint_authority: { address: 'x' } }))
  const flag = flagOf(safety, 'mint_authority')
  assert.deepEqual(flag, { code: 'mint_authority', severity: 'danger', label: 'Mint authority is not renounced' })
  assert.ok(!safety.flags.some((entry) => entry.code === 'freeze_authority' && entry.label === 'Freeze authority is not renounced'))
  assert.equal(safety.risk, 'high')
  assert.equal(safety.facts.mintAuthority, true)
})

test('mint_authority null maps to false and an absent key to null, neither raises a flag', () => {
  const renounced = buildPoolSafety(POOL_ADDRESS, AURA, attrs({ mint_authority: null, freeze_authority: null }))
  assert.equal(renounced.facts.mintAuthority, false)
  assert.equal(renounced.facts.freezeAuthority, false)
  assert.equal(flagOf(renounced, 'mint_authority'), undefined)
  const absent = buildPoolSafety(POOL_ADDRESS, AURA, attrs({}, ['mint_authority', 'freeze_authority']))
  assert.equal(absent.facts.mintAuthority, null)
  assert.equal(absent.facts.freezeAuthority, null)
  assert.equal(flagOf(absent, 'mint_authority'), undefined)
  assert.equal(flagOf(absent, 'freeze_authority'), undefined)
})

test('freeze_authority not renounced raises its danger flag with the exact label', () => {
  const safety = buildPoolSafety(POOL_ADDRESS, AURA, attrs({ freeze_authority: { address: 'y' }, gt_score: 100 }))
  assert.deepEqual(flagOf(safety, 'freeze_authority'), {
    code: 'freeze_authority',
    severity: 'danger',
    label: 'Freeze authority is not renounced',
  })
  assert.equal(safety.risk, 'high')
})

test('honeypot true, "true" and "yes" raise the flag; false, "false" and "no" do not', () => {
  for (const value of [true, 'true', 'yes']) {
    const safety = buildPoolSafety(POOL_ADDRESS, AURA, attrs({ is_honeypot: value }))
    assert.equal(safety.facts.isHoneypot, 'yes', String(value))
    assert.deepEqual(flagOf(safety, 'honeypot'), { code: 'honeypot', severity: 'danger', label: 'Flagged as a honeypot' })
  }
  for (const value of [false, 'false', 'no']) {
    const safety = buildPoolSafety(POOL_ADDRESS, AURA, attrs({ is_honeypot: value }))
    assert.equal(safety.facts.isHoneypot, 'no', String(value))
    assert.equal(flagOf(safety, 'honeypot'), undefined, String(value))
  }
})

test('is_honeypot "unknown" or missing maps to unknown and raises no flag', () => {
  for (const value of ['unknown', null, 1, {}]) {
    const safety = buildPoolSafety(POOL_ADDRESS, AURA, attrs({ is_honeypot: value }))
    assert.equal(safety.facts.isHoneypot, 'unknown', JSON.stringify(value) ?? 'gone')
    assert.equal(flagOf(safety, 'honeypot'), undefined)
  }
  const missing = buildPoolSafety(POOL_ADDRESS, AURA, attrs({}, ['is_honeypot']))
  assert.equal(missing.facts.isHoneypot, 'unknown')
  assert.equal(flagOf(missing, 'honeypot'), undefined)
})

test('top 10 thresholds: 85 and exactly 80 are extreme, 60 and exactly 50 are high, 49.9 neither', () => {
  const at = (pct: number | string) =>
    buildPoolSafety(POOL_ADDRESS, AURA, quiet({ holders: { count: 1000, distribution_percentage: { top_10: String(pct) } } }))
  const extreme = at(85)
  assert.equal(codesOf(extreme).includes('top10_extreme'), true)
  assert.equal(codesOf(extreme).includes('top10_high'), false)
  assert.equal(codesOf(at(80)).includes('top10_extreme'), true, 'exactly 80 is extreme')
  const high = at(60)
  assert.equal(codesOf(high).includes('top10_high'), true)
  assert.equal(codesOf(high).includes('top10_extreme'), false)
  assert.equal(codesOf(at(50)).includes('top10_high'), true, 'exactly 50 is high')
  const neither = at(49.9)
  assert.deepEqual(codesOf(neither).filter((code) => code.startsWith('top10')), [])
})

test('the top 10 flags carry their exact labels and severities', () => {
  const extreme = buildPoolSafety(POOL_ADDRESS, AURA, quiet({ holders: { count: 1000, distribution_percentage: { top_10: '85' } } }))
  assert.deepEqual(flagOf(extreme, 'top10_extreme'), { code: 'top10_extreme', severity: 'danger', label: 'Top 10 wallets hold 80% or more' })
  const high = buildPoolSafety(POOL_ADDRESS, AURA, quiet({ holders: { count: 1000, distribution_percentage: { top_10: '55' } } }))
  assert.deepEqual(flagOf(high, 'top10_high'), { code: 'top10_high', severity: 'warn', label: 'Top 10 wallets hold over half' })
})

test('199 holders raise few_holders, 200 do not; the label is exact', () => {
  const few = buildPoolSafety(POOL_ADDRESS, AURA, quiet({ holders: { count: 199, distribution_percentage: { top_10: '0' } } }))
  assert.deepEqual(flagOf(few, 'few_holders'), { code: 'few_holders', severity: 'warn', label: 'Fewer than 200 holders' })
  const enough = buildPoolSafety(POOL_ADDRESS, AURA, quiet({ holders: { count: 200, distribution_percentage: { top_10: '0' } } }))
  assert.equal(flagOf(enough, 'few_holders'), undefined)
})

test('gt_score 29.9 raises low_score, 30 does not; the label is exact', () => {
  const low = buildPoolSafety(POOL_ADDRESS, AURA, quiet({ gt_score: 29.9 }))
  assert.deepEqual(flagOf(low, 'low_score'), { code: 'low_score', severity: 'warn', label: 'Low GeckoTerminal score' })
  const fine = buildPoolSafety(POOL_ADDRESS, AURA, quiet({ gt_score: 30 }))
  assert.equal(flagOf(fine, 'low_score'), undefined)
})

test('zero links raise no_links; one link of each kind suppresses it', () => {
  const none = buildPoolSafety(POOL_ADDRESS, AURA, quiet({ websites: [], twitter_handle: null, telegram_handle: null }))
  assert.deepEqual(flagOf(none, 'no_links'), { code: 'no_links', severity: 'warn', label: 'No official links listed' })
  for (const patch of [
    { websites: ['https://aurapure.club'] },
    { twitter_handle: 'token_aurapure' },
    { telegram_handle: 'aurapure' },
  ]) {
    const one = buildPoolSafety(POOL_ADDRESS, AURA, quiet({ websites: [], twitter_handle: null, telegram_handle: null, ...patch }))
    assert.equal(flagOf(one, 'no_links'), undefined)
  }
  const emptyWebsite = buildPoolSafety(POOL_ADDRESS, AURA, quiet({ websites: [''], twitter_handle: 'x', telegram_handle: 'y' }))
  assert.equal(flagOf(emptyWebsite, 'no_links'), undefined, 'a non-empty-string website counts')
})

test('risk levels: danger high, only warn medium, none low', () => {
  assert.equal(buildPoolSafety(POOL_ADDRESS, AURA, attrs({ mint_authority: { address: 'x' } })).risk, 'high')
  assert.equal(buildPoolSafety(POOL_ADDRESS, AURA, ATTRS).risk, 'medium', 'the fixture raises low_score (warn) only')
  assert.equal(
    buildPoolSafety(
      POOL_ADDRESS,
      AURA,
      quiet({}),
    ).risk,
    'low',
  )
})

test('an info without holders, authority keys or gt_score is unknown with no flags', () => {
  const bare = buildPoolSafety(POOL_ADDRESS, AURA, attrs({}, ['holders', 'mint_authority', 'freeze_authority', 'gt_score']))
  assert.equal(bare.risk, 'unknown')
  assert.deepEqual(bare.flags, [])
  assert.equal(bare.facts.holderCount, null)
  assert.equal(bare.facts.top10HoldersPct, null)
  assert.equal(bare.facts.gtScore, null)
  assert.equal(bare.facts.mintAuthority, null)
})

test('facts map the percent strings to numbers and the fixture carries the expected values', () => {
  const safety = buildPoolSafety(POOL_ADDRESS, AURA, ATTRS)
  assert.deepEqual(safety.facts, {
    holderCount: 517,
    top10HoldersPct: 24.5593,
    mintAuthority: false,
    freezeAuthority: false,
    isHoneypot: 'unknown',
    gtScore: 19.480519480519483,
    developerHoldingPct: 0.82,
    hasWebsite: true,
    hasTwitter: true,
    hasTelegram: false,
  })
  assert.deepEqual(safety.token, {
    address: AURA,
    symbol: 'AURA',
    name: 'AURA PURE',
    imageUrl: 'https://assets.geckoterminal.com/ilarv3sdptk4w45i3qf7fe25l9o6',
  })
  assert.equal(safety.poolAddress, POOL_ADDRESS)
  assert.ok(typeof safety.facts.top10HoldersPct === 'number', 'percent strings come back as numbers')
})

test('flags stay in the issue order when several raise together, and unparseable facts raise none', () => {
  const safety = buildPoolSafety(
    POOL_ADDRESS,
    AURA,
    attrs({
      holders: { count: 10, distribution_percentage: { top_10: '90' } },
      gt_score: 5,
      websites: [],
      twitter_handle: null,
      telegram_handle: null,
    }),
  )
  assert.deepEqual(codesOf(safety), ['top10_extreme', 'few_holders', 'low_score', 'no_links'])
  // The mint authority flag would come first if it raised; unparseable values never do.
  const unparseable = buildPoolSafety(
    POOL_ADDRESS,
    AURA,
    quiet({ holders: { count: 'many', distribution_percentage: { top_10: 'high' } }, gt_score: 'n/a' }),
  )
  assert.deepEqual(unparseable.facts.holderCount, null)
  assert.deepEqual(unparseable.facts.top10HoldersPct, null)
  assert.deepEqual(unparseable.facts.gtScore, null)
  assert.deepEqual(codesOf(unparseable), [], 'unparseable facts never raise their flags')
})

// --- The service flow with a fake client ---

function fakeClient(respond: (path: string) => CoingeckoResult<unknown>): CoingeckoClient {
  return {
    get: (path) => Promise.resolve(respond(path)) as unknown as Promise<CoingeckoResult<never>>,
  }
}

function ok(data: unknown, overrides: { fetchedAt?: number; stale?: boolean } = {}): CoingeckoResult<unknown> {
  return { ok: true, data, fetchedAt: overrides.fetchedAt ?? 1_765_400_000_000, stale: overrides.stale ?? false }
}

function failure(reason: CoingeckoFailure): CoingeckoResult<unknown> {
  return { ok: false, reason }
}

const isPoolPath = (path: string) => path.startsWith('/onchain/networks/solana/pools/')
const TOKEN_INFO_PATH = `/onchain/networks/solana/tokens/${AURA}/info`

type SafetyOutcome = Awaited<ReturnType<MeteoraSafetyService['safety']>>

const asOk = (outcome: SafetyOutcome) => outcome as Extract<SafetyOutcome, { ok: true }>

test('the service reads the pool then the token info and passes statuses through', async () => {
  const cases: Array<[string, CoingeckoResult<unknown>, string]> = [
    ['pool not found', failure('not_found'), 'not_found'],
    ['pool rate limited', failure('rate_limited'), 'rate_limited'],
    ['pool plan_required', failure('plan_required'), 'plan_required'],
    ['pool upstream_error', failure('upstream_error'), 'upstream_error'],
    ['pool timeout', failure('timeout'), 'timeout'],
  ]
  for (const [name, poolAnswer, reason] of cases) {
    const service = createMeteoraSafety({ coingecko: fakeClient(() => poolAnswer) })
    const outcome = await service.safety(POOL_ADDRESS)
    assert.deepEqual(outcome, { ok: false, reason }, name)
  }
  // A token-stage failure passes through the same way.
  const tokenMiss = createMeteoraSafety({
    coingecko: fakeClient((path) => (isPoolPath(path) ? ok(POOL_BODY) : failure('not_found'))),
  })
  assert.deepEqual(await tokenMiss.safety(POOL_ADDRESS), { ok: false, reason: 'not_found' })
  const tokenLimited = createMeteoraSafety({
    coingecko: fakeClient((path) => (isPoolPath(path) ? ok(POOL_BODY) : failure('rate_limited'))),
  })
  assert.deepEqual(await tokenLimited.safety(POOL_ADDRESS), { ok: false, reason: 'rate_limited' })
})

test('a pool body or token info without the expected shape answers upstream_error', async () => {
  const noRelationships = createMeteoraSafety({ coingecko: fakeClient(() => ok({ data: {} })) })
  assert.deepEqual(await noRelationships.safety(POOL_ADDRESS), { ok: false, reason: 'upstream_error' })
  const noAttributes = createMeteoraSafety({
    coingecko: fakeClient((path) => (isPoolPath(path) ? ok(POOL_BODY) : ok({ data: {} }))),
  })
  assert.deepEqual(await noAttributes.safety(POOL_ADDRESS), { ok: false, reason: 'upstream_error' })
})

test('the assessed token and facts come from the token info of the chosen mint', async () => {
  const seen: string[] = []
  const service = createMeteoraSafety({
    coingecko: fakeClient((path) => {
      seen.push(path)
      return isPoolPath(path) ? ok(POOL_BODY) : ok(TOKEN_INFO)
    }),
  })
  const outcome = asOk(await service.safety(POOL_ADDRESS))
  assert.deepEqual(seen, [`/onchain/networks/solana/pools/${POOL_ADDRESS}`, TOKEN_INFO_PATH])
  assert.equal(outcome.stale, false)
  assert.equal(outcome.fetchedAt, 1_765_400_000_000)
  assert.equal(outcome.safety.token.address, AURA)
  assert.equal(outcome.safety.poolAddress, POOL_ADDRESS)
  assert.equal(outcome.safety.risk, 'medium', 'the real fixture raises low_score only')
  assert.deepEqual(codesOf(outcome.safety), ['low_score'])
})

test('a stale client answer keeps stale true and the client-side status mapping', async () => {
  const staleService = createMeteoraSafety({
    coingecko: fakeClient((path) => ok(isPoolPath(path) ? POOL_BODY : TOKEN_INFO, { stale: true })),
  })
  const outcome = asOk(await staleService.safety(POOL_ADDRESS))
  assert.equal(outcome.stale, true)
})

// --- The cache windows through the real CoinGecko client ---

test('the policies cache the pool read for 10 minutes and the token info for 6 hours', async () => {
  let now = 0
  const fetched: string[] = []
  const client = createCoingeckoClient({
    apiKey: 'test-key',
    apiBase: 'https://upstream.test',
    rpm: 100,
    now: () => now,
    fetchImpl: async (input) => {
      const url = String(input)
      fetched.push(url)
      return new Response(
        JSON.stringify(url.includes('/pools/') ? POOL_BODY : TOKEN_INFO),
        { status: 200 },
      )
    },
  })
  const service = createMeteoraSafety({ coingecko: client })
  const read = async () => asOk(await service.safety(POOL_ADDRESS))
  const poolCalls = () => fetched.filter((url) => url.includes('/pools/')).length
  const infoCalls = () => fetched.filter((url) => url.includes('/tokens/')).length

  const first = await read()
  assert.equal(first.ok, true)
  assert.deepEqual([poolCalls(), infoCalls()], [1, 1])

  now = 5 * 60_000
  const second = await read()
  assert.equal(second.fetchedAt, 0, 'both reads are the cached first ones')
  assert.deepEqual([poolCalls(), infoCalls()], [1, 1], 'inside 5 minutes no read repeats')

  now = 11 * 60_000
  const third = await read()
  assert.equal(third.ok, true)
  assert.deepEqual([poolCalls(), infoCalls()], [2, 1], 'the pool window is over; the token info is still fresh')

  now = 5 * 3_600_000
  const fourth = await read()
  assert.equal(fourth.ok, true)
  assert.deepEqual([poolCalls(), infoCalls()], [3, 1], 'a second request inside 6 hours makes one token-info call in total')

  now = 6 * 3_600_000 + 60_000
  const fifth = await read()
  assert.equal(fifth.ok, true)
  assert.deepEqual([poolCalls(), infoCalls()], [4, 2], 'past the token window the info is read again')
})
