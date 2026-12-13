import { Hono } from 'hono'
import type { AlertPreferences, PreferenceRequest } from '@myboon/shared/notifications'

export type Registration = PreferenceRequest & { since: number }
export type Signal = {
  id: string; developmentId?: string; at: number; expires: number
  visible: boolean; historical: boolean
} & ({ kind: 'story'; slug: string } | { kind: 'activity'; mint: string; reviewed: boolean })

// Ownership and token verification are provided by the approved installation
// service. There is intentionally no unauthenticated registration fallback.
export interface Registry {
  owns(authorization: string, installation: string, token?: string): Promise<boolean>
  put(request: PreferenceRequest): Promise<void>
  remove(installation: string): Promise<void>
}

const entity = /^[a-z0-9][a-z0-9-]{0,127}$/
const installation = /^[a-zA-Z0-9_-]{16,128}$/
function preferences(body: PreferenceRequest): AlertPreferences | null {
  if (typeof body.token !== 'string' || !/^\S{16,4096}$/.test(body.token) ||
      typeof body.activity !== 'boolean' || typeof body.stories !== 'boolean' ||
      !Array.isArray(body.entities) || body.entities.length > 100 ||
      body.entities.some(value => typeof value !== 'string' || !entity.test(value)) ||
      body.stories !== (body.entities.length > 0) || !(body.activity || body.stories)) return null
  return { activity: body.activity, stories: body.stories, entities: [...new Set(body.entities)] }
}

export function createNotificationRoutes(registry?: Registry) {
  const app = new Hono()
  app.get('/capabilities', c => c.json({ delivery: !!registry }))
  app.on(['PUT', 'DELETE'], '/preferences', async c => {
    const auth = c.req.header('authorization')
    if (!auth || !/^Bearer \S+$/.test(auth)) return c.json({ error: 'unauthorized' }, 401)
    const body = await c.req.json<PreferenceRequest>().catch(() => null)
    if (!body || typeof body.installation !== 'string' || !installation.test(body.installation))
      return c.json({ error: 'invalid_preference' }, 400)
    const deleting = c.req.method === 'DELETE'
    const accepted = deleting ? null : preferences(body)
    if (!deleting && !accepted) return c.json({ error: 'invalid_preference' }, 400)
    if (!registry) return c.json({ error: 'delivery_unavailable' }, 503)
    try {
      if (!await registry.owns(auth, body.installation, deleting ? undefined : body.token))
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

export async function deliverSignal(id: string, signal: Signal, provider: {
  current: (id: string) => Promise<Registration | null>
  // Claims must be atomic and conditional on this still being the current opt-in.
  claim: (registration: Registration, key: string) => Promise<boolean>
  visible: (signal: Signal) => Promise<boolean>
  send: (token: string, message: { title: string; data: Record<string, string> }) => Promise<'sent' | 'invalid'>
  revoke: (registration: Registration) => Promise<void>
}, now = Date.now()) {
  if (!signal.id || !signal.visible || signal.historical || !(signal.at <= now && now < signal.expires)) return
  const current = await provider.current(id)
  if (!current || current.installation !== id || !(signal.at > current.since)) return
  if (signal.kind === 'story') {
    if (!current.stories || !entity.test(signal.slug) || !current.entities.includes(signal.slug)) return
  } else if (!current.activity || !signal.reviewed || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(signal.mint)) return
  if (!await provider.visible(signal) || !await provider.claim(current, signal.developmentId || signal.id)) return
  const result = await provider.send(current.token, signal.kind === 'story'
    ? { title: 'A story you follow has an update', data: { kind: 'story', slug: signal.slug } }
    : { title: 'New public market activity', data: { kind: 'activity', mint: signal.mint } })
  if (result === 'invalid') await provider.revoke(current)
}
