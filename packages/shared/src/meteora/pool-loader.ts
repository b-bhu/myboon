export interface MeteoraPoolLoader<T> {
  get(poolAddress: string): Promise<T>
  getFresh(poolAddress: string): Promise<T>
  clear(): void
}

/**
 * Cache completed pool loads, while sharing concurrent fresh loads. A fresh
 * request never reuses a completed cached value, and a failed fresh request
 * does not leave stale state behind.
 */
export function createMeteoraPoolLoader<T>(
  load: (poolAddress: string) => Promise<T>,
): MeteoraPoolLoader<T> {
  const cached = new Map<string, { value: Promise<T>; expires: number }>()
  const pending = new Map<string, { request: Promise<T>; fresh: boolean }>()

  function start(poolAddress: string, fresh: boolean): Promise<T> {
    const existing = pending.get(poolAddress)
    if (existing && (!fresh || existing.fresh)) return existing.request
    cached.delete(poolAddress)
    const request = Promise.resolve().then(() => load(poolAddress)).then(value => {
      if (pending.get(poolAddress)?.request === request) {
        // SDK objects retain account data and a connection.
        if (cached.size >= 32) cached.delete(cached.keys().next().value!)
        cached.set(poolAddress, { value: Promise.resolve(value), expires: Date.now() + 20_000 })
      }
      return value
    }).finally(() => {
      if (pending.get(poolAddress)?.request === request) pending.delete(poolAddress)
    })
    pending.set(poolAddress, { request, fresh })
    return request
  }

  return {
    get(poolAddress) {
      const entry = cached.get(poolAddress)
      return entry && entry.expires > Date.now() ? entry.value : start(poolAddress, false)
    },
    getFresh: poolAddress => start(poolAddress, true),
    clear() {
      cached.clear()
      pending.clear()
    },
  }
}
