import type { MarketAction } from '@myboon/shared/market-data'
import { MeteoraDataApiClient } from '@myboon/shared/meteora/data-api'
import { assertSolanaAddress } from '@myboon/shared/meteora/data-validation'
import { gammaFetch, parseStringArray } from '../polymarket/read/market-read.js'

type Subject = { subjectType: 'story' | 'update'; subjectId: string }
type Prediction = Subject & { kind: 'prediction'; conditionId: string; slug: string }
type Pool = Subject & { kind: 'pool'; assetKey: string; mint: string; pairMint: string; poolAddress: string }
type Link = Prediction | Pool
const slug = /^[a-z0-9][a-z0-9-]{0,255}$/

function validAddress(value: unknown) {
  if (typeof value !== 'string') return false
  try { assertSolanaAddress(value, 'address'); return true } catch { return false }
}

// Only first-party, reviewed subject bindings are allowed. No query string,
// generated prose, market search result or asset name can supply the link.
// Never log the input or forward it to another API.
export function reviewedLinks(raw?: string): Link[] {
  if (!raw) return []
  try {
    const values: Link[] = JSON.parse(raw)
    if (!Array.isArray(values)) return []
    const links: Link[] = []
    for (const entry of values) {
      if (!entry || !['story','update'].includes(entry.subjectType) ||
          typeof entry.subjectId !== 'string' || !slug.test(entry.subjectId)) continue
      const { subjectId, subjectType, kind } = entry
      if (kind === 'prediction' && typeof entry.slug === 'string' && slug.test(entry.slug) &&
          typeof entry.conditionId === 'string' && /^0x[a-fA-F0-9]{64}$/.test(entry.conditionId)) {
        links.push({ subjectId, subjectType, kind, slug: entry.slug, conditionId: entry.conditionId })
      } else if (kind === 'pool' && typeof entry.assetKey === 'string' && slug.test(entry.assetKey) &&
          validAddress(entry.poolAddress) && validAddress(entry.mint) && validAddress(entry.pairMint) &&
          new Set([entry.mint,entry.pairMint,entry.poolAddress]).size === 3) {
        links.push({ subjectId, subjectType, kind, assetKey: entry.assetKey,
          mint: entry.mint, pairMint: entry.pairMint, poolAddress: entry.poolAddress })
      }
    }
    return links
  } catch { return [] }
}

export type ReviewedReaders = {
  prediction: (slug: string) => Promise<unknown>
  pool: (address: string) => Promise<{
    data: { address: string; approvedByMeteora: boolean; pair: string; tokenX: {address: string}; tokenY: {address: string} }
    freshness: { state: string }
  }>
}

const live: ReviewedReaders = {
  async prediction(key) {
    const response = await gammaFetch('markets?slug=' + encodeURIComponent(key))
    if (response.status === 404) return []
    if (!response.ok) throw new Error('Catalog unavailable')
    return response.json()
  },
  pool: address => new MeteoraDataApiClient({ requestTimeoutMs: 5000, maxRetries: 0 }).getPool(address),
}

async function currentQuestion(link: Prediction, read: ReviewedReaders['prediction']): Promise<MarketAction | null> {
  const rows = await read(link.slug)
  if (!Array.isArray(rows) || rows.length !== 1) return null
  const row = rows[0]
  const tokens = parseStringArray(row?.clobTokenIds)
  if (!row || row.slug !== link.slug || row.conditionId !== link.conditionId ||
      row.active !== true || row.closed !== false || row.archived === true || row.hidden === true ||
      row.acceptingOrders !== true || row.enableOrderBook !== true ||
      typeof row.question !== 'string' || !row.question.trim() ||
      typeof row.endDate !== 'string' || !(Date.parse(row.endDate) > Date.now()) ||
      tokens.length !== 2 || !tokens.every(token => token.trim()) || tokens[0] === tokens[1]) return null
  return { kind: 'prediction', id: row.slug, conditionId: link.conditionId, endDate: row.endDate,
    label: row.question.trim() }
}

async function currentPool(link: Pool, read: ReviewedReaders['pool']): Promise<MarketAction | null> {
  const { data, freshness } = await read(link.poolAddress)
  if (!['live','fresh'].includes(freshness.state) || data.address !== link.poolAddress ||
      data.approvedByMeteora !== true || !data.pair?.trim()) return null
  const pair = [data.tokenX.address, data.tokenY.address]
  if (!pair.includes(link.mint) || !pair.includes(link.pairMint)) return null
  return { kind: 'pool', id: link.poolAddress, mint: link.mint, pairMint: link.pairMint,
    label: data.pair + ' on Meteora' }
}

export async function resolveReviewedLinks(links: Link[], subject: Subject,
  asset?: { assetKey: string; mint?: string | null }, readers = live) {
  const exact = links.filter(item => item.subjectType === subject.subjectType && item.subjectId === subject.subjectId)
  const questions = exact.filter((item): item is Prediction => item.kind === 'prediction')
  const pools = exact.filter((item): item is Pool => item.kind === 'pool' &&
    item.assetKey === asset?.assetKey && item.mint === asset.mint)
  const requests: { kind: Link['kind']; read: Promise<MarketAction | null> }[] = []
  if (questions.length === 1) requests.push({ kind: 'prediction', read: currentQuestion(questions[0]!, readers.prediction) })
  if (pools.length === 1) requests.push({ kind: 'pool', read: currentPool(pools[0]!, readers.pool) })
  const actions: MarketAction[] = []
  const failed: Link['kind'][] = []
  const results = await Promise.allSettled(requests.map(request => request.read))
  results.forEach((result, index) => {
    if (result.status === 'rejected') failed.push(requests[index]!.kind)
    // A slower pool lookup can outlive a question that was open when it returned.
    else if (result.value && (result.value.kind !== 'prediction' ||
        Date.parse(result.value.endDate ?? '') > Date.now())) actions.push(result.value)
  })
  return { actions, partial: failed.length > 0, failed, attempted: requests.length }
}
