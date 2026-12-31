import assert from 'node:assert/strict'
import test from 'node:test'
import { CalendarService } from './service.js'
import { attachCalendarStoryTargets, type CalendarStoryTargetReader } from './story-targets.js'
import type { CalendarEvent, CalendarResult, EconomicEvent } from './types.js'

const NOW = Date.parse('2026-10-06T12:00:00Z')
const FROM = '2026-10-05'
const TO = '2026-10-11'
const earnings = [{ date: '2026-10-06', symbol: 'DAL', epsEstimated: 1.85 }]
const economic = [{ date: '2026-10-06 14:00:00', event: 'CPI', country: 'US' }]
function payload(input: RequestInfo | URL) {
  return String(input).includes('earningsCalendar') ? earnings : economic
}

test('deduplicates concurrent requests, shares cached results and orders timed events before date-only events', async () => {
  let calls = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const service = new CalendarService({ now: () => NOW, fetchImpl: async (input) => {
    calls++
    await gate
    return Response.json(payload(input))
  } })
  const pending = Array.from({ length: 8 }, () => service.getCalendar(FROM, TO))
  assert.equal(calls, 2)
  release()
  const results = await Promise.all(pending)
  assert.equal(results[0]!.status, 'ready')
  assert.deepEqual(results[0]!.events.map((event) => event.type), ['economic', 'earnings'])
  assert.equal(results[0]!.range.timeZone, 'UTC')
  assert.equal((await service.getCalendar(FROM, TO)).status, 'ready')
  assert.equal(calls, 2)
})

test('keeps a healthy category visible and retries only the failed category until its peer expires', async () => {
  let now = NOW
  let failed = true
  const calls: string[] = []
  const service = new CalendarService({ now: () => now, fetchImpl: async (input) => {
    calls.push(String(input))
    return failed && String(input).includes('economicCalendar')
      ? new Response(null, { status: 503 }) : Response.json(payload(input))
  } })
  const initial = await service.getCalendar(FROM, TO)
  assert.equal(initial.status, 'partial')
  assert.equal(initial.events.length, 1)
  assert.equal(initial.sources[1]!.status, 'unavailable')
  assert.equal(initial.sources[1]!.fetchedAt, null)
  await service.getCalendar(FROM, TO)
  assert.equal(calls.length, 2)
  now += 30_001
  failed = false
  const recovered = await service.getCalendar(FROM, TO)
  assert.equal(recovered.status, 'ready')
  assert.equal(recovered.events.length, 2)
  assert.equal(calls.length, 3)
  assert.equal(recovered.sources[0]!.fetchedAt, new Date(NOW).toISOString())
  assert.equal(recovered.nextRefreshAt, new Date(NOW + 300_000).toISOString())
})

test('serves last-good data as stale during outages, bounds its age and clears it on successful empty recovery', async () => {
  let now = NOW
  let mode: 'ready' | 'failed' | 'empty' = 'ready'
  let calls = 0
  const service = new CalendarService({ now: () => now, cacheTtlMs: 100, retryAfterMs: 50, maxStaleMs: 500,
    fetchImpl: async (input) => {
      calls++
      return mode === 'failed' ? new Response(null, { status: 503 }) : Response.json(mode === 'empty' ? [] : payload(input))
    },
  })
  await service.getCalendar(FROM, TO)
  now += 101
  mode = 'failed'
  const stale = await service.getCalendar(FROM, TO)
  assert.equal(stale.status, 'stale')
  assert.equal(stale.stale, true)
  assert.equal(stale.events.length, 2)
  assert.equal(stale.sources[0]!.fetchedAt, new Date(NOW).toISOString())
  await service.getCalendar(FROM, TO)
  assert.equal(calls, 4)
  now = NOW + 501
  const expired = await service.getCalendar(FROM, TO)
  assert.equal(expired.status, 'unavailable')
  assert.equal(expired.events.length, 0)
  assert.equal(expired.sources[0]!.fetchedAt, null)
  now += 51
  mode = 'empty'
  const recovered = await service.getCalendar(FROM, TO)
  assert.equal(recovered.status, 'ready')
  assert.equal(recovered.stale, false)
  assert.equal(recovered.partial, false)
  assert.equal(recovered.events.length, 0)
})

test('marks partial malformed data explicitly and keeps healthy sources independent', async () => {
  const service = new CalendarService({ fetchImpl: async (input) => Response.json(
    String(input).includes('economicCalendar') ? [...economic, { broken: true }] : earnings,
  ) })
  const result = await service.getCalendar(FROM, TO)
  assert.equal(result.status, 'partial')
  assert.equal(result.events.length, 2)
  assert.equal(result.sources[0]!.status, 'ready')
  assert.equal(result.sources[1]!.status, 'partial')
  assert.equal(result.sources[1]!.invalidEvents, 1)
})

test('bounds the shared cache and limits simultaneous distinct upstream periods', async () => {
  let calls = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const service = new CalendarService({ now: () => NOW, maxEntries: 1, maxInFlight: 1, fetchImpl: async () => {
    calls++
    await gate
    return Response.json([])
  } })
  const pending = service.getCalendar(FROM, TO)
  const busy = await service.getCalendar('2026-10-12', '2026-10-18')
  assert.equal(busy.status, 'unavailable')
  assert.equal(busy.sources[0]!.error?.code, 'BUSY')
  assert.equal(calls, 2)
  release()
  await pending
  await service.getCalendar('2026-10-12', '2026-10-18')
  await service.getCalendar(FROM, TO)
  assert.equal(calls, 6)
})

const ENTITY_ID = '0f10c100-0000-7000-8000-0000000000c1'
const ITEM_OCT = '0f10c100-0000-7000-8000-0000000000a1'
const ITEM_NOV = '0f10c100-0000-7000-8000-0000000000a2'
const UPDATE_OCT = '0f10c100-0000-7000-8000-0000000000b1'
const UPDATE_NOV = '0f10c100-0000-7000-8000-0000000000b2'

function economicEvent(over: Partial<EconomicEvent> & Pick<EconomicEvent, 'id' | 'date'>): EconomicEvent {
  return {
    type: 'economic', title: 'Inflation Rate YoY', startsAt: `${over.date}T13:30:00.000Z`,
    timePrecision: 'time', source: 'backpack', sourceUrl: 'https://backpack.exchange/stocks/calendar',
    entitySlug: 'us-cpi', country: 'US', currency: 'USD', impact: 'High', unit: '%',
    previous: 2.9, estimate: 3, actual: null, change: null, changePercentage: null,
    ...over,
  }
}

function calendarResult(events: CalendarEvent[]): CalendarResult {
  return {
    range: { from: '2026-10-01', to: '2026-11-30', timeZone: 'UTC' },
    events, sources: [], status: 'ready', partial: false, stale: false,
    generatedAt: '2026-10-06T12:00:00.000Z', nextRefreshAt: null,
  }
}

function atlasReader(tables: Record<string, Record<string, unknown>[]>, fail?: string): CalendarStoryTargetReader {
  return async (table, params) => {
    if (fail === table || fail === '*') throw new Error('atlas down')
    const rows = tables[table] ?? []
    return rows.filter((row) => {
      for (const [key, raw] of params.entries()) {
        if (key === 'select' || key === 'limit' || key === 'order') continue
        const value = String(raw)
        if (value.startsWith('eq.')) {
          if (String(row[key] ?? '') !== value.slice(3)) return false
        } else if (value.startsWith('in.(') && value.endsWith(')')) {
          const allowed = value.slice(4, -1).split(',').map((part) => part.replaceAll('"', ''))
          if (!allowed.includes(String(row[key] ?? ''))) return false
        }
      }
      return true
    }) as never
  }
}

test('two occurrences of one series keep distinct story targets', async () => {
  const october = economicEvent({ id: 'backpack:economic:aaaaaaaaaaaaaaaaaaaaaaaa', date: '2026-10-13' })
  const november = economicEvent({ id: 'backpack:economic:bbbbbbbbbbbbbbbbbbbbbbbb', date: '2026-11-12' })
  const attached = await attachCalendarStoryTargets(calendarResult([october, november]), atlasReader({
    event_releases: [
      { source_event_id: october.id, entity_id: ENTITY_ID, release_date: october.date, starts_at: october.startsAt, update_id: UPDATE_OCT },
      { source_event_id: november.id, entity_id: ENTITY_ID, release_date: november.date, starts_at: november.startsAt, update_id: UPDATE_NOV },
    ],
    entities: [{ id: ENTITY_ID, slug: 'us-cpi', status: 'active' }],
    public_story_items: [
      { id: ITEM_OCT, main_entity_id: ENTITY_ID },
      { id: ITEM_NOV, main_entity_id: ENTITY_ID },
    ],
    story_latest_destinations: [
      { latest_id: UPDATE_OCT, story_slug: 'us-cpi', item_id: ITEM_OCT },
      { latest_id: UPDATE_NOV, story_slug: 'us-cpi', item_id: ITEM_NOV },
    ],
  }))
  assert.deepEqual(attached.events[0]?.storyTarget, { entityId: ENTITY_ID, storySlug: 'us-cpi', itemId: ITEM_OCT })
  assert.deepEqual(attached.events[1]?.storyTarget, { entityId: ENTITY_ID, storySlug: 'us-cpi', itemId: ITEM_NOV })
})

test('a reschedule across midnight does not attach the other recurrence', async () => {
  const original = economicEvent({
    id: 'backpack:economic:cccccccccccccccccccccccc', date: '2026-10-13', startsAt: '2026-10-13T23:30:00.000Z',
  })
  const shifted = economicEvent({
    id: 'backpack:economic:dddddddddddddddddddddddd', date: '2026-10-14', startsAt: '2026-10-14T00:30:00.000Z',
  })
  const attached = await attachCalendarStoryTargets(calendarResult([shifted]), atlasReader({
    event_releases: [
      { source_event_id: original.id, entity_id: ENTITY_ID, release_date: original.date, starts_at: original.startsAt, update_id: UPDATE_OCT },
    ],
    entities: [{ id: ENTITY_ID, slug: 'us-cpi', status: 'active' }],
    public_story_items: [{ id: ITEM_OCT, main_entity_id: ENTITY_ID }],
    story_latest_destinations: [{ latest_id: UPDATE_OCT, story_slug: 'us-cpi', item_id: ITEM_OCT }],
  }))
  assert.equal(attached.events[0]?.storyTarget?.itemId, undefined)
  assert.deepEqual(attached.events[0]?.storyTarget, { entityId: ENTITY_ID, storySlug: 'us-cpi' })
})

test('a stored release whose timestamp no longer matches omits the target', async () => {
  const event = economicEvent({ id: 'backpack:economic:abababababababababababab', date: '2026-10-13' })
  const attached = await attachCalendarStoryTargets(calendarResult([event]), atlasReader({
    event_releases: [
      { source_event_id: event.id, entity_id: ENTITY_ID, release_date: event.date, starts_at: '2026-10-13T15:00:00.000Z', update_id: UPDATE_OCT },
    ],
    entities: [{ id: ENTITY_ID, slug: 'us-cpi', status: 'active' }],
    public_story_items: [{ id: ITEM_OCT, main_entity_id: ENTITY_ID }],
    story_latest_destinations: [{ latest_id: UPDATE_OCT, story_slug: 'us-cpi', item_id: ITEM_OCT }],
  }))
  assert.equal(attached.events[0]?.storyTarget, undefined)
})

test('a missing target omits the field', async () => {
  const unmapped = economicEvent({
    id: 'backpack:economic:eeeeeeeeeeeeeeeeeeeeeeee', date: '2026-10-13', entitySlug: null, title: 'Unknown print',
  })
  const attached = await attachCalendarStoryTargets(calendarResult([unmapped]), atlasReader({
    event_releases: [], entities: [], public_story_items: [], story_latest_destinations: [],
  }))
  assert.equal('storyTarget' in (attached.events[0] ?? {}), false)
})

test('a valid entity-only link attaches entityId and storySlug with no itemId', async () => {
  const event = economicEvent({ id: 'backpack:economic:ffffffffffffffffffffffff', date: '2026-10-13' })
  const attached = await attachCalendarStoryTargets(calendarResult([event]), atlasReader({
    event_releases: [],
    entities: [{ id: ENTITY_ID, slug: 'us-cpi', status: 'active' }],
    public_story_items: [{ id: ITEM_OCT, main_entity_id: ENTITY_ID }],
    story_latest_destinations: [],
  }))
  assert.deepEqual(attached.events[0]?.storyTarget, { entityId: ENTITY_ID, storySlug: 'us-cpi' })
  assert.equal(attached.events[0]?.storyTarget?.itemId, undefined)
})

test('a mapping read failure leaves the calendar events unchanged', async () => {
  const event = economicEvent({ id: 'backpack:economic:111111111111111111111111', date: '2026-10-13' })
  const input = calendarResult([event])
  const attached = await attachCalendarStoryTargets(input, atlasReader({}, '*'))
  assert.equal(attached.status, 'ready')
  assert.equal(attached.events[0]?.id, event.id)
  assert.equal(attached.events[0]?.storyTarget, undefined)
})

test('attach does not write story targets into the original cached events', async () => {
  const event = economicEvent({ id: 'backpack:economic:222222222222222222222222', date: '2026-10-13' })
  const input = calendarResult([event])
  await attachCalendarStoryTargets(input, atlasReader({
    event_releases: [],
    entities: [{ id: ENTITY_ID, slug: 'us-cpi', status: 'active' }],
    public_story_items: [{ id: ITEM_OCT, main_entity_id: ENTITY_ID }],
  }))
  assert.equal(input.events[0]?.storyTarget, undefined)
})
