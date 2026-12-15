import { createClips } from './boon-video'
import { frames, dwell, frameAt, lowData, overlayAt, screens, slowTransfer, stillAt } from './boon-timeline'

type Network = EventTarget & { saveData?: boolean; effectiveType?: string }
export function mountMotion(track: HTMLElement, canvas: HTMLCanvasElement, poster: HTMLImageElement) {
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) return
  const ctx = context
  const portrait = matchMedia('(max-aspect-ratio: 1/1)')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const network = (navigator as Navigator & { connection?: Network }).connection
  const viewport = track.firstElementChild as HTMLElement
  let selected = 0
  let paused = false
  let dispose = () => {}
  let mode = ''

  function start() {
    const view = portrait.matches ? 'tall' : 'wide'
    const lite = reduced.matches || lowData(network)
    // Connection changes can fire for every bandwidth estimate. Only rebuild
    // the decoder pool when the actual presentation mode has changed.
    const key = view + (lite ? '-lite' : '')
    if (mode === key) return
    mode = key
    dispose()
    track.dataset.atTop = 'true'
    track.dataset.motion = lite ? 'lite' : 'full'
    const width = view === 'tall' ? 936 : 1664
    const height = view === 'tall' ? 1664 : 1040
    const images = new Map<string, HTMLImageElement>()
    let target = 1, current = 1, presented = 0, last = 0
    let raf = 0, timer = 0, fallback = 0, disposed = false, failed = false
    let waitingFor = ''
    let rotation = 0
    let stall = 0
    canvas.style.visibility = 'hidden'
    canvas.width = width
    canvas.height = height

    function overlay(frame: number, still = false) {
      const info = overlayAt(frame, still)
      track.dataset.frame = String(frame)
      track.dataset.payoff = String(info.payoff)
      track.dataset.sample = String(info.sample)
      track.style.setProperty('--intro', String(info.intro))
      presented = frame
    }

    function draw(source: CanvasImageSource) {
      ctx.drawImage(source, 0, 0, width, height)
      canvas.style.visibility = 'visible'
    }

    function picture(name: string) {
      const cached = images.get(name)
      if (cached) return cached
      const img = new Image()
      img.src = '/boon/' + view + '-' + name + '.webp'
      images.set(name, img)
      return img
    }

    function still() {
      const name = stillAt(current, screens[selected])
      if (name === waitingFor) return
      waitingFor = name
      const img = picture(name)
      img.fetchPriority = 'high'
      const show = () => {
        if (disposed || waitingFor !== name || target === 1) return
        draw(img)
        overlay(current, true)
      }
      if (img.complete && img.naturalWidth) show()
      else img.onload = show
    }

    function cancelFallback() {
      window.clearTimeout(fallback)
      window.clearTimeout(stall)
      stall = fallback = 0
    }

    // Cancel unproductive video requests before they starve the fallback.
    // Keep the original track height so switching never jumps the page.
    function useStills() {
      failed = true
      cancelFallback()
      clips.clear()
      if (target !== 1) still()
    }

    const clips = createClips(view, (video, frame) => {
      if (disposed || target === 1 || failed) return
      cancelFallback()
      waitingFor = ''
      draw(video)
      overlay(frame)
    }, useStills)

    function idle() {
      const cycle = ++rotation
      window.clearTimeout(timer)
      if (paused || lite || document.hidden || disposed || target > 1) return
      timer = window.setTimeout(() => {
        const next = (selected + 1) % screens.length
        const incoming = picture(screens[next])
        const outgoing = selected === 0 ? poster : picture(screens[selected])
        const animate = () => {
          if (disposed || cycle !== rotation || target !== 1 || paused || document.hidden) return
          const startTime = performance.now()
          const fade = (time: number) => {
            const t = Math.min(1, Math.max(0, (time - startTime) / 360))
            if (outgoing.naturalWidth) draw(outgoing)
            ctx.globalAlpha = t * t * (3 - 2 * t)
            draw(incoming)
            ctx.globalAlpha = 1
            if (t >= .5) selected = next
            if (t < 1) raf = requestAnimationFrame(fade)
            else idle()
          }
          raf = requestAnimationFrame(fade)
        }
        if (incoming.complete && incoming.naturalWidth) animate()
        else {
          incoming.onload = animate
          incoming.onerror = () => {
            images.delete(screens[next])
            if (!disposed && cycle === rotation) idle()
          }
        }
      }, dwell[selected])
    }

    function opening() {
      waitingFor = ''
      cancelFallback()
      overlay(1)
      if (selected === 0) canvas.style.visibility = 'hidden'
      else {
        const img = picture(screens[selected])
        if (img.naturalWidth) draw(img)
        else img.onload = () => { if (!disposed && target === 1) draw(img) }
      }
      idle()
    }

    function advance(time: number) {
      raf = 0
      const delta = target - current
      const dt = Math.min(60, Math.max(1, time - last))
      last = time
      const skipped = current === 1 && target === frames
      if (lite || failed || Math.abs(delta) > 100) current = target
      else current += Math.sign(delta) * Math.max(1, Math.round(Math.abs(delta) * (1 - Math.exp(-dt / 52))))
      if (current === 1) {
        clips.clear()
        opening()
        return
      }
      if (lite || failed || skipped) still()
      else {
        // Do not leave a stalled frame onscreen when a clip has yet to arrive.
        if (!fallback && Math.abs(current - presented) > 1) {
          fallback = window.setTimeout(() => { fallback = 0; still() }, 350)
          if (!stall) stall = window.setTimeout(useStills, 1200)
        }
        clips.show(current, screens[selected])
      }
      if (current !== target) raf = requestAnimationFrame(advance)
    }

    function scroll() {
      const next = frameAt(-track.getBoundingClientRect().top, track.offsetHeight - viewport.clientHeight)
      if (target === next) return
      if (target === 1) {
        const timing = performance.getEntriesByName(poster.currentSrc, 'resource')[0] as PerformanceResourceTiming | undefined
        failed = slowTransfer(timing)
        cancelAnimationFrame(raf)
        raf = 0
        window.clearTimeout(timer)
        rotation++
        if (selected === 0) canvas.style.visibility = 'hidden'
        else {
          const img = picture(screens[selected])
          if (img.naturalWidth) draw(img)
        }
      }
      target = next
      track.dataset.atTop = String(next === 1)
      if (!raf) {
        last = performance.now() - 16
        raf = requestAnimationFrame(advance)
      }
    }

    function pause() {
      paused = true
      if (target !== 1) return
      cancelAnimationFrame(raf)
      raf = 0
      opening()
    }
    function resume() { paused = false; idle() }
    function visibility() {
      if (target !== 1) return
      cancelAnimationFrame(raf)
      raf = 0
      opening()
    }
    opening()
    scroll()
    const events = new AbortController()
    const options = { passive: true, signal: events.signal }
    window.addEventListener('scroll', scroll, options)
    window.addEventListener('resize', scroll, options)
    document.addEventListener('visibilitychange', visibility, options)
    track.addEventListener('boon-pause', pause, options)
    track.addEventListener('boon-resume', resume, options)
    dispose = () => {
      disposed = true
      events.abort()
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
      cancelFallback()
      clips.clear()
      for (const img of images.values()) img.onload = img.onerror = null
    }
  }

  start()
  const listeners = [portrait, reduced, network]
  for (const query of listeners) query?.addEventListener('change', start)
  return () => {
    dispose()
    for (const query of listeners) query?.removeEventListener('change', start)
  }
}
