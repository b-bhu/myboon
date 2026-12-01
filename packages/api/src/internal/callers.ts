import { createHash, timingSafeEqual } from 'node:crypto'
import type { MiddlewareHandler } from 'hono'

/**
 * Per-caller keys for the internal API (#958, D60).
 *
 * INTERNAL_API_KEYS: comma-separated `name:role:sha256hex` entries. Only the
 * SHA-256 of each key is configured, so the server never holds new keys in
 * plain text. The legacy INTERNAL_DASHBOARD_TOKEN stays accepted as the
 * read-only `shared-bots` caller until Bibhu issues per-bot keys.
 */

export type CallerRole = 'read' | 'write'

export interface Caller {
  name: string
  role: CallerRole
}

export type CallerEnv = { Variables: { caller: Caller } }

export interface CallerRegistry {
  readonly size: number
  match(key: string): Caller | undefined
}

interface Entry extends Caller {
  hash: Buffer
}

const LEGACY_CALLER = 'shared-bots'
const MIN_LEGACY_TOKEN_BYTES = 32
const NAME_RE = /^[a-z0-9-]{2,40}$/
const HASH_RE = /^[0-9a-f]{64}$/

export function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest()
}

export function buildCallerRegistry(options: {
  apiKeys?: string
  legacyToken?: string
  warn?: (message: string) => void
}): CallerRegistry {
  const warn = options.warn ?? ((message: string) => console.warn(message))
  const entries: Entry[] = []

  const legacy = options.legacyToken?.trim()
  if (legacy && Buffer.byteLength(legacy, 'utf8') >= MIN_LEGACY_TOKEN_BYTES) {
    entries.push({ name: LEGACY_CALLER, role: 'read', hash: sha256(legacy) })
  }

  const raw = options.apiKeys?.trim()
  if (raw) {
    const parsed: Entry[] = []
    raw.split(',').forEach((item, index) => {
      const [name, role, hex, ...extra] = item.trim().split(':')
      if (extra.length || !NAME_RE.test(name ?? '') || (role !== 'read' && role !== 'write') || !HASH_RE.test(hex ?? '')) {
        warn(`[api] INTERNAL_API_KEYS entry ${index + 1} is malformed and was skipped.`)
        return
      }
      parsed.push({ name, role, hash: Buffer.from(hex, 'hex') })
    })
    const all = [...entries, ...parsed]
    const names = new Set(all.map((e) => e.name))
    const hashes = new Set(all.map((e) => e.hash.toString('hex')))
    if (names.size !== all.length || hashes.size !== all.length) {
      warn('[api] INTERNAL_API_KEYS has a duplicate name or key and was ignored; only the shared-bots caller remains.')
    } else {
      entries.push(...parsed)
    }
  }

  return {
    size: entries.length,
    match(key: string): Caller | undefined {
      if (!key) return undefined
      const hash = sha256(key)
      let found: Entry | undefined
      // Compare against every entry so timing does not reveal which one matched.
      for (const entry of entries) {
        if (timingSafeEqual(hash, entry.hash) && !found) found = entry
      }
      return found ? { name: found.name, role: found.role } : undefined
    },
  }
}

/** 503 when no callers exist, 401 for a missing or unknown key, 403 when a read key hits a write route. */
export function requireCaller(
  registry: CallerRegistry,
  role: CallerRole,
  options: { log?: (line: string) => void } = {},
): MiddlewareHandler<CallerEnv> {
  // eslint-disable-next-line no-console -- per-request access line, like hono's logger (#958)
  const log = options.log ?? ((line: string) => console.log(line))
  return async (c, next) => {
    const line = (name: string, status: number) =>
      // Path only: query values (q, cursors) and the key never reach the log.
      log(`[internal] caller=${name} ${c.req.method} ${c.req.path} ${status}`)
    if (registry.size === 0) {
      line('-', 503)
      return c.json({ error: 'Internal API is not configured' }, 503)
    }
    const header = c.req.header('authorization') ?? ''
    const key = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : ''
    const caller = registry.match(key)
    if (!caller) {
      line('-', 401)
      return c.json({ error: 'Unauthorized' }, 401)
    }
    if (role === 'write' && caller.role !== 'write') {
      line(caller.name, 403)
      return c.json({ error: 'Forbidden' }, 403)
    }
    c.set('caller', caller)
    await next()
    line(caller.name, c.res.status)
  }
}
