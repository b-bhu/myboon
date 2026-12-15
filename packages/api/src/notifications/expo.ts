export type Outcome =
  | { state: 'ticket'; ticket: string }
  | { state: 'invalid' | 'retry' | 'failed' | 'unknown' | 'confirmed' }
type Result = { status?: string; id?: string; details?: { error?: string } }

function outcome(entry?: Result, receipt = false): Outcome {
  if (entry?.status === 'ok') {
    if (receipt) return { state: 'confirmed' }
    if (typeof entry.id === 'string' && entry.id) return { state: 'ticket', ticket: entry.id }
  }
  if (entry?.status !== 'error') return { state: 'unknown' }
  switch (entry.details?.error) {
    case 'DeviceNotRegistered': return { state: 'invalid' }
    case 'MessageRateExceeded': return { state: 'retry' }
    default: return { state: 'failed' }
  }
}

type Message = { title: string; body: string; data: Record<string, string>; expiration: number }
export function expoProvider(accessToken?: string, request = fetch) {
  function post(endpoint: string, body: unknown) {
    return request('https://exp.host/--/api/v2/push/' + endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
      headers: { 'content-type': 'application/json', accept: 'application/json',
        ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}) },
      body: JSON.stringify(body),
    })
  }
  return {
    async send(token: string, message: Message): Promise<Outcome> {
      try {
        const response = await post('send', [{ ...message, to: token, channelId: 'feed-alerts', sound: 'default' }])
        if (response.status === 429) return { state: 'retry' }
        // A timeout or an intermediary's 5xx is not proof of rejection.
        if (!response.ok) return { state: response.status >= 500 ? 'unknown' : 'failed' }
        const { data } = await response.json() as { data?: Result[] }
        return outcome(data?.[0])
      } catch { return { state: 'unknown' } }
    },
    async receipts(ids: string[]) {
      const outcomes = new Map<string, Outcome>()
      if (!ids.length) return outcomes
      try {
        const response = await post('getReceipts', { ids })
        if (!response.ok) return outcomes
        const { data } = await response.json() as { data?: Record<string, Result> }
        for (const id of ids) if (data?.[id]) outcomes.set(id, outcome(data[id], true))
      } catch { /* receipt lookups are safe to retry, sends are not */ }
      return outcomes
    },
  }
}
export type Provider = ReturnType<typeof expoProvider>
