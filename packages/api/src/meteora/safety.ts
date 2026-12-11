// #1185: one pool's token safety summary from CoinGecko token info. The pool
// lookup (`include=base_token,quote_token`) picks the assessed token — the
// base, unless that is SOL/USDC/USDT (then the quote; two majors → the base).
// The token info supplies the facts and the rule table below turns them into
// the ordered flags and the risk level. The cache windows are the CoinGecko
// client's policies: the pool read is fresh for 10 minutes and the token info
// for 6 hours, both stay usable as stale fallbacks for 24 hours, and a 404 is
// held for 10 minutes.

import type {
  MeteoraDiscoveryToken,
  MeteoraPoolSafety,
  MeteoraRiskLevel,
  MeteoraSafetyFlag,
} from '@myboon/shared/meteora/discovery'
import type { CoingeckoClient } from '../coingecko/client.js'

// --- The thresholds: the one place these numbers live. ---

/** Top 10 holders share at or above this is `top10_extreme`. */
const TOP10_EXTREME_PCT = 80
/** Top 10 holders share at or above this (and below EXTREME) is `top10_high`. */
const TOP10_HIGH_PCT = 50
/** Holder count below this is `few_holders`. */
const FEW_HOLDERS_COUNT = 200
/** GeckoTerminal score below this is `low_score`. */
const LOW_SCORE = 30

/** The pool's majors: when one is the base token and the quote is not, the quote is assessed. */
const PASS_THROUGH_MINTS: ReadonlySet<string> = new Set([
  'So11111111111111111111111111111111111111112', // SOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
])

const POOL_PATH = '/onchain/networks/solana/pools/'
const TOKEN_INFO_PATH = '/onchain/networks/solana/tokens/'
const POOL_QUERY = { include: 'base_token,quote_token' } as const
const POOL_POLICY = { freshMs: 600_000, staleMs: 86_400_000 } as const
const TOKEN_INFO_POLICY = { freshMs: 21_600_000, staleMs: 86_400_000, notFoundMs: 600_000 } as const
const RELATIONSHIP_PREFIX = 'solana_'

export type MeteoraPoolSafetyFailureReason =
  | 'not_found'
  | 'not_configured'
  | 'rate_limited'
  | 'plan_required'
  | 'upstream_error'
  | 'timeout'

export type MeteoraPoolSafetyResult =
  | { ok: true; fetchedAt: number; stale: boolean; safety: MeteoraPoolSafety }
  | { ok: false; reason: MeteoraPoolSafetyFailureReason }

export interface MeteoraSafetyOptions {
  coingecko: CoingeckoClient
}

export interface MeteoraSafetyService {
  /** The assessed token, its facts, its flags and the risk level for one pool. */
  safety(address: string): Promise<MeteoraPoolSafetyResult>
}

export function createMeteoraSafety(options: MeteoraSafetyOptions): MeteoraSafetyService {
  const coingecko = options.coingecko

  async function safety(address: string): Promise<MeteoraPoolSafetyResult> {
    const pool = await coingecko.get<unknown>(`${POOL_PATH}${address}`, POOL_QUERY, POOL_POLICY)
    if (!pool.ok) return { ok: false, reason: pool.reason }
    const mint = chooseAssessedMint(pool.data)
    if (mint === null) return { ok: false, reason: 'upstream_error' }

    const info = await coingecko.get<unknown>(`${TOKEN_INFO_PATH}${mint}/info`, {}, TOKEN_INFO_POLICY)
    if (!info.ok) return { ok: false, reason: info.reason }
    const attributes = tokenInfoAttributes(info.data)
    if (attributes === null) return { ok: false, reason: 'upstream_error' }

    return {
      ok: true,
      // Both reads settle this body: the later one timestamps it and any
      // stale input flags it.
      fetchedAt: Math.max(pool.fetchedAt, info.fetchedAt),
      stale: pool.stale || info.stale,
      safety: buildPoolSafety(address, mint, attributes),
    }
  }

  return { safety }
}

/**
 * The assessed token's mint from the pool body: the base token, unless the
 * base is SOL/USDC/USDT and the quote is not — two majors keep the base.
 * Relationship ids come as `solana_<mint>`; the prefix is stripped.
 */
export function chooseAssessedMint(poolBody: unknown): string | null {
  if (!isRecord(poolBody)) return null
  const data = poolBody['data']
  if (!isRecord(data)) return null
  const relationships = data['relationships']
  if (!isRecord(relationships)) return null
  const base = relationshipMint(relationships['base_token'])
  const quote = relationshipMint(relationships['quote_token'])
  if (base === null) return quote
  if (PASS_THROUGH_MINTS.has(base)) {
    return quote !== null && !PASS_THROUGH_MINTS.has(quote) ? quote : base
  }
  return base
}

/**
 * The rule table, in the issue's order: each flag only from a fact that is
 * present, and — when the info carries no holders, no authority keys and no
 * score — the level is `unknown` with no flags.
 */
export function buildPoolSafety(
  poolAddress: string,
  tokenAddress: string,
  attributes: unknown,
): MeteoraPoolSafety {
  const attrs = isRecord(attributes) ? attributes : {}
  const token = assessedToken(tokenAddress, attrs)

  const holders = isRecord(attrs['holders']) ? attrs['holders'] : null
  const distribution = holders === null ? null : pickRecord(holders, 'distribution_percentage')
  const top10HoldersPct = distribution === null ? null : numeric(distribution['top_10'])
  const holderCount = holders === null ? null : numeric(holders['count'])

  const mintKeyPresent = 'mint_authority' in attrs
  const freezeKeyPresent = 'freeze_authority' in attrs
  const mintAuthority = mintKeyPresent ? attrs['mint_authority'] !== null : null
  const freezeAuthority = freezeKeyPresent ? attrs['freeze_authority'] !== null : null

  const isHoneypot = honeypotState(attrs['is_honeypot'])
  const gtScore = numeric(attrs['gt_score'])
  const developerHoldingPct = numeric(attrs['developer_holding_percentage'])
  const hasWebsite = hasListedLink(attrs['websites'])
  const hasTwitter = isNonEmptyString(attrs['twitter_handle'])
  const hasTelegram = isNonEmptyString(attrs['telegram_handle'])

  const facts = {
    holderCount,
    top10HoldersPct,
    mintAuthority,
    freezeAuthority,
    isHoneypot,
    gtScore,
    developerHoldingPct,
    hasWebsite,
    hasTwitter,
    hasTelegram,
  }

  if (holders === null && !mintKeyPresent && !freezeKeyPresent && gtScore === null) {
    return { poolAddress, token, risk: 'unknown', flags: [], facts }
  }

  const flags: MeteoraSafetyFlag[] = []
  if (mintAuthority === true) {
    flags.push({ code: 'mint_authority', severity: 'danger', label: 'Mint authority is not renounced' })
  }
  if (freezeAuthority === true) {
    flags.push({ code: 'freeze_authority', severity: 'danger', label: 'Freeze authority is not renounced' })
  }
  if (isHoneypot === 'yes') {
    flags.push({ code: 'honeypot', severity: 'danger', label: 'Flagged as a honeypot' })
  }
  if (top10HoldersPct !== null && top10HoldersPct >= TOP10_EXTREME_PCT) {
    flags.push({ code: 'top10_extreme', severity: 'danger', label: 'Top 10 wallets hold 80% or more' })
  } else if (top10HoldersPct !== null && top10HoldersPct >= TOP10_HIGH_PCT) {
    flags.push({ code: 'top10_high', severity: 'warn', label: 'Top 10 wallets hold over half' })
  }
  if (holderCount !== null && holderCount < FEW_HOLDERS_COUNT) {
    flags.push({ code: 'few_holders', severity: 'warn', label: 'Fewer than 200 holders' })
  }
  if (gtScore !== null && gtScore < LOW_SCORE) {
    flags.push({ code: 'low_score', severity: 'warn', label: 'Low GeckoTerminal score' })
  }
  if (!hasWebsite && !hasTwitter && !hasTelegram) {
    flags.push({ code: 'no_links', severity: 'warn', label: 'No official links listed' })
  }

  const risk: MeteoraRiskLevel = flags.some((flag) => flag.severity === 'danger')
    ? 'high'
    : flags.length > 0
      ? 'medium'
      : 'low'
  return { poolAddress, token, risk, flags, facts }
}

function relationshipMint(relationship: unknown): string | null {
  if (!isRecord(relationship)) return null
  const data = relationship['data']
  if (!isRecord(data)) return null
  const id = data['id']
  if (typeof id !== 'string') return null
  const mint = id.startsWith(RELATIONSHIP_PREFIX) ? id.slice(RELATIONSHIP_PREFIX.length) : id
  return mint === '' ? null : mint
}

function tokenInfoAttributes(body: unknown): Record<string, unknown> | null {
  if (!isRecord(body)) return null
  const data = body['data']
  if (!isRecord(data)) return null
  const attributes = data['attributes']
  return isRecord(attributes) ? attributes : null
}

function assessedToken(address: string, attrs: Record<string, unknown>): MeteoraDiscoveryToken {
  return {
    address,
    symbol: isNonEmptyString(attrs['symbol']) ? (attrs['symbol'] as string) : null,
    name: isNonEmptyString(attrs['name']) ? (attrs['name'] as string) : null,
    imageUrl: isNonEmptyString(attrs['image_url']) ? (attrs['image_url'] as string) : null,
  }
}

/** `true`/`"true"`/`"yes"` → yes, `false`/`"false"`/`"no"` → no, anything else unknown. */
function honeypotState(value: unknown): 'yes' | 'no' | 'unknown' {
  if (value === true || value === 'true' || value === 'yes') return 'yes'
  if (value === false || value === 'false' || value === 'no') return 'no'
  return 'unknown'
}

/** At least one non-empty string in the websites array counts as a website. */
function hasListedLink(value: unknown): boolean {
  return Array.isArray(value) && value.some((entry) => isNonEmptyString(entry))
}

function pickRecord(value: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const picked = value[key]
  return isRecord(picked) ? picked : null
}

/** CoinGecko sends numbers as strings; missing or non-finite stays `null`. */
function numeric(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}
