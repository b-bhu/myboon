import test from 'node:test'
import assert from 'node:assert/strict'
import { createNotificationRoutes, deliverSignal, type DeliveryProvider, type Registration, type Signal } from './routes.js'

const key = 'a'.repeat(64)
const reads = { async read() { return null }, async history() { return [] } }

const registration: Registration = {
  installation: 'example-installation', token: 'example-test-token', entities: ['bitcoin'], activity: false, stories: true, since: 100,
}

test('preferences require verified ownership and disabled delivery never accepts registration', async () => {
  const disabled = await createNotificationRoutes().request('/capabilities')
  assert.deepEqual(await disabled.json(), { delivery: false })
  let current: string | undefined
  const app = createNotificationRoutes({
    ...reads,
    async authenticate(auth, installation) { return auth === 'Bearer valid' ? { installation, owner: 'test', keyHash: 'hash' } : null },
    async put(_, { installation, token, ...prefs }) { current = installation; return prefs },
    async remove() { current = undefined; return true },
  })
  const { since, ...request } = registration
  const opts = {
    method: 'PUT', body: JSON.stringify(request),
    headers: { 'x-installation-key': key, 'content-type': 'application/json', authorization: 'Bearer valid' },
  }
  assert.equal((await createNotificationRoutes().request('/preferences', opts)).status, 503)
  assert.equal((await app.request('/preferences', { ...opts, headers: { 'x-installation-key': key, authorization: 'Bearer other' } })).status, 401)
  assert.equal((await app.request('/preferences', { ...opts, body: '{}' })).status, 400)
  const result = await app.request('/preferences', opts)
  assert.deepEqual(await result.json(), { activity: false, stories: true, entities: ['bitcoin'] })
  assert.equal(current, registration.installation)
  for (let i=0; i<2; i++) assert.equal((await app.request('/preferences', { ...opts, method: 'DELETE', body: JSON.stringify({ installation: request.installation }) })).status, 204)
  assert.equal(current, undefined)
})

test('public delivery checks current opt-in, historical review, expiry, linked evidence and invalid token revocation', async () => {
  let enabled = true, sends = 0
  const claims = new Set<string>()
  const provider = {
    async current() { return enabled ? registration : null },
    async claim(_: Registration, id: string) {
      if (claims.has(id)) return false
      claims.add(id)
      return true
    },
    async visible(signal: Signal) { return signal.id !== 'hidden' },
    async send() { sends++; return sends === 2 ? 'invalid' as const : 'sent' as const },
    async revoke() { enabled = false },
  }
  const signal: Signal = { kind: 'story', slug: 'bitcoin', at: 110, expires: 200, visible: true, historical: false, id: 'public' }
  const emit = (input: Signal) => deliverSignal(registration.installation, input, provider, 150)
  for (const patch of [{ visible: false }, { id: 'hidden' }, { historical: true }, { at: 99 }, { expires: 148 }, { slug: 'solana' }])
    await emit({ ...signal, ...patch })
  assert.equal(sends, 0)
  await emit(signal)
  await emit(signal)
  await emit({ ...signal, id: 'linked', developmentId: signal.id })
  assert.equal(sends, 1)
  await emit({ ...signal, id: 'invalid' })
  assert.equal(enabled, false)
  await emit({ ...signal, id: 'after-revocation' })
  assert.equal(sends, 2)
})

test('controlled registration, linked delivery, revocation and device changes', async () => {
  const { since, ...request } = registration
  const { installation, token } = request
  const rotated = 'replacement-test-token'
  let active: Registration | undefined
  let clock = since
  let unavailable = false
  const app = createNotificationRoutes({
    ...reads,
    async authenticate(auth, installation) { return auth === 'Bearer test' ? { installation, owner: 'test', keyHash: 'hash' } : null },
    async put(_, body) {
      if (body.token !== token && body.token !== rotated) return null
      if (unavailable) throw new Error(body.token)
      active = { ...body, since: clock }
      const { token: value, installation: id, ...prefs } = body
      return prefs
    },
    async remove() { active = undefined; return true },
  })
  const update = (body: object, method = 'PUT') => app.request('/preferences', {
    method, body: JSON.stringify(body), headers: { 'x-installation-key': key, authorization: 'Bearer test' },
  })
  const claims = new Set<string>()
  const messages: unknown[] = []
  let afterClaim = () => {}
  let visible = true
  let response: 'invalid' | 'sent' = 'sent'
  const source: DeliveryProvider = {
    async current(id) { return active?.installation === id ? active : null },
    async visible() { return visible },
    async claim(record, key, signalId) {
      if (record !== active || claims.has(key) || claims.has(signalId)) return false
      claims.add(key)
      claims.add(signalId)
      afterClaim()
      return true
    },
    async send(value, message) {
      messages.push(message)
      if (unavailable) throw new Error(value)
      return response
    },
    async revoke(record) { if (active === record) active = undefined },
  }
  const story: Signal = {
    id: 'post', kind: 'story', slug: 'bitcoin', at: 120, expires: 200,
    historical: false, visible: true, developmentId: 'shared',
  }
  const mint = 'So11111111111111111111111111111111111111112'
  const event: Signal = {
    id: 'event-1', kind: 'activity', reviewed: true, mint, at: 125, expires: 200,
    historical: false, visible: true, developmentId: 'shared',
  }
  const emit = (signal: Signal) => deliverSignal(installation, signal, source, 150)
  for (const patch of [{ since }, { token: token + '\0' }, { entities: ['bitcoin-'] },
    { stories: false }, { activity: 'true' }, { entities: Array(101).fill('bitcoin') }]) {
    assert.equal((await update({ ...request, ...patch })).status, 400)
  }
  assert.equal((await update({ ...request, token: 'x'.repeat(30000) })).status, 413)
  assert.equal((await update({ ...request, token: 'unverified-test-token' })).status, 401)
  unavailable = true
  const error = await update(request)
  assert.equal(error.status, 503)
  assert.deepEqual(await error.json(), { error: 'delivery_unavailable' })
  await emit(story)
  assert.equal(messages.length, 0)
  unavailable = false
  assert.equal((await update(request)).status, 200)
  await emit(event) // Activity off
  const both = { ...request, activity: true }
  assert.equal((await update(both)).status, 200)
  for (const patch of [{ reviewed: false }, { historical: true }, { expires: 150 },
    { at: 151 }, { at: since }, { id: 'other/event' }, { mint: 'invalid' }]) {
    await emit({ ...event, ...patch })
  }
  assert.equal(claims.size, 0)
  await Promise.all([emit(story), emit(event), emit(story)])
  await emit({ ...event, developmentId: 'next' })
  await emit({ ...event, developmentId: 'relinked' })
  await emit({ ...event, developmentId: 'macro', id: 'macro-2', mint: undefined })
  assert.deepEqual(messages, [
    { title: 'A story you follow has an update', data: { kind: 'story', slug: 'bitcoin' } },
    { title: 'New public market activity', data: { kind: 'activity', activityEventId: event.id, mint } },
    { title: 'New public market activity', data: { kind: 'activity', activityEventId: 'macro-2' } },
  ])

  afterClaim = () => { visible = false }
  await emit({ ...event, id: 'suppressed', developmentId: undefined })
  visible = true
  afterClaim = () => { active = undefined }
  await emit({ ...event, id: 'revoked', developmentId: undefined })
  afterClaim = () => {}
  clock = 130
  assert.equal((await update({ ...both, token: rotated })).status, 200)
  await emit({ ...event, id: 'old-device', developmentId: undefined })
  assert.equal(messages.length, 3)
  const retry = { ...event, at: 140, id: 'uncertain', developmentId: undefined }
  unavailable = true
  assert.equal(await emit(retry), 'delivery_unavailable')
  unavailable = false
  await emit(retry)
  assert.equal(messages.length, 4)
  assert.equal((await update({ installation }, 'DELETE')).status, 204)
  await emit({ ...retry, id: 'opted-out', developmentId: undefined })
  assert.equal(messages.length, 4)
  assert.equal((await update(both)).status, 200)
  response = 'invalid'
  assert.equal(await emit({ ...retry, id: 'invalid', developmentId: undefined }), 'invalid')
  assert.equal(await source.current(installation), null)
  await emit({ ...retry, id: 'disabled', developmentId: undefined })
  assert.equal(messages.length, 5)
})
