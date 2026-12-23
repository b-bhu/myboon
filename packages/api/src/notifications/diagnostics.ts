import { setTimeout as delay } from 'node:timers/promises'
import type { Pool } from 'pg'

type Stage = 'connect' | 'cleanup' | 'receipts' | 'preferences' | 'sources' | 'plan' | 'claim' | 'dispatch' | 'shutdown'

class PassFailure extends Error {
  constructor(readonly stage: Stage, cause: unknown) {
    super('Notification pass failed', { cause })
  }
}

export async function atStage<T>(stage: Stage, work: () => Promise<T>): Promise<T> {
  try { return await work() }
  catch (error) { throw new PassFailure(stage, error) }
}

// Never serialize upstream errors. Even their messages can contain credentials or payloads.
function classify(error: unknown) {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  if (code === 'ETIMEDOUT' || (error instanceof Error && [
    'timeout exceeded when trying to connect',
    'Connection terminated due to connection timeout',
  ].includes(error.message))) return { code: 'ETIMEDOUT', message: 'Connection timed out' }
  if (typeof code === 'string') {
    if (['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE'].includes(code))
      return { code, message: 'Network error' }
    if (/^[0-9A-Z]{5}$/.test(code) && /[0-9]/.test(code)) return { code, message: 'Database error' }
  }
  if (error instanceof Error && error.message === 'Missing notification configuration')
    return { code: 'CONFIG', message: 'Missing notification configuration' }
  return { code: 'UNKNOWN', message: 'Unclassified worker error' }
}

export function failureDetails(error: unknown) {
  return error instanceof PassFailure
    ? { stage: error.stage, ...classify(error.cause) }
    : { stage: 'startup', ...classify(error) }
}

// Only retry acquisition of the first client. Never repeat a query or a send.
export function initialClient(pool: Pool, warn = console.warn) {
  return atStage('connect', async () => {
    try { return await pool.connect() }
    catch (error) {
      const info = classify(error)
      if (info.code !== 'ETIMEDOUT') throw error
      warn('[notifications] retrying connection', { stage: 'connect', ...info })
      await delay(250)
      const client = await pool.connect()
      console.info('[notifications] connection recovered', { stage: 'connect', code: info.code, outcome: 'recovered' })
      return client
    }
  })
}
