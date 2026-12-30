import { createClips } from './boon-video'
import { advanceFrame, clipAt, frames, frameAt, lowData, overlayAt, slowTransfer, stillAt, stillSrc, useCompact } from './boon-timeline'

type Network = EventTarget & { saveData?: boolean; effectiveType?: string; downlink?: number }
const retryDelays = [1500, 5000]

export function mountMotion(track: HTMLElement, canvas: HTMLCanvasElement, poster: HTMLImageElement) {
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) {
    track.dataset.motion = 'lite'
    return
  }
  const ctx = context
  const portrait = matchMedia('(max-aspect-ratio: 1/1)')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const network = (navigator as Navigator & { connection?: Network }).connection
  const viewport = track.firstElementChild as HTMLElement
  let dispose = () => {}
  let mode = ''

  function start() {
    const view = portrait.matches ? 'tall' : 'wide'
    const playback = lowData(network) ? 'lite' : 'full'
    // Connection changes can fire for every bandwidth estimate. Only rebuild
    // the decoder pool when the actual presentation mode has changed.
    const key = view + playback
    if (mode === key) return
    mode = key
    dispose()
    track.dataset.atTop = 'true'
    track.dataset.motion = playback
    delete track.dataset.quality
    canvas.style.visibility = 'hidden'
    if (playback === 'lite') {
      track.dataset.render = 'image'
      track.style.removeProperty('--action')
      track.style.removeProperty('--download')
      track.dataset.payoff = 'false'
      track.style.removeProperty('--intro')
      track.style.removeProperty('--cover')
      track.style.removeProperty('--outro')
      return
    }
    // Include desktop windows that have been resized into the portrait layout.
    const desktop = view === 'wide' || matchMedia('(any-pointer: fine)').matches
    const width = view === 'tall' ? 810 : 1440
    const height = view === 'tall' ? 1440 : 900
    const images = new Map<string, HTMLImageElement>()
    let target = 1, current = 1, presented = 0, last = 0
    let raf = 0, fallback = 0, disposed = false
    let waitingFor = ''
    let lastScroll = 0
    let fast = false, preferCompact = false
    let chapter = '', backup = false
    let stills: 'waiting' | 'failed' | undefined
    let retry = 0, attempts = 0

    canvas.width = width
    canvas.height = height

    function overlay(frame: number, still = false) {
      const info = overlayAt(frame, still)
      track.dataset.frame = String(frame)
      track.dataset.payoff = String(info.payoff)
      track.style.setProperty('--action', String(info.action))
      track.style.setProperty('--download', String(info.download))
      track.style.setProperty('--sleep', String(info.sleep))
      track.style.setProperty('--intro', String(info.intro))
      track.style.setProperty('--cover', String(info.cover))
      track.style.setProperty('--outro', String(info.outro))
      presented = frame
    }

    function draw(source: CanvasImageSource) {
      track.dataset.render = source instanceof HTMLVideoElement ? 'video' : 'image'
      ctx.drawImage(source, 0, 0, width, height)
      canvas.style.visibility = 'visible'
    }

    function picture(name: string) {
      const cached = images.get(name)
      if (cached) return cached
      const img = new Image()
      img.src = stillSrc(view, name)
      images.set(name, img)
      return img
    }

    function still() {
      const name = stillAt(current)
      if (name === waitingFor) return
      waitingFor = name
      const img = picture(name)
      img.fetchPriority = 'high'
      const show = () => {
        if (disposed || waitingFor !== name || target === 1 || stillAt(current) !== name) return
        track.dataset.quality = 'stills'
        draw(img)
        overlay(current, true)
      }
      if (img.complete && img.naturalWidth) show()
      else img.onload = show
    }

    function cancelFallback() {
      window.clearTimeout(fallback)
      fallback = 0
    }

    function resetRecovery() {
      cancelFallback()
      window.clearTimeout(retry)
      retry = attempts = 0
      stills = undefined
      backup = false
      waitingFor = ''
    }

    function showStills(reason: 'waiting' | 'failed') {
      cancelFallback()
      stills = reason
      still()
    }

    function watchForStall() {
      if (fallback || stills) return
      fallback = preferCompact || backup
        ? window.setTimeout(() => showStills('waiting'), 1200)
        : window.setTimeout(startBackup, 680)
    }

    function startBackup() {
      if (backup || disposed || target === 1) return
      cancelFallback()
      backup = true
      // Keep the original request alive. The smaller clip only covers the
      // current scene, and should never compete for the next download.
      still()
      watchForStall()
      compact.show(current, null)
    }

    function paint(video: HTMLVideoElement, frame: number, quality: 'full' | 'compact') {
      if (disposed || target === 1 || current === 1) return
      // Never go back to an older seek when replacing a fallback mid-scroll.
      if (quality === 'full' && backup && frame !== current) return
      // Intermediate frames during a continuous swipe are progress too.
      cancelFallback()
      stills = undefined
      if (quality === 'full' && backup) {
        compact.clear()
        resetRecovery()
      }
      if (frame !== current) watchForStall()
      waitingFor = ''
      track.dataset.quality = quality
      draw(video)
      overlay(frame)
    }

    const compact = createClips(view, 'compact', (video, frame) => paint(video, frame, 'compact'), () => showStills('failed'))
    const full = createClips(view, 'full', (video, frame) => paint(video, frame, 'full'), () => {
      startBackup()
      // A hard media error (unlike a slow seek) needs a fresh request.
      // Retry even if the visitor has stopped to read this frame.
      const delay = retryDelays[attempts++]
      if (delay) retry = window.setTimeout(() => {
        retry = 0
        requestVideo()
      }, delay)
    })

    function requestVideo() {
      const name = clipAt(current).name
      if (chapter !== name) {
        if (backup) compact.clear()
        resetRecovery()
        chapter = name
      }
      if (stills) still()
      else if (current !== presented) watchForStall()
      if (!preferCompact && !retry && attempts <= retryDelays.length) {
        full.show(current, desktop ? 0 : fast ? .18 : .4)
      }
      if (stills !== 'failed' && (preferCompact || backup)) {
        compact.show(current, preferCompact ? .18 : null)
      }
    }

    function connectionImproved(event: Event) {
      if (!chapter || target === 1 || lowData(network)) return
      if (preferCompact && !useCompact(network)) {
        // Keep showing the mobile clip while the full version catches up.
        preferCompact = false
        backup = true
      } else if (event.type !== 'online' || (!attempts && !stills)) {
        return
      }
      window.clearTimeout(retry)
      retry = attempts = 0
      stills = undefined
      requestVideo()
    }

    function opening() {
      resetRecovery()
      chapter = ''
      delete track.dataset.quality
      track.dataset.render = 'image'
      overlay(1)
      canvas.style.visibility = 'hidden'
    }

    function advance(time: number) {
      raf = 0
      const dt = Math.min(60, Math.max(1, time - last))
      last = time
      const skipped = current === 1 && target === frames
      current = advanceFrame(current, target, dt, reduced.matches)
      if (current === 1) {
        full.clear()
        compact.clear()
        opening()
        return
      }
      if (skipped) still()
      else requestVideo()
      if (current !== target) raf = requestAnimationFrame(advance)
    }

    function posterTiming() {
      return performance.getEntriesByName(poster.currentSrc, 'resource')[0] as PerformanceResourceTiming | undefined
    }

    function warmOpening() {
      if (target !== 1 || document.hidden) return
      if (desktop) full.warmOpening()
      else if (slowTransfer(posterTiming())) compact.warmOpening()
    }

    function scroll() {
      const distance = track.offsetHeight - viewport.clientHeight
      const position = -track.getBoundingClientRect().top
      const next = frameAt(position, distance)
      track.style.setProperty('--progress', String(Math.max(0, Math.min(1, position / distance))))
      if (target === next) return
      if (target === 1 && current === 1) {
        preferCompact = !desktop && useCompact(network, posterTiming())
        cancelAnimationFrame(raf)
        raf = 0
      }
      const now = performance.now()
      fast = Math.abs(target - next) > .12 * (now - lastScroll)
      lastScroll = now
      target = next
      track.dataset.atTop = String(next === 1)
      if (!raf) {
        last = performance.now() - 16
        raf = requestAnimationFrame(advance)
      }
    }

    opening()
    scroll()
    const events = new AbortController()
    const options = { passive: true, signal: events.signal }
    if (poster.complete) warmOpening()
    else poster.addEventListener('load', warmOpening, { ...options, once: true })
    window.addEventListener('scroll', scroll, options)
    window.addEventListener('resize', scroll, options)
    window.addEventListener('online', connectionImproved, options)
    network?.addEventListener('change', connectionImproved, options)
    dispose = () => {
      disposed = true
      events.abort()
      cancelAnimationFrame(raf)
      resetRecovery()
      full.clear()
      compact.clear()
      for (const img of images.values()) img.onload = img.onerror = null
    }
  }

  start()
  const listeners = [portrait, network]
  for (const query of listeners) query?.addEventListener('change', start)
  return () => {
    dispose()
    for (const query of listeners) query?.removeEventListener('change', start)
  }
}
