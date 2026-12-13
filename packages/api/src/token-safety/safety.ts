// #1192: one Solana token's safety summary from CoinGecko token info, keyed
// by the mint the caller sends — not tied to Meteora or to any pool (the
// #1185 pool choice and pool read are deleted with the pool-keyed route).
// The token info supplies the facts and the rule table below turns them into
// the ordered flags and the risk level. The cache windows are the CoinGecko
// client's policy: the token info is fresh for 6 hours, stays usable as a
// stale fallback for 24 hours, and a 404 is held for 10 minutes.

import type {
  TokenRiskLevel,
  TokenSafety,
  TokenSafetyFlag,
} from '@myboon/shared/tokens'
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

const TOKEN_INFO_PATH = '/onchain/networks/solana/tokens/'
const TOKEN_INFO_POLICY = { freshMs: 21_600_000, staleMs: 86_400_000, notFoundMs: 600_000 } as const

export type TokenSafetyFailureReason =
  | 'not_found'
  | 'not_configured'
  | 'rate_limited'
  | 'plan_required'
  | 'upstream_error'
  | 'timeout'

export type TokenSafetyResult =
  | { ok: true; fetchedAt: number; stale: boolean; safety: TokenSafety }
  | { ok: false; reason: TokenSafetyFailureReason }

export interface TokenSafetyOptions {
  coingecko: CoingeckoClient
}

export interface TokenSafetyService {
  /** The facts, the flags and the risk level for one mint the caller chose. */
  safety(mint: string): Promise<TokenSafetyResult>
}

export function createTokenSafety(options: TokenSafetyOptions): TokenSafetyService {
  const coingecko = options.coingecko

  async function safety(mint: string): Promise<TokenSafetyResult> {
    const info = await coingecko.get<unknown>(`${TOKEN_INFO_PATH}${mint}/info`, {}, TOKEN_INFO_POLICY)
    // client.get never answers invalid_input (only the endpoint helpers' pre-call guards do).
    if (!info.ok) return { ok: false, reason: info.reason === 'invalid_input' ? 'upstream_error' : info.reason }
    const attributes = tokenInfoAttributes(info.data)
    if (attributes === null) return { ok: false, reason: 'upstream_error' }

    return { ok: true, fetchedAt: info.fetchedAt, stale: info.stale, safety: buildTokenSafety(mint, attributes) }
  }

  return { safety }
}

/**
 * The rule table, in the issue's order: each flag only from a fact that is
 * present, and — when the info carries no holders, no authority keys and no
 * score — the level is `unknown` with no flags.
 */
export function buildTokenSafety(tokenAddress: string, attributes: unknown): TokenSafety {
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
    return { token, risk: 'unknown', flags: [], facts }
  }

  const flags: TokenSafetyFlag[] = []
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

  const risk: TokenRiskLevel = flags.some((flag) => flag.severity === 'danger')
    ? 'high'
    : flags.length > 0
      ? 'medium'
      : 'low'
  return { token, risk, flags, facts }
}

function tokenInfoAttributes(body: unknown): Record<string, unknown> | null {
  if (!isRecord(body)) return null
  const data = body['data']
  if (!isRecord(data)) return null
  const attributes = data['attributes']
  return isRecord(attributes) ? attributes : null
}

function assessedToken(address: string, attrs: Record<string, unknown>): TokenSafety['token'] {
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
