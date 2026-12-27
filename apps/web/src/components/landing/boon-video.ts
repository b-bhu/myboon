import { clipAt, cuts, openingClip, type View } from './boon-timeline'

const revisions: Record<string, string> = { [openingClip]: '?v=6', 2: '?v=6', 3: '?v=6', 4: '?v=5', 5: '?v=6' }

// Only the visible clip seeks. Warm one neighbour once the current clip is
// usable, and release distant decoders on jumps and direction changes.
export function createClips(view: View, paint: (source: HTMLVideoElement, frame: number) => void, fail: () => void) {
  const clips = new Map<string, HTMLVideoElement>()
  const downloads = new WeakMap<HTMLVideoElement, AbortController>()
  let request: number | undefined
  let backwards = false
  let compact = false
  let fast = false
  const decoded = new WeakMap<HTMLVideoElement, number>()

  function discard(name: string, video: HTMLVideoElement) {
    clips.delete(name)
    video.onloadeddata = video.onseeked = video.onerror = null
    downloads.get(video)?.abort()
    if (video.src.startsWith('blob:')) URL.revokeObjectURL(video.src)
    video.removeAttribute('src')
    video.load()
  }

  function get(name: string) {
    const existing = clips.get(name)
    if (existing) return existing
    const video = document.createElement('video')
    clips.set(name, video)
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    const onError = () => {
      if (clips.get(name) !== video) return
      if (request && clipAt(request).name === name) fail()
      else discard(name, video)
    }
    video.onerror = onError
    video.onloadeddata = () => {
      if (request && clipAt(request).name === name) render()
    }
    video.onseeked = () => {
      if (!request || clipAt(request).name !== name) return
      const frame = decoded.get(video)
      // Present intermediate seeks during continuous swipes, but skip stale
      // requests when a fling lands much farther down the page.
      if (frame && Math.abs(frame - request) < 20 && frame !== request) paint(video, frame)
      render()
    }
    const folder = compact ? '/boon/compact/' : '/boon/'
    const src = folder + view + '-' + name + '.mp4' + (revisions[name] ?? '')
    // Browsers can suspend offscreen videos after the first range, then
    // start over on a seek. Buffer the small later chapters in one request.
    // Use native progressive decoding during the fast opening cuts.
    if (compact && Number(name) >= 3) {
      const controller = new AbortController()
      downloads.set(video, controller)
      fetch(src, { signal: controller.signal })
        .then(response => {
          if (!response.ok) throw new Error('Clip unavailable')
          return response.blob()
        })
        .then(blob => {
          if (controller.signal.aborted) return
          video.src = URL.createObjectURL(blob)
          video.load()
        })
        .catch(onError)
    } else {
      video.src = src
      video.load()
    }
    return video
  }

  function render() {
    if (!request) return
    const frame = request
    const { name, index, time, fraction } = clipAt(frame)
    const video = get(name)
    for (const [key, clip] of clips) {
      const distance = Math.abs(index - (Number(key) || 0))
      if (distance > 1 || (distance === 0 && key !== name)) discard(key, clip)
    }
    if (video.error) return fail()
    if (video.seeking || video.readyState < 2) return
    const previous = decoded.get(video)
    const sameSample = compact && previous && Math.ceil(previous / 2) === Math.ceil(frame / 2)
    if (previous !== frame && !sameSample) {
      decoded.set(video, frame)
      video.currentTime = time
      return
    }
    paint(video, frame)
    const next = index + (backwards ? -1 : 1)
    const threshold = fast || compact ? .18 : .4
    if (next >= 0 && next < cuts.length - 1 && (backwards ? 1 - fraction : fraction) > threshold) {
      get(next === 0 ? openingClip : String(next))
    }
  }

  return {
    warmOpening() { get(openingClip) },
    setCompact(enabled: boolean) { compact = enabled },
    setFast(enabled: boolean) { fast = enabled },
    show(frame: number) {
      if (request && request !== frame) backwards = frame < request
      request = frame
      render()
    },
    clear() {
      request = undefined
      for (const [name, video] of clips) discard(name, video)
    },
  }
}
