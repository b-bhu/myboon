import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { generateKeyPair, SignJWT } from 'jose'
import type { Pool } from 'pg'
import { decryptNotificationToken, notificationRegistry, verifyPrivy } from './registry.js'
import { createNotificationRoutes, type Registry } from './routes.js'

const key = '12'.repeat(32)
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const identity = { installation: 'myboon-test-installation', owner: 'user', keyHash: hash(key) }
const rule = { id: '2d5c043a-6652-4449-bc45-293683aaf62b', asset: 'SOL', direction: 'above', usd: 2, armed: true } as const
const prefs = { activity: false, stories: false, entities: [], rules: [rule], timezone: 'Asia/Kolkata' }
const request = { installation: identity.installation, token: 'ExpoPushToken[abcdefghijklmnopqrstuvwxyz]', ...prefs }

test('Privy sessions require an app-specific signed access token and current expiry', async () => {
  const { privateKey, publicKey } = await generateKeyPair('ES256')
  const other = await generateKeyPair('ES256')
  const sign = (ttl: number, sid?: string) => new SignJWT({ sid })
    .setProtectedHeader({ alg: 'ES256' }).setIssuedAt().setAudience('app').setIssuer('privy.io')
    .setExpirationTime(Math.floor(Date.now()/1000) + ttl).setSubject('did:privy:user').sign(privateKey)
  const jwt = await sign(60, 'session')
  assert.equal(await verifyPrivy(jwt, 'app', async () => publicKey), 'did:privy:user')
  assert.equal(await verifyPrivy(jwt, 'other', async () => publicKey), null)
  assert.equal(await verifyPrivy(jwt, 'app', async () => other.publicKey), null)
  assert.equal(await verifyPrivy(await sign(-10, 'session'), 'app', async () => publicKey), null)
  assert.equal(await verifyPrivy(await sign(60), 'app', async () => publicKey), null)
})

function registrationFixture() {
  let code = '', challenge: string[] | undefined
  let current: Record<string, unknown> | undefined
  const db = {
    release() {},
    async query(sql: string, args: string[]) {
      if (sql.startsWith('select * from')) return { rows: current?.installation === args[0] ? [current] : [] }
      if (sql.includes('from atlas.notification_devices where token_hash=$1'))
        return { rows: current?.token_hash === args[0] ? [current] : [] }
      if (sql.startsWith('insert into atlas.notification_challenges')) challenge = args
      if (sql.startsWith('delete from atlas.notification_challenges') && sql.includes('challenge_hash')) {
        if (!challenge || !challenge.every((value, i) => args[i] === value)) return { rowCount: 0 }
        challenge = undefined
      }
      if (sql.startsWith('insert into atlas.notification_devices')) {
        current = { installation: args[0], owner_id: args[1], key_hash: args[2], token_hash: args[3], token: args[4], preferences: args[5] }
      }
      if (sql.startsWith('update atlas.notification_devices')) {
        assert.equal(current?.owner_id, args[1])
        assert.equal(current?.token_hash, args[3])
        current = { ...current, installation: args[0], key_hash: args[2], preferences: args[4] }
      }
      return { rowCount: 1 }
    },
  }
  const service = notificationRegistry({
    notificationDatabaseUrl: 'test', notificationTokenKey: key, privyAppId: 'test',
  }, {
    createNotificationPool: () => ({ connect: async () => db }) as unknown as Pool,
    async sendChallenge(_token, _id, proof) { code = proof },
  })!
  return { service, state: () => ({ current, code, challenge }) }
}

test('challenge proof is bound to installation, owner, secret and token before registration', async () => {
  const { service, state } = registrationFixture()
  assert.equal(await service.put(identity, { ...request, token: 'unknown_push_service' }), null)
  assert.equal(await service.put(identity, request), 'challenge')
  const { code, current, challenge } = state()
  assert.ok(code && !current)
  assert.deepEqual(challenge, [identity.installation, identity.owner, identity.keyHash, hash(request.token), hash(code)])
  assert.equal(await service.put({ ...identity, owner: 'other' }, request, code), null)
  assert.equal(await service.put({ ...identity, keyHash: 'other' }, request, code), null)
  assert.equal(await service.put(identity, request, key), null)
  assert.deepEqual(await service.put(identity, request, code), prefs)
  const encrypted = state().current?.token
  assert.ok(typeof encrypted === 'string')
  assert.notEqual(encrypted, request.token)
  assert.equal(decryptNotificationToken(encrypted, key), request.token)
  assert.throws(() => decryptNotificationToken(encrypted, '23'.repeat(32)))
  assert.equal(await service.put({ ...identity, owner: 'other' }, request), null)
  assert.equal(await service.put({ ...identity, keyHash: 'other' }, request), null)
  const disarmed = { ...request, rules: [{ ...rule, armed: false }] }
  await service.put(identity, disarmed)
  assert.deepEqual(await service.put(identity, structuredClone(request)), { ...prefs, rules: disarmed.rules })
  assert.equal(await service.put(identity, { ...request, token: request.token.replace('abc','xyz') }), 'challenge')
})

test('only fresh device proof can move an existing token to a new installation of the same owner', async () => {
  const { service, state } = registrationFixture()
  const disarmed = { ...request, rules: [{ ...rule, armed: false }] }
  assert.equal(await service.put(identity, disarmed), 'challenge')
  const firstCode = state().code
  await service.put(identity, disarmed, firstCode)
  const restored = { ...identity, installation: 'restored-installation', keyHash: hash('new secret') }
  const retry = () => ({ ...structuredClone(request), installation: restored.installation })
  const before = state().current
  assert.ok(before)
  assert.equal(await service.put({ ...restored, owner: 'other' }, retry()), null)
  assert.equal(await service.put(restored, retry()), 'challenge')
  const { code } = state()
  assert.notEqual(code, firstCode)
  assert.equal(await service.put(restored, retry(), firstCode), null)
  assert.equal(await service.put({ ...restored, keyHash: 'wrong' }, retry(), code), null)
  assert.equal(await service.put({ ...restored, owner: 'other' }, retry(), code), null)
  assert.equal(state().current, before)
  before.revision = 'changed'
  assert.equal(await service.put(restored, retry(), code), null)
  delete before.revision
  assert.deepEqual(await service.put(restored, retry(), code), { ...prefs, rules: disarmed.rules })
  assert.equal(state().current?.installation, restored.installation)
  assert.equal(state().current?.token, before.token)
  assert.equal(await service.put(identity, request, code), null)
  assert.equal(await service.put({ ...restored, keyHash: identity.keyHash }, retry()), null)
  assert.deepEqual(await service.put(restored, retry()), { ...prefs, rules: disarmed.rules })
})

test('strict API validates preferences, protects reads and permits proof-only opt-out when paused', async () => {
  const registry: Registry = {
    async authenticate() { return identity },
    async put(_, __, code) { return code === key ? prefs : 'challenge' },
    async read() { return prefs },
    async history() { return [] },
    async remove(id, secret) { return id === identity.installation && secret === key },
  }
  const app = createNotificationRoutes(registry)
  const headers = { authorization: 'Bearer token', 'x-installation-key': key }
  const put = (patch: object) => ({ method: 'PUT', headers, body: JSON.stringify({ ...request, ...patch }) })
  const query = '?installation=' + request.installation
  for (const patch of [{ timezone: 'nonsense' }, { rules: [rule,rule] }, { prices: 'true' },
    { rules: [{ ...rule, usd: 0 }] }, { rules: [{ ...rule, extra: true }] }, { owner: 'other' }])
    assert.equal((await app.request('/preferences', put(patch))).status, 400)
  assert.equal((await app.request('/preferences', put({}))).status, 202)
  const confirmed = await app.request('/preferences', { ...put({}), headers: { ...headers, 'x-notification-challenge': key } })
  assert.deepEqual(await confirmed.json(), prefs)
  assert.equal((await app.request('/preferences'+query, { headers: { authorization: headers.authorization } })).status, 401)
  assert.deepEqual(await (await app.request('/preferences'+query, { headers })).json(), prefs)
  assert.deepEqual(await (await app.request('/history'+query, { headers })).json(), { items: [] })
  const paused = createNotificationRoutes(registry, false)
  assert.equal((await paused.request('/preferences', put({}))).status, 503)
  const remove = (proof: string) => paused.request('/preferences', {
    method: 'DELETE', headers: { 'x-installation-key': proof }, body: JSON.stringify({ installation: request.installation }),
  })
  assert.equal((await remove('00'.repeat(32))).status, 401)
  assert.equal((await remove(key)).status, 204)
})
