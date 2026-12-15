import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { isAddress } from '@solana/kit'
import { z } from 'zod'
import type { NotificationHistoryItem, AlertPreferences, PreferenceRequest } from '@myboon/shared/notifications'

export type Registration = PreferenceRequest & { since: number }
export type Signal = {
  id: string; developmentId?: string; at: number; expires: number
  visible: boolean; historical: boolean
} & ({ kind: 'story'; slug: string } | { kind: 'activity'; mint?: string; reviewed: boolean })

export type Identity = { owner: string; installation: string; keyHash: string }
export interface Registry {
  readonly available?: boolean
  authenticate(auth: string, installation: string, key: string): Promise<Identity | null>
  put(identity: Identity, request: PreferenceRequest, challenge?: string): Promise<AlertPreferences | 'challenge' | 'limited' | null>
  remove(installation: string, key: string): Promise<boolean>
  read(identity: Identity): Promise<AlertPreferences | null>
  history(identity: Identity): Promise<NotificationHistoryItem[]>
}

const entity = /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/
const installation = /^[a-zA-Z0-9_-]{16,128}$/
const proof = /^[0-9a-f]{64}$/
const selector = z.strictObject({ installation: z.string().regex(installation) })
const request = selector.extend({
  token: z.string().regex(/^[!-~]{16,4096}$/),
  activity: z.boolean(),
  stories: z.boolean(),
  entities: z.array(z.string().regex(entity)).max(100),
  general: z.boolean().optional(),
  prices: z.boolean().optional(),
  timezone: z.string().max(80).regex(/^[A-Za-z][A-Za-z0-9_+/-]*$/).refine(zone => {
    try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true } catch { return false }
  }).optional(),
  rules: z.array(z.strictObject({
    id: z.uuid().toLowerCase(),
    asset: z.enum(['BTC', 'SOL']),
    direction: z.enum(['above', 'below']),
    usd: z.number().positive().max(1e12),
    armed: z.boolean(),
  })).max(20).refine(rules => new Set(rules.map(r => r.id)).size === rules.length).optional(),
}).refine(p => p.stories === !!p.entities.length && !!(p.activity || p.stories || p.general || p.prices || p.rules?.length))

export function createNotificationRoutes(registry?: Registry, enabled = !!registry, activity = false) {
  const app = new Hono()
  app.use('*', async (c, next) => {
    c.header('cache-control', 'private, no-store')
    await next()
  })
  app.get('/capabilities', c => c.json(enabled && registry && registry.available !== false
    ? { delivery: true, activity } : { delivery: false }))
  app.use('/preferences', bodyLimit({ maxSize: 24 * 1024, onError: c => c.json({ error: 'invalid_preference' }, 413) }))
  app.on(['GET', 'PUT', 'DELETE'], ['/preferences', '/history'], async c => {
    const method = c.req.method
    const history = c.req.path.endsWith('/history')
    if (history && method !== 'GET') return c.notFound()
    const auth = c.req.header('authorization')
    const key = c.req.header('x-installation-key')
    const challenge = c.req.header('x-notification-challenge')
    if ((method !== 'DELETE' && (!auth || auth.length > 8192 || !/^Bearer \S+$/.test(auth))) || !key || !proof.test(key) ||
        (challenge !== undefined && !proof.test(challenge))) return c.json({ error: 'unauthorized' }, 401)
    const body = method === 'GET' ? c.req.query() : await c.req.json().catch(() => null)
    const submitted = method === 'PUT' ? request.safeParse(body) : undefined
    const parsed = submitted ?? selector.safeParse(body)
    if (!parsed.success) return c.json({ error: 'invalid_preference' }, 400)
    if (!registry || (method === 'PUT' && (!enabled || registry.available === false))) return c.json({ error: 'delivery_unavailable' }, 503)
    try {
      if (method === 'DELETE') return await registry.remove(parsed.data.installation, key)
        ? c.body(null, 204) : c.json({ error: 'unauthorized' }, 401)
      const identity = await registry.authenticate(auth!, parsed.data.installation, key)
      if (!identity) return c.json({ error: 'unauthorized' }, 401)
      if (history) return c.json({ items: await registry.history(identity) })
      if (method === 'GET') {
        const prefs = await registry.read(identity)
        return prefs ? c.json(prefs) : c.json({ error: 'not_found' }, 404)
      }
      if (submitted?.success) {
        const result = await registry.put(identity, {
          ...submitted.data, entities: [...new Set(submitted.data.entities)],
        }, challenge)
        if (result === 'challenge') return c.json({ challenge: true }, 202)
        if (result === 'limited') return c.json({ error: 'retry_later' }, 429)
        return result ? c.json(result) : c.json({ error: 'unauthorized' }, 401)
      }
      return c.json({ error: 'invalid_preference' }, 400)
    } catch { return c.json({ error: 'delivery_unavailable' }, 503) }
  })
  return app
}


export interface DeliveryProvider {
  current(id: string): Promise<Registration | null>
  // Atomically claim both IDs per installation. Reject either duplicate or superseded consent.
  claim(registration: Registration, key: string, signalId: string): Promise<boolean>
  // Re-read the public source. Confirm the exact target, any mint association,
  // review status, freshness and suppression state. Fail closed on missing evidence.
  visible(signal: Signal): Promise<boolean>
  send(token: string, message: { title: string; data: Record<string, string> }): Promise<'sent' | 'invalid'>
  // Delete only the rejected registration, preserving any replacement token.
  revoke(registration: Registration): Promise<void>
}

function withoutSince({ since, ...body }: Registration) { return body }

function eligible(current: Registration | null, id: string, signal: Signal): current is Registration {
  if (!current || current.installation !== id || !request.safeParse(withoutSince(current)).success ||
      !Number.isSafeInteger(current.since) || current.since < 0 || signal.at <= current.since) return false
  return signal.kind === 'story'
    ? current.stories && current.entities.includes(signal.slug)
    : current.activity
}

export async function deliverSignal(id: string, signal: Signal, provider: DeliveryProvider, now?: number) {
  const fresh = () => {
    const time = now ?? Date.now()
    return signal.at <= time && time < signal.expires
  }
  if (!installation.test(id) || typeof signal.id !== 'string' || !/^[!-~]{1,256}$/.test(signal.id) ||
      (signal.developmentId !== undefined && (typeof signal.developmentId !== 'string' ||
        !/^[!-~]{1,256}$/.test(signal.developmentId))) ||
      signal.visible !== true || signal.historical !== false ||
      !Number.isSafeInteger(signal.at) || !Number.isSafeInteger(signal.expires) || !fresh()) return

  if (signal.kind === 'story') {
    if (typeof signal.slug !== 'string' || !entity.test(signal.slug)) return
  } else if (signal.kind !== 'activity' || signal.reviewed !== true ||
      !/^[a-zA-Z0-9_-]{1,180}$/.test(signal.id) ||
      (signal.mint !== undefined && (typeof signal.mint !== 'string' || !isAddress(signal.mint)))) return

  try {
    const current = await provider.current(id)
    if (!eligible(current, id, signal) || await provider.visible(signal) !== true) return
    if (await provider.claim(current, signal.developmentId ?? signal.id, signal.id) !== true) return

    // A claim may race a suppression, token rotation or opt-out. Keep the claim
    // on ambiguous failures so retrying cannot send the same alert twice.
    if (await provider.visible(signal) !== true) return
    const latest = await provider.current(id)
    if (!eligible(latest, id, signal) || latest.since !== current.since ||
        latest.token !== current.token || !fresh()) return
    const result = await provider.send(latest.token, signal.kind === 'story'
      ? { title: 'A story you follow has an update', data: { kind: 'story', slug: signal.slug } }
      : { title: 'New public market activity', data: {
          kind: 'activity', activityEventId: signal.id, ...(signal.mint ? { mint: signal.mint } : {}),
        } })
    if (result === 'invalid') await provider.revoke(latest)
    return result
  } catch {
    return 'delivery_unavailable'
  }
}
