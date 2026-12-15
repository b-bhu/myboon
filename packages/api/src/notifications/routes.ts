import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { isAddress } from '@solana/kit'
import type { AlertPreferences, PreferenceRequest } from '@myboon/shared/notifications'

export type Registration = PreferenceRequest & { since: number }
export type Signal = {
  id: string; developmentId?: string; at: number; expires: number
  visible: boolean; historical: boolean
} & ({ kind: 'story'; slug: string } | { kind: 'activity'; mint?: string; reviewed: boolean })

// Ownership and token verification are provided by the approved installation
// service. There is intentionally no unauthenticated registration fallback.
export interface Registry {
  owns(authorization: string, installation: string, token?: string): Promise<boolean>
  // Persist only verified registrations. Replace superseded token bindings atomically.
  // Advance server-owned since on new consent or device changes, never on a replay.
  put(request: PreferenceRequest): Promise<void>
  remove(installation: string): Promise<void>
}

const entity = /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/
const installation = /^[a-zA-Z0-9_-]{16,128}$/
function preferences(body: PreferenceRequest): AlertPreferences | null {
  if (typeof body.token !== 'string' || !/^[!-~]{16,4096}$/.test(body.token) ||
      typeof body.activity !== 'boolean' || typeof body.stories !== 'boolean' ||
      !Array.isArray(body.entities) || body.entities.length > 100 ||
      body.entities.some(value => typeof value !== 'string' || !entity.test(value)) ||
      body.stories !== (body.entities.length > 0) || !(body.activity || body.stories)) return null
  return { activity: body.activity, stories: body.stories, entities: [...new Set(body.entities)] }
}

export function createNotificationRoutes(registry?: Registry) {
  const app = new Hono()
  app.get('/capabilities', c => c.json({ delivery: !!registry }))
  app.use('/preferences', bodyLimit({ maxSize: 24 * 1024, onError: c => c.json({ error: 'invalid_preference' }, 413) }))
  app.on(['PUT', 'DELETE'], '/preferences', async c => {
    const auth = c.req.header('authorization')
    if (!auth || auth.length > 8192 || !/^Bearer \S+$/.test(auth)) return c.json({ error: 'unauthorized' }, 401)
    const body = await c.req.json<PreferenceRequest>().catch(() => null)
    if (!body || typeof body.installation !== 'string' || !installation.test(body.installation))
      return c.json({ error: 'invalid_preference' }, 400)
    const deleting = c.req.method === 'DELETE'
    const allowed = deleting ? ['installation'] : ['installation', 'token', 'activity', 'stories', 'entities']
    if (Object.keys(body).some(key => !allowed.includes(key))) return c.json({ error: 'invalid_preference' }, 400)
    const accepted = deleting ? null : preferences(body)
    if (!deleting && !accepted) return c.json({ error: 'invalid_preference' }, 400)
    if (!registry) return c.json({ error: 'delivery_unavailable' }, 503)
    try {
      if (await registry.owns(auth, body.installation, deleting ? undefined : body.token) !== true)
        return c.json({ error: 'unauthorized' }, 401)
      if (!accepted) {
        await registry.remove(body.installation)
        return c.body(null, 204)
      }
      await registry.put({ ...accepted, installation: body.installation, token: body.token })
      return c.json(accepted)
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

function eligible(current: Registration | null, id: string, signal: Signal): current is Registration {
  if (!current || current.installation !== id || !preferences(current) ||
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
