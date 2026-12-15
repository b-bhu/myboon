// The Seeker turns away on frame 115. Each opening ends at the same cut
// so the remaining scenes only need one encode per aspect ratio.
export const screens = ['sol', 'stories', 'wallet'] as const
export type Screen = (typeof screens)[number]
export type View = 'tall' | 'wide'
export const dwell = [4100, 3600, 3350]
export const cuts = [0, 120, 192, 360, 528, 660, 792] as const
export const frames = cuts[cuts.length - 1]
const fps = 24

// Scroll landmarks are independent of clip cuts. The final landmark matches
// the 13 screens of travel in BoonLanding.module.css.
const chapters = [
  { at: 0, frame: 1 },      // Wake and pickup
  { at: 2.5, frame: 195 },  // Noise
  { at: 5.5, frame: 302 },  // Connect
  { at: 7, frame: 397 },    // Developing story
  { at: 9.5, frame: 528 },  // Action
  { at: 11.5, frame: 663 }, // Coffee
  { at: 13, frame: frames },
]
const speeds = chapters.slice(1).map(({ frame, at }, i) =>
  (frame - chapters[i].frame) / (at - chapters[i].at),
)
// Share a speed at each join. The harmonic mean keeps the cubic monotone
// even where a short, fast chapter flows into a longer reading beat.
const tangents = chapters.map((_, i) => {
  if (i === 0) return speeds[0]
  if (i === speeds.length) return speeds[i - 1]
  return 2 / (1 / speeds[i - 1] + 1 / speeds[i])
})

export function frameAt(position: number, distance: number) {
  if (distance <= 0 || position <= 0) return 1
  if (position >= distance) return frames
  const travel = position / distance * chapters[chapters.length - 1].at
  const i = chapters.findIndex(chapter => travel <= chapter.at)
  const start = chapters[i - 1], end = chapters[i]
  const span = end.at - start.at
  const t = (travel - start.at) / span
  // Cubic Hermite interpolation passes through each chapter's exact frame.
  const frame = start.frame + (end.frame - start.frame) * t * t * (3 - 2 * t)
    + span * t * (1 - t) * ((1 - t) * tangents[i - 1] - t * tangents[i])
  return Math.max(2, Math.round(frame))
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

// Reduced motion removes fades and inertia. Direct scrolling still scrubs
// the video and stops exactly with the gesture.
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

function reveal(frame: number, from: number, to: number) {
  const t = Math.min(1, Math.max(0, (frame - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

export function overlayAt(frame: number, still: boolean) {
  const opening = Number(frame < 215)
  return {
    intro: still ? opening : 1 - reveal(frame, 182, 203),
    // The first two older clips have printed lettering under the live title.
    cover: still ? opening : 1 - reveal(frame, 193, 202),
    outro: still ? Number(frame >= 657) : reveal(frame, 669, 710),
    payoff: frame >= (still ? 657 : 697),
    sample: still ? frame >= 215 && frame < 525 : frame >= 193 && frame <= 532,
  }
}
