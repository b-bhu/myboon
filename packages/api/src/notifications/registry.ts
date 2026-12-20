import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import pg from 'pg'
import type { AlertPreferences } from '@myboon/shared/notifications'
import type { ApiConfig } from '../bootstrap/config.js'
import type { Registry } from './routes.js'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const expoToken = /^(?:ExponentPushToken|ExpoPushToken)\[[a-zA-Z0-9_-]{16,256}\]$/

export function encryptNotificationToken(token: string, key: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv)
  return Buffer.concat([iv, cipher.update(token), cipher.final(), cipher.getAuthTag()]).toString('base64url')
}

export function decryptNotificationToken(ciphertext: string, key: string) {
  const bytes = Buffer.from(ciphertext, 'base64url')
  const cipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), bytes.subarray(0, 12))
  cipher.setAuthTag(bytes.subarray(-16))
  return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString()
}

export function createNotificationPool(databaseUrl: string, caFile?: string) {
  const url = new URL(databaseUrl)
  for (const name of [...url.searchParams.keys()]) if (/^ssl/i.test(name)) url.searchParams.delete(name)
  const ssl = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ? false : {
    rejectUnauthorized: true,
    ca: readFileSync(caFile || new URL('../../certs/supabase-prod-ca-2021.crt', import.meta.url), 'utf8'),
  }
  const pool = new pg.Pool({ connectionString: url.toString(), ssl, max: 4, connectionTimeoutMillis: 5000 })
  pool.on('error', () => console.error('[notifications] idle database connection error'))
  return pool
}

export async function verifyPrivy(jwt: string, appId: string, keys: JWTVerifyGetKey) {
  try {
    const { payload } = await jwtVerify(jwt, keys, {
      algorithms: ['ES256'], issuer: 'privy.io', audience: appId,
      requiredClaims: ['sub', 'exp', 'iat', 'sid'],
    })
    if (payload.aud !== appId || typeof payload.sid !== 'string' || !payload.sid ||
        typeof payload.sub !== 'string' || !/^did:privy:[a-zA-Z0-9_-]+$/.test(payload.sub) ||
        payload.iat! > Date.now() / 1000 + 30) return null
    return payload.sub
  } catch { return null }
}

async function sendChallenge(token: string, installation: string, challenge: string, access?: string) {
  const res = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/json', ...(access ? { Authorization: 'Bearer ' + access } : {}) },
    body: JSON.stringify([{ to: token, ttl: 300, _contentAvailable: true,
      data: { kind: 'verification', installation, challenge } }]),
  })
  if (!res.ok || (await res.json() as { data?: { status: string }[] }).data?.[0]?.status !== 'ok')
    throw new Error('verification unavailable')
}

// Serialize even when no device exists yet. The row lock also protects worker-side disarms.
async function locked<T>(pool: pg.Pool, installation: string, fn: (db: pg.PoolClient) => Promise<T>) {
  const db = await pool.connect()
  try {
    await db.query('begin')
    await db.query("set local statement_timeout = '5s'")
    await db.query("set local lock_timeout = '3s'")
    await db.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [installation])
    const result = await fn(db)
    await db.query('commit')
    return result
  } catch (e) {
    await db.query('rollback')
    throw e
  } finally { db.release() }
}

type RegistryConfig = Pick<ApiConfig,
  'notificationDatabaseUrl' | 'notificationCaFile' | 'notificationTokenKey' | 'privyAppId' | 'expoAccessToken'>

export function notificationRegistry(
  config: RegistryConfig,
  dependencies = { createNotificationPool, sendChallenge },
): Registry | undefined {
  const { notificationDatabaseUrl: url, notificationTokenKey: secret, privyAppId: appId } = config
  if (!url) return
  let pool: pg.Pool
  try {
    pool = dependencies.createNotificationPool(url, config.notificationCaFile)
  } catch {
    // Do not let a bad optional database URL or CA crash unrelated API routes.
    console.error('[notifications] invalid database configuration')
    return
  }
  const keys = appId && createRemoteJWKSet(new URL('https://api.privy.io/v1/apps/' + encodeURIComponent(appId) + '/jwks.json'))
  const available = !!keys && !!secret && /^[0-9a-f]{64}$/i.test(secret)

  return {
    available,
    async authenticate(auth, installation, key) {
      const owner = appId && keys && await verifyPrivy(auth.slice(7), appId, keys)
      return owner ? { owner: hash(owner), installation, keyHash: hash(key) } : null
    },
    async read({ installation, owner, keyHash }) {
      const { rows } = await pool.query(`select preferences from atlas.notification_devices
        where installation=$1 and owner_id=$2 and key_hash=$3`, [installation, owner, keyHash])
      return rows[0]?.preferences ?? null
    },
    async history({ installation, owner, keyHash }) {
      const { rows } = await pool.query(`select d.id, d.title, d.body, d.data,
        floor(extract(epoch from d.accepted_at)*1000)::float8 as at
        from atlas.notification_deliveries d join atlas.notification_devices device using (installation, owner_id)
        where d.installation=$1 and d.owner_id=$2 and device.key_hash=$3
          and d.accepted_at is not null and not d.hidden
          and (d.data->>'kind' <> 'latest' or exists (
            select 1 from atlas.notification_candidates c where c.update_id::text=d.data->>'updateId'))
        order by d.accepted_at desc, d.id desc limit 100`, [installation, owner, keyHash])
      return rows
    },
    async remove(installation, key) {
      return locked(pool, installation, async db => {
        const args = [installation, hash(key)]
        const device = await db.query('select key_hash from atlas.notification_devices where installation=$1 for update', [installation])
        if (device.rows.length && device.rows[0].key_hash !== args[1]) return false
        await db.query('delete from atlas.notification_challenges where installation=$1 and key_hash=$2', args)
        await db.query('delete from atlas.notification_devices where installation=$1 and key_hash=$2', args)
        return true
      })
    },
    async put({ installation, owner, keyHash }, { installation: target, token, ...prefs }, challenge) {
      if (!available || !secret || target !== installation || !expoToken.test(token)) return null
      const tokenHash = hash(token)
      const proof = randomBytes(32).toString('hex')
      const args = [installation, owner, keyHash, tokenHash]
      const result = await locked<AlertPreferences | 'challenge' | 'limited' | null>(pool, installation, async db => {
        const { rows: [current] } = await db.query(`select * from atlas.notification_devices
          where installation=$1 for update`, [installation])
        if (current && (current.owner_id !== owner || current.key_hash !== keyHash)) return null
        const changed = current?.token_hash !== tokenHash
        // A restored app can lose its installation secret but keep its Expo token.
        // Only a new installation of the same account can recover this binding.
        // Avoid locking two devices during ordinary token rotation.
        const bound = changed ? (await db.query(`
          select installation, owner_id, key_hash, preferences, extract(epoch from since)::text as revision
          from atlas.notification_devices where token_hash=$1${current ? '' : ' for update'}`,
          [tokenHash])).rows[0] : undefined
        if (bound && (current || bound.owner_id !== owner)) return null
        // Bind recovery to the original consent too. Opt-out, rotation or a preference
        // change between issuing and consuming the challenge invalidates that proof.
        const proofHash = (code: string) => bound
          ? hash(JSON.stringify([code, bound.installation, bound.key_hash, bound.revision]))
          : hash(code)
        if (changed && !challenge) {
          await db.query('select pg_advisory_xact_lock(hashtextextended($1, 1))', [owner])
          await db.query(`delete from atlas.notification_challenges where issued_at <= now() - interval '5 minutes'`)
          const issued = await db.query(`insert into atlas.notification_challenges
            (installation,owner_id,key_hash,token_hash,challenge_hash)
            select $1,$2,$3,$4,$5 where not exists (
              select 1 from atlas.notification_challenges where owner_id=$2 and issued_at > now()-interval '30 seconds')
            on conflict (installation) do update set token_hash=$4, challenge_hash=$5, issued_at=clock_timestamp()
                where notification_challenges.owner_id=$2 and notification_challenges.key_hash=$3`, [...args, proofHash(proof)])
          return issued.rowCount ? 'challenge' : 'limited'
        }
        if (changed) {
          const consumed = await db.query(`delete from atlas.notification_challenges
            where installation=$1 and owner_id=$2 and key_hash=$3 and token_hash=$4
              and challenge_hash=$5 and issued_at > clock_timestamp()-interval '5 minutes'`, [...args, proofHash(challenge!)])
          if (!consumed.rowCount) return null
        } else {
          await db.query('delete from atlas.notification_challenges where installation=$1', [installation])
        }
        const previous: AlertPreferences | undefined = (current ?? bound)?.preferences
        if (prefs.rules) prefs.rules = prefs.rules.map(rule =>
          previous?.rules?.some(r => r.id === rule.id && !r.armed) ? { ...rule, armed: false } : rule)
        if (bound) {
          await db.query('delete from atlas.notification_challenges where installation=$1', [bound.installation])
          await db.query(`update atlas.notification_devices set installation=$1, key_hash=$3,
            preferences=$5, since=clock_timestamp() where owner_id=$2 and token_hash=$4`, [...args, prefs])
          return prefs
        }
        await db.query(`insert into atlas.notification_devices as device
          (installation,owner_id,key_hash,token_hash,token,preferences)
          values ($1,$2,$3,$4,$5,$6)
          on conflict (installation) do update set token_hash=$4, token=$5, preferences=$6, since=clock_timestamp()
            where device.token_hash <> $4 or device.preferences <> $6::jsonb`,
          [...args, changed ? encryptNotificationToken(token, secret) : current.token, prefs])
        return prefs
      }).catch(e => {
        if (e.code === '23505') return null // concurrent token claim
        throw e
      })
      if (result === 'challenge') await dependencies.sendChallenge(token, installation, proof, config.expoAccessToken)
      return result
    },
  }
}
