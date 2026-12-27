import { createClips } from './boon-video'
import { advanceFrame, frames, frameAt, lowData, overlayAt, slowTransfer, stillAt, stillSrc, useCompact } from './boon-timeline'

type Network = EventTarget & { saveData?: boolean; effectiveType?: string; downlink?: number }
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
    const width = view === 'tall' ? 810 : 1440
    const height = view === 'tall' ? 1440 : 900
    const images = new Map<string, HTMLImageElement>()
    let target = 1, current = 1, presented = 0, last = 0
    let raf = 0, fallback = 0, disposed = false
    let waitingFor = ''
    let lastScroll = 0
    let failed = false
    let compact = false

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

    function recover() {
      cancelFallback()
      clips.clear()
      if (current === 1 || disposed) return
      still()
      if (compact) {
        failed = true
        track.dataset.quality = 'stills'
      } else {
        compact = true
        clips.setCompact(true)
        track.dataset.quality = 'compact'
        clips.show(current)
        if (!failed) fallback = window.setTimeout(recover, 1200)
      }
    }

    const clips = createClips(view, (video, frame) => {
      if (disposed || current === 1 || target === 1) return
      cancelFallback()
      waitingFor = ''
      draw(video)
      overlay(frame)
    }, recover)

    function opening() {
      waitingFor = ''
      cancelFallback()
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
        clips.clear()
        opening()
        return
      }
      if (failed || skipped) still()
      else {
        // Do not leave a stalled frame onscreen when a clip has yet to arrive.
        if (!fallback && current !== presented) {
          fallback = window.setTimeout(recover, compact ? 1200 : 680)
        }
        clips.show(current)
      }
      if (current !== target) raf = requestAnimationFrame(advance)
    }

    function posterTiming() {
      return performance.getEntriesByName(poster.currentSrc, 'resource')[0] as PerformanceResourceTiming | undefined
    }

    function warmOpening() {
      // On a measured slow connection hide the first seek behind the poster.
      // No speculative clips on Save-Data or fast connections.
      if (target !== 1 || document.hidden || !slowTransfer(posterTiming())) return
      compact = true
      clips.setCompact(true)
      clips.warmOpening()
    }

    function scroll() {
      const distance = track.offsetHeight - viewport.clientHeight
      const position = -track.getBoundingClientRect().top
      const next = frameAt(position, distance)
      track.style.setProperty('--progress', String(Math.max(0, Math.min(1, position / distance))))
      if (target === next) return
      if (target === 1 && current === 1) {
        compact = compact || useCompact(network, posterTiming())
        clips.setCompact(compact)
        if (!failed) track.dataset.quality = compact ? 'compact' : 'full'
        cancelAnimationFrame(raf)
        raf = 0
      }
      const now = performance.now()
      clips.setFast(Math.abs(target - next) > .12 * (now - lastScroll))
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
    dispose = () => {
      disposed = true
      events.abort()
      cancelAnimationFrame(raf)
      cancelFallback()
      clips.clear()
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
