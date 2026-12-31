export type View = 'tall' | 'wide'
export const openingClip = 'sol'
// Advance the posters, full video and compact fallback together.
export const openingRevision = '?v=7'
export const cuts = [0, 120, 192, 360, 528, 660, 792] as const
export const frames = cuts[cuts.length - 1]
const fps = 24

// Scroll distances in viewport heights. Spend the extra distance on fully
// printed words, with the character still breathing between camera moves.
export const travelScreens = 12.6
const chapters = [
  { at: 0, frame: 1 },
  { at: .42, frame: 38 },    // First sleepy glance
  { at: .78, frame: 68 },    // Shoulders settle
  // In each pair the clipping flies in, then stays readable while
  // Boon reacts. Keep the longest pause for the timestamp question.
  { at: 1.65, frame: 195 },
  { at: 2, frame: 214 },     // BTC +7%
  { at: 2.35, frame: 221 },
  { at: 2.64, frame: 236 },  // Rate-cut headline
  { at: 3, frame: 244 },
  { at: 3.29, frame: 258 },  // Chat question
  { at: 3.62, frame: 264 },
  { at: 3.97, frame: 282 },  // MyBoon suggests checking the timestamps
  { at: 4.49, frame: 302 },
  { at: 5.02, frame: 340 },  // Headline pinned on Replay
  { at: 5.7, frame: 397 },   // Full gap and conclusion
  { at: 5.98, frame: 425 },
  { at: 6.28, frame: 471 },  // Event timeline and next Fed decision
  { at: 6.58, frame: 518 },
  { at: 7.01, frame: 548 },  // Paper returns to the phone
  // The outer columns settle in turn. Let Boon look at Phoenix before
  // its gold rim reveals his choice, then let the press start the flight.
  { at: 7.29, frame: 561 },  // Jupiter and Raydium
  { at: 7.5, frame: 565 },
  { at: 7.76, frame: 580 },  // Right column
  { at: 7.97, frame: 586 },
  { at: 8.25, frame: 600 },  // All six names, eyes on Phoenix
  { at: 8.69, frame: 608 },
  { at: 8.86, frame: 614 },  // Phoenix highlighted
  { at: 9.16, frame: 619 },  // Press, then return to the handset
  { at: 9.82, frame: 642 },  // Completed Phoenix chart
  // Follow Boon's gaze from the completed chart to the cup. Ease through
  // the clip boundary while the phone lowers and the mug comes into view.
  { at: 10.5, frame: 650 },  // Last fully printed chart
  { at: 10.78, frame: 660 }, // Chart clears
  { at: 11.14, frame: 680 }, // Mug raised, first line in place
  { at: 11.46, frame: 700 }, // First sip
  { at: 11.8, frame: 720 },  // Eyes closed, download visible
  { at: 12.12, frame: 746 }, // Looks back up
  { at: travelScreens, frame: frames },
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

export function clipAt(frame: number) {
  const index = cuts.findIndex(end => frame <= end) - 1
  const start = cuts[index]
  const count = cuts[index + 1] - start
  // Aim inside the frame so browser time rounding cannot cross the cut.
  return {
    index, name: index === 0 ? openingClip : String(index),
    time: (frame - start - 0.5) / fps,
    fraction: (frame - start) / count,
  }
}

export function stillAt(frame: number) {
  if (frame < 64) return openingClip
  if (frame < 115) return 'grip-' + openingClip
  if (frame < 207) return 'wake'
  if (frame < 231) return 'price'
  if (frame < 253) return 'headline'
  if (frame < 275) return 'chat'
  if (frame < 330) return 'noise'
  if (frame < 381) return 'replay'
  if (frame < 462) return 'story'
  if (frame < 525) return 'why'
  if (frame < 573) return 'apps-left'
  if (frame < 594) return 'apps-outer'
  if (frame < 612) return 'action'
  if (frame < 633) return 'phoenix'
  if (frame < 668) return 'market'
  if (frame < 702) return 'mug'
  if (frame < 739) return 'sip'
  if (frame < 771) return 'steam'
  return 'coffee'
}

export function stillSrc(view: View, name: string) {
  const src = '/boon/' + view + '-' + name + '.webp'
  if (name === openingClip || name === 'grip-' + openingClip) return src + openingRevision
  if (name === 'wake') return src
  if (name === 'action') return src + '?v=5'
  if (name === 'market') return src + '?v=4'
  if (name === 'apps-left' || name === 'apps-outer' || name === 'phoenix') return src + '?v=3'
  return src + '?v=6'
}

export function lowData(network?: { saveData?: boolean; effectiveType?: string }) {
  return Boolean(network?.saveData || network?.effectiveType === 'slow-2g' || network?.effectiveType === '2g')
}

export function advanceFrame(current: number, target: number, dt: number, reduced = false) {
  const delta = target - current
  // With reduced motion, follow the scroll position without coasting after it stops.
  if (reduced || Math.abs(delta) > 160) return target
  const step = Math.max(1, Math.round(Math.abs(delta) * (1 - Math.exp(-dt / 42))))
  return current + Math.sign(delta) * step
}

// Network hints are absent or stale on some phones. Use bytes per ms
// from the opening image as a second signal, without a separate probe.
export function slowTransfer(timing?: Pick<PerformanceResourceTiming, 'encodedBodySize' | 'responseStart' | 'responseEnd' | 'transferSize'>) {
  if (!timing || timing.transferSize === 0 || timing.encodedBodySize < 80_000) return false
  const ms = timing.responseEnd - timing.responseStart
  return ms > 200 && timing.encodedBodySize / ms < 950
}

export function useCompact(network?: { downlink?: number; effectiveType?: string }, timing?: Parameters<typeof slowTransfer>[0]) {
  // Chrome's initial downlink estimate can be stale, even on localhost.
  if (timing && timing.transferSize > 0 && timing.encodedBodySize >= 80_000) return slowTransfer(timing)
  return network?.effectiveType === '3g' || (network?.downlink ?? Infinity) < 8
}

function reveal(frame: number, from: number, to: number) {
  const t = Math.min(1, Math.max(0, (frame - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

export function overlayAt(frame: number, still: boolean) {
  const opening = Number(frame < 207)
  // A fallback image can stay on screen for many scroll events. Match its
  // lettering to the pose even when the user scrolls back through the ending.
  const pose = still ? stillAt(frame) : null
  const sipping = pose === 'sip' || pose === 'steam' || pose === 'coffee'
  const download = still ? Number(sipping) : reveal(frame, 700, 720)
  return {
    sleep: 1 - reveal(frame, 4, 36),
    intro: still ? opening : 1 - reveal(frame, 182, 203),
    // The turn and its matching still have lettering under the live title.
    cover: still ? opening : 1 - reveal(frame, 193, 202),
    outro: still ? Number(pose === 'mug' || sipping) : reveal(frame, 660, 682),
    action: still ? Number(sipping) : reveal(frame, 680, 701),
    download,
    payoff: download > 0,
  }
}
