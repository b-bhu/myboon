import 'dotenv/config'
import { monitor } from './monitor.js'
import { atStage, failureDetails } from './diagnostics.js'
import { createCoingeckoClient } from '../coingecko/client.js'
import { createNotificationPool } from './registry.js'
import { expoProvider } from './expo.js'
import { activitySource, runPass } from './worker.js'

async function run(env: NodeJS.ProcessEnv) {
  const url = env.NOTIFICATIONS_DATABASE_URL
  const tokenKey = env.NOTIFICATIONS_TOKEN_KEY
  if (!url || !tokenKey || !/^[0-9a-f]{64}$/i.test(tokenKey)) throw new Error('Missing notification configuration')
  const pool = createNotificationPool(url, env.NOTIFICATIONS_CA_FILE)
  try {
    const summary = await runPass({
      pool, tokenKey, provider: expoProvider(env.EXPO_ACCESS_TOKEN),
      activity: env.NOTIFICATIONS_ACTIVITY_ENABLED === 'true' ? activitySource(Number(env.PORT || 3000)) : undefined,
      client: createCoingeckoClient({ apiKey: env.COINGECKO_API_KEY,
        apiBase: env.COINGECKO_API_BASE || 'https://pro-api.coingecko.com/api/v3', rpm: 1 }),
    })
    console.info('[notifications]', summary)
  } finally { await atStage('shutdown', () => pool.end()) }
}
async function scheduled(env: NodeJS.ProcessEnv) {
  if (env.NOTIFICATIONS_ENABLED !== 'true' || env.NOTIFICATIONS_WORKER_ENABLED !== 'true') return
  let failure
  try { await run(env) }
  catch (error) {
    failure = failureDetails(error)
    console.error('[notifications] pass failed', JSON.stringify(failure))
    process.exitCode = 1
  }
  // Monitoring must never change the completed pass outcome.
  try { await monitor(env, failure) }
  catch { console.error('[notifications] monitor state unavailable') }
}
void scheduled(process.env)
