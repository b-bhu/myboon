/**
 * CLI logic for the internal Atlas API (#958, D60). Entry point:
 * scripts/atlas-browse.ts at the repo root, run through /home/box/bin/atlas.
 *
 *   atlas <resource> [--key value ...] [--all]
 *   atlas resources                      list resources, columns and filters
 *   atlas signals --since 7d --q governance
 *   atlas entity-items --entity aave --limit 5
 *   atlas actions --undone false          the admin action log (#959)
 *   atlas action edit-entity --slug aave --patch '{"name":"Aave"}' --reason "typo"
 *   atlas action review-entity --slug new-thing --verdict approve|reject
 *   atlas action move-item --item-id <uuid> --to aave [--reason "..."]
 *   atlas action rerun-signal --signal-id <id> [--reason "..."]
 *   atlas action merge-entities --winner <slug> --loser <slug> [--reason "..."]
 *   atlas action create-entity --slug <slug> --name N --type organization [--summary "..."] [--aliases "a,b,c"] [--reason "..."]
 *   atlas action undo --id 42
 *
 * Writes need a `write` key in INTERNAL_API_KEY; the shared read key gets HTTP 403.
 * Env: MYBOON_API_URL, and INTERNAL_API_KEY (own key) or INTERNAL_DASHBOARD_TOKEN
 * (shared read key). The key is sent as a Bearer header and is never printed.
 */
const KNOWN = ['signals', 'analyst', 'entities', 'entity-items', 'latest-updates', 'aliases', 'actions'] as const
const RESOURCE_RE = /^[a-z][a-z0-9-]{0,40}$/
const MAX_PAGES = 20
const TIMEOUT_MS = 15_000

type Env = Record<string, string | undefined>
interface Io {
  stdout: (s: string) => void
  stderr: (s: string) => void
  fetchImpl?: typeof fetch
}
export type Parsed =
  | { ok: true; resource: string; params: URLSearchParams; all: boolean }
  | { ok: false; code: 0 | 2 }

const USAGE = `usage: atlas <${KNOWN.join('|')}|resources> [--since 24h] [--until ISO] [--limit N] [--cursor C] [--order asc|desc] [--fields a,b] [--all] [--<filter> value]\n       atlas action <edit-entity|review-entity|move-item|rerun-signal|merge-entities|create-entity|undo> --key value ... (needs a write key)`

const ACTION_USAGE = `usage: atlas action <edit-entity|review-entity|move-item|rerun-signal|merge-entities|create-entity|undo> [--slug S] [--patch '{"name":"..."}'] [--verdict approve|reject] [--item-id <uuid> --to <slug>] [--signal-id <id>] [--winner S --loser S] [--slug S --name N --type T --summary "..." --aliases "a,b,c"] [--id N] [--reason "..."]`
const ACTION_ID_RE = /^[1-9]\d{0,14}$/

export type ParsedAction =
  | { ok: true; path: string; body: Record<string, unknown> }
  | { ok: false }

/** `action <name> --key value ...`: flags become the JSON body with hyphens to underscores (--item-id -> item_id); --patch is JSON; create-entity's --aliases is comma-separated and becomes the array; undo takes --id. */
export function parseAction(argv: string[]): ParsedAction {
  const [name, ...rest] = argv
  if (!name || !RESOURCE_RE.test(name)) return { ok: false }
  const body: Record<string, unknown> = {}
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i]
    const value = rest[i + 1]
    if (!flag.startsWith('--') || flag.length < 3 || value === undefined || value.startsWith('--')) return { ok: false }
    body[flag.slice(2).replace(/-/g, '_')] = value
  }
  if (typeof body.patch === 'string') {
    try {
      body.patch = JSON.parse(body.patch)
    } catch {
      return { ok: false }
    }
  }
  if (name === 'create-entity' && typeof body.aliases === 'string') body.aliases = body.aliases.split(',')
  if (name === 'undo') {
    const { id, ...undoBody } = body
    if (typeof id !== 'string' || !ACTION_ID_RE.test(id)) return { ok: false }
    return { ok: true, path: `actions/${id}/undo`, body: undoBody }
  }
  return { ok: true, path: `actions/${name}`, body }
}

export function parseArgs(argv: string[]): Parsed {
  const [resource, ...rest] = argv
  if (!resource) return { ok: false, code: 0 }
  if (!RESOURCE_RE.test(resource)) return { ok: false, code: 2 }
  const params = new URLSearchParams()
  let all = false
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]
    if (flag === '--all') { all = true; continue }
    if (!flag.startsWith('--') || flag.length < 3) return { ok: false, code: 2 }
    const value = rest[i + 1]
    if (value === undefined || value.startsWith('--')) return { ok: false, code: 2 }
    params.set(flag.slice(2).replace(/-/g, '_'), value)
    i++
  }
  return { ok: true, resource, params, all }
}

export function buildUrl(base: string, resource: string, params: URLSearchParams): string {
  const root = `${base.trim().replace(/\/+$/, '')}/internal/atlas`
  if (resource === 'resources') return root
  const qs = params.toString()
  return `${root}/${resource}${qs ? `?${qs}` : ''}`
}

export async function runCli(argv: string[], env: Env, io: Io): Promise<number> {
  if (argv[0] === 'action') return runAction(argv.slice(1), env, io)
  const parsed = parseArgs(argv)
  if (!parsed.ok) {
    io.stderr(`${USAGE}\n`)
    return parsed.code
  }
  const base = env.MYBOON_API_URL?.trim()
  const key = env.INTERNAL_API_KEY?.trim() || env.INTERNAL_DASHBOARD_TOKEN?.trim()
  if (!base || !key) {
    io.stderr('MYBOON_API_URL and INTERNAL_API_KEY (or INTERNAL_DASHBOARD_TOKEN) must be set (see /home/box/secrets/myboon-internal.env)\n')
    return 2
  }
  const fetchImpl = io.fetchImpl ?? globalThis.fetch
  const get = async (url: string) => {
    const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    const text = await res.text()
    let body: unknown
    try { body = JSON.parse(text) } catch { body = { error: `non-JSON response (${res.status})` } }
    return { res, body: body as Record<string, unknown>, text }
  }

  try {
    // Resources added on the server work without a CLI change: anything not built in is checked against the index.
    if (parsed.resource !== 'resources' && !(KNOWN as readonly string[]).includes(parsed.resource)) {
      const index = await get(buildUrl(base, 'resources', new URLSearchParams()))
      if (!index.res.ok) {
        io.stderr(`HTTP ${index.res.status}: ${JSON.stringify(index.body)}\n`)
        return 1
      }
      const names = Array.isArray(index.body.resources)
        ? (index.body.resources as Array<{ name?: unknown }>).map((r) => r.name)
        : []
      if (!names.includes(parsed.resource)) {
        io.stderr(`${USAGE}\n`)
        return 2
      }
    }

    const pages: unknown[] = []
    for (let page = 0; page < (parsed.all ? MAX_PAGES : 1); page++) {
      const { res, body } = await get(buildUrl(base, parsed.resource, parsed.params))
      if (!res.ok) {
        io.stderr(`HTTP ${res.status}: ${JSON.stringify(body)}\n`)
        return 1
      }
      pages.push(body)
      const next = typeof body.nextCursor === 'string' ? body.nextCursor : null
      if (!next) break
      parsed.params.set('cursor', next)
    }
    io.stdout(`${JSON.stringify(parsed.all ? pages : pages[0], null, 2)}\n`)
    return 0
  } catch (err) {
    io.stderr(`request failed: ${err instanceof Error ? err.message : 'unknown error'}\n`)
    return 1
  }
}

async function runAction(argv: string[], env: Env, io: Io): Promise<number> {
  const parsed = parseAction(argv)
  if (!parsed.ok) {
    io.stderr(`${ACTION_USAGE}\n`)
    return 2
  }
  const base = env.MYBOON_API_URL?.trim()
  const key = env.INTERNAL_API_KEY?.trim() || env.INTERNAL_DASHBOARD_TOKEN?.trim()
  if (!base || !key) {
    io.stderr('MYBOON_API_URL and INTERNAL_API_KEY (a write key) must be set\n')
    return 2
  }
  const fetchImpl = io.fetchImpl ?? globalThis.fetch
  try {
    const res = await fetchImpl(`${base.replace(/\/+$/, '')}/internal/atlas/${parsed.path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const text = await res.text()
    let body: unknown
    try { body = JSON.parse(text) } catch { body = { error: `non-JSON response (${res.status})` } }
    if (!res.ok) {
      io.stderr(`HTTP ${res.status}: ${JSON.stringify(body)}\n`)
      return 1
    }
    io.stdout(`${JSON.stringify(body, null, 2)}\n`)
    return 0
  } catch (err) {
    io.stderr(`request failed: ${err instanceof Error ? err.message : 'unknown error'}\n`)
    return 1
  }
}
