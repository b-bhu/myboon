import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { CallerEnv } from './callers.js'

/**
 * Write side of the internal Atlas API (#959 Part 1, #977 Part 2a move-item, #978 Part 2b
 * rerun-signal, #979 Part 2c merge-entities, #1198 Part 2d create-entity): named actions only,
 * each one atlas.admin_* function
 * = one transaction that also appends to atlas.admin_actions. Mounted under /internal/atlas/actions
 * by atlas-routes.ts, whose auth middleware already required a `write` key for every non-GET
 * request, so a read key never reaches this file.
 */

type Row = Record<string, unknown>

const MAX_BODY_BYTES = 16 * 1024
const MAX_REASON = 500
const REQUEST_TIMEOUT_MS = 10_000
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ACTION_ID_RE = /^[1-9]\d{0,14}$/
/** SQLSTATEs raised by the atlas.admin_* functions; anything else is an upstream failure (502). */
const SQLSTATE_STATUS = { MBA00: 400, MBA04: 404, MBA09: 409 } as const
/** The nine entity types of atlas.entities.type. */
const ENTITY_TYPES = ['organization', 'asset', 'protocol', 'person', 'topic', 'place', 'event', 'product', 'regulation'] as const

class BadRequest extends Error {}

export interface InternalAtlasActionRoutesConfig {
  supabaseUrl: string
  serviceRoleKey: string
  fetchImpl?: typeof fetch
}

/** Each action: its RPC and how the JSON body becomes the function's arguments (besides p_caller). */
const ACTIONS: Record<string, { fn: string; args: (body: Row) => Row }> = {
  'edit-entity': {
    fn: 'admin_edit_entity',
    args: (body) => {
      const patch = body.patch
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new BadRequest('patch must be an object, e.g. {"name":"Aave"}')
      return { p_slug: slugOf(body), p_patch: patch }
    },
  },
  'move-item': {
    fn: 'admin_move_item',
    args: (body) => {
      const itemId = body.item_id
      if (typeof itemId !== 'string' || !UUID_RE.test(itemId)) throw new BadRequest('item_id must be a UUID')
      return { p_item_id: itemId, p_to_slug: slugOf(body, 'to') }
    },
  },
  'review-entity': {
    fn: 'admin_review_entity',
    args: (body) => {
      if (body.verdict !== 'approve' && body.verdict !== 'reject') throw new BadRequest('verdict must be approve or reject')
      return { p_slug: slugOf(body), p_verdict: body.verdict }
    },
  },
  'rerun-signal': {
    fn: 'admin_rerun_signal',
    args: (body) => ({ p_signal_id: signalIdOf(body) }),
  },
  'merge-entities': {
    fn: 'admin_merge_entities',
    args: (body) => ({ p_winner_slug: slugOf(body, 'winner'), p_loser_slug: slugOf(body, 'loser') }),
  },
  'create-entity': {
    fn: 'admin_create_entity',
    args: (body) => {
      const name = body.name
      if (typeof name !== 'string' || name.trim() === '') throw new BadRequest('name must be text of 1 to 200 characters')
      const type = body.type
      if (typeof type !== 'string' || !(ENTITY_TYPES as readonly string[]).includes(type)) throw new BadRequest(`type must be one of ${ENTITY_TYPES.join(', ')}`)
      let summary: string | null = null
      if (body.summary !== undefined) {
        if (body.summary !== null && typeof body.summary !== 'string') throw new BadRequest('summary must be text or null')
        summary = body.summary
      }
      let aliases: string[] = []
      if (body.aliases !== undefined) {
        if (!Array.isArray(body.aliases)) throw new BadRequest('aliases must be an array of strings, at most 10')
        if ((body.aliases as unknown[]).length > 10) throw new BadRequest('aliases must be an array of at most 10 entries')
        if ((body.aliases as unknown[]).some((a) => typeof a !== 'string')) throw new BadRequest('aliases must be an array of strings')
        aliases = body.aliases
      }
      return { p_slug: slugOf(body), p_name: name, p_type: type, p_summary: summary, p_aliases: aliases }
    },
  },
}

export function createInternalAtlasActionRoutes(config: InternalAtlasActionRoutesConfig): Hono<CallerEnv> {
  const app = new Hono<CallerEnv>()
  const fetchImpl = config.fetchImpl ?? globalThis.fetch
  const rpcBase = `${config.supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc`

  app.use('*', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: 'Body too large (16 KB max)' }, 413) }))

  app.post('/:id/undo', async (c) => {
    const id = c.req.param('id')
    return run(c, 'admin_undo', async () => {
      if (!ACTION_ID_RE.test(id)) throw new BadRequest('Invalid action id')
      return { p_action_id: Number(id) }
    })
  })

  app.post('/:action', async (c) => {
    const action = ACTIONS[c.req.param('action')]
    if (!action) return c.json({ error: 'Unknown action', actions: [...Object.keys(ACTIONS), 'undo'] }, 404)
    return run(c, action.fn, async (body) => action.args(body))
  })

  async function run(c: Context<CallerEnv>, fn: string, args: (body: Row) => Promise<Row>): Promise<Response> {
    let payload: Row
    try {
      const body = await readBody(c)
      payload = { p_caller: c.get('caller').name, ...(await args(body)), p_reason: reasonOf(body) }
    } catch (err) {
      if (err instanceof BadRequest) return c.json({ error: err.message }, 400)
      throw err
    }
    let response: Response
    try {
      response = await fetchImpl(`${rpcBase}/${fn}`, {
        method: 'POST',
        headers: {
          apikey: config.serviceRoleKey,
          Authorization: `Bearer ${config.serviceRoleKey}`,
          'Content-Profile': 'atlas',
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (err) {
      console.error(`[internal/atlas] POST rpc/${fn} failed`, err instanceof Error ? err.name : 'unknown error')
      return c.json({ error: 'Upstream write failed' }, 502)
    }
    const parsed = await response.json().catch(() => undefined) as Row | undefined
    if (response.ok && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return c.json(parsed, 200)
    const code = typeof parsed?.code === 'string' ? parsed.code : ''
    if (code in SQLSTATE_STATUS) {
      // The message comes from our own atlas.admin_* function (e.g. which row changed), not from Postgres internals.
      const message = typeof parsed?.message === 'string' ? parsed.message : 'Action refused'
      return c.json({ error: message }, SQLSTATE_STATUS[code as keyof typeof SQLSTATE_STATUS])
    }
    console.error(`[internal/atlas] POST rpc/${fn} failed: ${response.status} ${code || 'no code'}`)
    return c.json({ error: 'Upstream write failed' }, 502)
  }

  return app
}

async function readBody(c: Context<CallerEnv>): Promise<Row> {
  const text = await c.req.text()
  let body: unknown
  try {
    body = text.trim() ? JSON.parse(text) : {}
  } catch {
    throw new BadRequest('Body must be JSON')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequest('Body must be a JSON object')
  return body as Row
}

/** A slug-shaped field of at most 200 characters: `slug` for the entity actions, `to` for move-item, `winner` / `loser` for merge-entities. */
function slugOf(body: Row, key = 'slug'): string {
  const value = body[key]
  if (typeof value !== 'string' || !SLUG_RE.test(value) || value.length > 200) throw new BadRequest('Invalid slug')
  return value
}

/** A non-empty signal id of at most 200 characters (atlas.signals.signal_id). */
function signalIdOf(body: Row): string {
  const value = body.signal_id
  if (typeof value !== 'string' || value.trim() === '' || value.length > 200) throw new BadRequest('signal_id must be text of 1 to 200 characters')
  return value
}

function reasonOf(body: Row): string | null {
  if (body.reason === undefined || body.reason === null) return null
  if (typeof body.reason !== 'string' || body.reason.length > MAX_REASON) throw new BadRequest('reason must be text of at most 500 characters')
  return body.reason
}
