// The Seeker turns away on frame 115. Each opening ends at the same cut
// so the remaining scenes only need one encode per aspect ratio.
export const screens = ['sol', 'stories', 'wallet'] as const
export type Screen = (typeof screens)[number]
export type View = 'tall' | 'wide'
export const dwell = [4100, 3600, 3350]
export const cuts = [0, 120, 192, 360, 528, 660, 792] as const
export const frames = cuts[cuts.length - 1]
const fps = 24

export function frameAt(position: number, distance: number) {
  if (distance <= 0 || position <= 0) return 1
  return Math.max(2, Math.min(frames, 1 + Math.round((position / distance) * (frames - 1))))
}

export function clipAt(frame: number, screen: Screen) {
  const index = cuts.findIndex(end => frame <= end) - 1
  const start = cuts[index]
  const count = cuts[index + 1] - start
  // Aim inside the frame so browser time rounding cannot cross the cut.
  return {
    index, name: index === 0 ? screen : String(index),
    time: (frame - start - 0.5) / fps,
    fraction: (frame - start) / count,
  }
}

export function stillAt(frame: number, screen: Screen) {
  if (frame < 64) return screen
  if (frame < 115) return 'grip-' + screen
  if (frame < 215) return 'wake'
  if (frame < 365) return 'noise'
  if (frame < 462) return 'story'
  if (frame < 525) return 'why'
  if (frame < 657) return 'action'
  return 'coffee'
}

export function lowData(network?: { saveData?: boolean; effectiveType?: string }) {
  return Boolean(network?.saveData || network?.effectiveType === 'slow-2g' || network?.effectiveType === '2g')
}

// Reduced motion removes autoplay and inertia. As in the original film,
// scrolling still scrubs the video, stopping exactly with the gesture.
export function motionMode(reduced: boolean, network?: Parameters<typeof lowData>[0]) {
  if (lowData(network)) return 'lite'
  return reduced ? 'direct' : 'full'
}

export function advanceFrame(current: number, target: number, dt: number, mode: ReturnType<typeof motionMode>) {
  if (mode !== 'full' || (current === 1 && target === frames)) return target
  const delta = target - current
  return current + Math.sign(delta) * Math.max(1, Math.round(Math.abs(delta) * (1 - Math.exp(-dt / 52))))
}

// Browser network hints are absent or stale on some phones. Use the opening
// image as an in-band check without spending bytes on a separate probe.
export function slowTransfer(timing?: Pick<PerformanceResourceTiming, 'encodedBodySize' | 'responseStart' | 'responseEnd' | 'transferSize'>) {
  if (!timing || timing.transferSize === 0 || timing.encodedBodySize < 80_000) return false
  const ms = timing.responseEnd - timing.responseStart
  return ms > 450 && timing.encodedBodySize / ms < 300
}

export function overlayAt(frame: number, still: boolean) {
  const t = Math.min(1, Math.max(0, (frame - 185) / 31))
  return {
    intro: still ? Number(frame < 215) : 1 - t * t * (3 - 2 * t),
    payoff: frame >= (still ? 657 : 724),
    sample: still ? frame >= 215 && frame < 525 : frame >= 193 && frame <= 490,
  }
}
