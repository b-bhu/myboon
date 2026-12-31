// The overview is a dated capture. Only the chronological feed follows the API.
(() => {
  const kinds = new Set(['trades', 'wallets', 'liquidity', 'discovery', 'sectors', 'macro'])
  const text = value => typeof value === 'string' && !!value.trim()
  const date = value => text(value) && Number.isFinite(Date.parse(value))
  const validEvent = e => e && text(e.id) && /^[a-zA-Z0-9_-]{1,180}$/.test(e.id)
    && kinds.has(e.kind) && date(e.observedAt) && typeof e.window === 'string'
    && [e.signal, e.headline, e.subject, e.summary, e.coverage, e.attribution, e.metric?.label].every(text)
    && Number.isFinite(e.metric.value) && ['usd','percent','rank','score'].includes(e.metric.unit)
    && [e.symbol,e.mint,e.quoteMint,e.pool,e.dex].every(value => value == null || text(value))
    && Array.isArray(e.facts) && e.facts.every(f => text(f?.label) && text(f.value))
    && (e.sectors == null || (Array.isArray(e.sectors) && e.sectors.every(s =>
      text(s?.name) && Number.isFinite(s.volumeUsd) && s.volumeUsd >= 0)))

  window.bActivityRefresh = async signal => {
    const timeout = AbortSignal.timeout(12000)
    const response = await fetch('https://api.myboon.tech/market/activity/timeline', {
      credentials:'omit', cache:'no-store', signal:signal ? AbortSignal.any([signal,timeout]) : timeout
    })
    if (!response.ok) throw Error('Activity unavailable')
    const page = await response.json()
    if (!date(page?.asOf) || typeof page.partial !== 'boolean'
        || !Array.isArray(page.items) || !page.items.every(validEvent)
        || (page.nextCursor !== null && !text(page.nextCursor))) throw Error('Invalid Activity page')
    const events = new Map(page.items.map(e => [e.id,e]))
    return {...page, items:[...events.values()].sort((a,b) => Date.parse(b.observedAt)-Date.parse(a.observedAt))}
  }

  // Match mobile's five-minute refresh. Moving between the gallery and the
  // focused preview must not remount the study or restart an active read.
  window.watchBActivity = (host,onPage,onError) => {
    let visible = false, disposed = false, controller, timer, due = 0
    const tick = async () => {
      clearTimeout(timer)
      if (disposed || document.hidden || !visible || controller) return
      if (Date.now() >= due) {
        controller = new AbortController()
        try {
          const page = await window.bActivityRefresh(controller.signal)
          if (!disposed) onPage(page)
        } catch (error) {
          if (!disposed) onError(error)
        } finally {
          controller = null
          due = Date.now() + 300000
        }
      }
      if (!disposed && visible && !document.hidden) timer = setTimeout(tick, Math.max(0,due-Date.now()))
    }
    const observer = new IntersectionObserver(entries => {
      visible = entries.at(-1).isIntersecting
      tick()
    })
    observer.observe(host)
    document.addEventListener('visibilitychange',tick)
    return () => {
      disposed = true
      clearTimeout(timer)
      controller?.abort()
      observer.disconnect()
      document.removeEventListener('visibilitychange',tick)
    }
  }
})()
