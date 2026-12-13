import test from 'node:test'
import assert from 'node:assert/strict'
import { createNotificationRoutes, deliverSignal, type Registration, type Signal } from './routes.js'

const registration: Registration = {
  installation: 'example-installation', token: 'example-test-token', entities: ['bitcoin'], activity: false, stories: true, since: 100,
}

test('preferences require verified ownership and disabled delivery never accepts registration', async () => {
  const disabled = await createNotificationRoutes().request('/capabilities')
  assert.deepEqual(await disabled.json(), { delivery: false })
  let current: string | undefined
  const app = createNotificationRoutes({
    async owns(auth, id) { return auth === 'Bearer valid' && id === registration.installation },
    async put(body) { current = body.installation },
    async remove() { current = undefined },
  })
  const opts = {
    method: 'PUT', body: JSON.stringify(registration),
    headers: { 'content-type': 'application/json', authorization: 'Bearer valid' },
  }
  assert.equal((await createNotificationRoutes().request('/preferences', opts)).status, 503)
  assert.equal((await app.request('/preferences', { ...opts, headers: { authorization: 'Bearer other' } })).status, 401)
  assert.equal((await app.request('/preferences', { ...opts, body: '{}' })).status, 400)
  const result = await app.request('/preferences', opts)
  assert.deepEqual(await result.json(), { activity: false, stories: true, entities: ['bitcoin'] })
  assert.equal(current, registration.installation)
  for (let i=0; i<2; i++) assert.equal((await app.request('/preferences', { ...opts, method: 'DELETE' })).status, 204)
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
