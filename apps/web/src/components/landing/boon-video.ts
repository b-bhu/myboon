import { clipAt, cuts, type Screen, type View } from './boon-timeline'

// Only the visible clip seeks. Warm one neighbour once the current clip is
// usable, and release distant decoders on jumps and direction changes.
export function createClips(view: View, paint: (source: HTMLVideoElement, frame: number) => void, fail: () => void) {
  const clips = new Map<string, HTMLVideoElement>()
  let request: { frame: number; screen: Screen } | undefined
  let backwards = false
  let prefetch = true
  const decoded = new WeakMap<HTMLVideoElement, number>()

  function discard(name: string, video: HTMLVideoElement) {
    clips.delete(name)
    video.onloadeddata = video.onseeked = video.onerror = null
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
    video.onerror = () => {
      if (request && clipAt(request.frame, request.screen).name === name) fail()
    }
    video.onloadeddata = () => {
      if (request && clipAt(request.frame, request.screen).name === name) render()
    }
    video.onseeked = () => {
      if (!request || clipAt(request.frame, request.screen).name !== name) return
      const frame = decoded.get(video)
      // Present intermediate seeks during continuous swipes, but skip stale
      // requests when a fling lands much farther down the page.
      if (frame && Math.abs(frame - request.frame) < 20 && frame !== request.frame) paint(video, frame)
      render()
    }
    video.src = '/boon/' + view + '-' + name + '.mp4'
    video.load()
    return video
  }

  function render() {
    if (!request) return
    const { frame, screen } = request
    const { name, index, time, fraction } = clipAt(frame, screen)
    const video = get(name)
    for (const [key, clip] of clips) {
      const distance = Math.abs(index - (Number(key) || 0))
      if (distance > 1 || (distance === 0 && key !== name)) discard(key, clip)
    }
    if (video.error) return fail()
    if (video.seeking || video.readyState < 2) return
    if (decoded.get(video) !== frame) {
      decoded.set(video, frame)
      video.currentTime = time
      return
    }
    paint(video, frame)
    const next = index + (backwards ? -1 : 1)
    if (prefetch && next >= 0 && next < cuts.length - 1 && (backwards ? fraction < .55 : fraction > .45)) {
      get(next === 0 ? screen : String(next))
    }
  }

  return {
    setPrefetch(enabled: boolean) { prefetch = enabled },
    show(frame: number, screen: Screen) {
      if (request && request.frame !== frame) backwards = frame < request.frame
      request = { frame, screen }
      render()
    },
    clear() {
      request = undefined
      for (const [name, video] of clips) discard(name, video)
    },
  }
}
