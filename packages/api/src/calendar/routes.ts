import { Hono } from 'hono'
import { CalendarRangeError, parseCalendarRange } from './dates.js'
import {
  CalendarHistoryEntityError, CalendarHistoryParamError, CalendarHistoryUnavailableError,
  createCalendarHistory, type CalendarHistoryPrices, type CalendarHistoryReader,
} from './history.js'
import { CalendarService, type CalendarServiceOptions } from './service.js'
import {
  attachCalendarStoryTargets, createCalendarStoryTargetReader, type CalendarStoryTargetReader,
} from './story-targets.js'

export function createCalendarRoutes(options: CalendarServiceOptions & {
  service?: Pick<CalendarService, 'getCalendar'>
  supabaseUrl?: string
  serviceRoleKey?: string
  /** The shared per-process Hyperliquid price service (#703), like /stories markets. */
  prices?: CalendarHistoryPrices
  coingecko?: import('../coingecko/client.js').CoingeckoClient
  history?: CalendarHistoryReader
  storyTargetRead?: CalendarStoryTargetReader
} = {}): Hono {
  const routes = new Hono()
  const service = options.service ?? new CalendarService(options)
  // /calendar/history defaults to the real reader when the app passes its
  // Supabase and price wiring; a history override keeps route tests cheap.
  const history: CalendarHistoryReader | null = options.history ?? (options.supabaseUrl && options.serviceRoleKey
    ? createCalendarHistory({
      supabaseUrl: options.supabaseUrl,
      serviceRoleKey: options.serviceRoleKey,
      prices: options.prices, coingecko: options.coingecko,
      fetch: options.fetchImpl,
      now: options.now,
    })
    : null)
  const storyTargetRead: CalendarStoryTargetReader | null = options.storyTargetRead
    ?? (options.supabaseUrl && options.serviceRoleKey
      ? createCalendarStoryTargetReader({
        supabaseUrl: options.supabaseUrl,
        serviceRoleKey: options.serviceRoleKey,
        fetch: options.fetchImpl,
      })
      : null)
  routes.get('/', async (c) => {
    c.header('Cache-Control', 'no-store')
    try {
      const range = parseCalendarRange(c.req.query('from'), c.req.query('to'))
      const result = await service.getCalendar(range.from, range.to)
      const body = await attachCalendarStoryTargets(result, storyTargetRead)
      return c.json(body, body.status === 'unavailable' ? 503 : 200)
    } catch (error) {
      if (error instanceof CalendarRangeError) {
        return c.json({ error: 'Bad request', detail: error.message }, 400)
      }
      return c.json({ error: 'Calendar unavailable' }, 500)
    }
  })
  routes.get('/history', async (c) => {
    c.header('Cache-Control', 'no-store')
    if (!history) return c.json({ error: 'Calendar history unavailable' }, 503)
    try {
      const result = await history.getHistory(c.req.query('entity') ?? '', c.req.query('before') ?? '', c.req.query('seriesId'))
      return c.json(result)
    } catch (error) {
      if (error instanceof CalendarHistoryParamError) {
        return c.json({ error: 'Bad request', detail: error.message }, 400)
      }
      if (error instanceof CalendarHistoryEntityError) {
        return c.json({ error: 'Calendar history entity not found' }, 404)
      }
      if (error instanceof CalendarHistoryUnavailableError) {
        return c.json({ error: 'Calendar history unavailable' }, 503)
      }
      console.error('[calendar-history] unexpected failure', error instanceof Error ? error.message : 'unknown error')
      return c.json({ error: 'Calendar history unavailable' }, 500)
    }
  })
  return routes
}
