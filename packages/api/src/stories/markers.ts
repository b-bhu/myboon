import type { StoryMarker } from '@myboon/shared/stories'
import { validCoin } from '../coingecko/market-reads.js'

const time = /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|\+00:00)$/
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
export function utc(value: string) {
  return time.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0,10) === value.slice(0,10) && !value.startsWith('0000')
}
export function cursorFor(scope: string, at: string, id: string) {
  return Buffer.from(JSON.stringify([scope,at,id])).toString('base64url')
}
export function readCursor(raw: string, scope: string) {
  if (raw.length > 640) return null
  try {
    const [, at, id] = JSON.parse(Buffer.from(raw,'base64url').toString())
    if (typeof at !== 'string' || typeof id !== 'string' || !utc(at) || cursorFor(scope,at,id) !== raw) return null
    if (scope === 'stories' ? !uuid.test(id) :
      !/^(development|update):/.test(id) || !uuid.test(id.slice(id.indexOf(':')+1))) return null
    return {at,id}
  } catch { return null }
}

export function markerRequest(slug: string, params: URLSearchParams) {
  const symbol = params.get('instrumentId')
  const from = params.get('from')
  const to = params.get('to')
  if (!symbol) return null
  const validInstrument = symbol.startsWith('coin:') ? validCoin(symbol.slice(5)) : /^(xyz:)?[A-Za-z0-9]{1,24}$/.test(symbol)
  if (!validInstrument || !from || !to || !utc(from) || !utc(to)
    || Date.parse(from) >= Date.parse(to) || [...params.keys()].some(k => params.getAll(k).length !== 1)) return null
  const scope = [slug,symbol,from,to].join('|')
  const cursor = readCursor(params.get('cursor') ?? '',scope)
  if (params.has('cursor') && !cursor) return null
  const query = new URLSearchParams({
    select: 'occurred_at,marker_id,marker_text,development_id,update_id',
    symbol: 'eq.' + symbol, order: 'occurred_at.desc,marker_id.asc', limit:'51',
  })
  query.append('occurred_at','gte.' + from)
  query.append('occurred_at','lt.' + to)
  if (cursor) query.set('or','(occurred_at.lt.'+cursor.at+',and(occurred_at.eq.'+cursor.at+',marker_id.gt.'+cursor.id+'))')
  return { scope, symbol, query }
}

export interface MarkerRow {
  occurred_at: string
  marker_id: string
  marker_text: string
  development_id: string|null
  update_id: string|null
}
export function markerPage(scope: string, rows: MarkerRow[]) {
  const items: StoryMarker[] = rows.slice(0,50).map(row => ({
    id: row.marker_id, occurredAt: row.occurred_at, kind: row.update_id ? 'update' : 'development',
    text: row.marker_text, ...(row.development_id ? {developmentId: row.development_id} : {}),
    ...(row.update_id ? {updateId:row.update_id} : {}),
  }))
  const tail = items.at(-1)
  return {items, nextCursor: rows.length > 50 && tail ? cursorFor(scope,tail.occurredAt,tail.id) : null}
}
