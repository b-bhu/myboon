import { test } from 'node:test'
import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { advanceFrame, clipAt, cuts, frameAt, frames, lowData, openingClip, overlayAt, slowTransfer, stillAt, travelScreens, useCompact } from './boon-timeline'

test('even a small scroll leaves the opening, clamped at both ends', () => {
  assert.equal(frameAt(-12, 6800), 1)
  assert.equal(frameAt(0, 6800), 1)
  assert.equal(frameAt(0.5, 6800), 2)
  assert.equal(frameAt(7000, 6800), 792)
  assert.equal(frameAt(10, 0), 1)
})

test('V3 keeps the V2 scroll positions and duration in both directions', () => {
  const points = [0, .42, .78, 1.65, 2, 2.64, 3.29, 3.97, 5.02, 5.7, 6.58, 7.29, 7.76,
    8.25, 8.86, 9.16, 9.82, 10.5, 10.78, 11.14, 11.46, 11.8, 12.12, 12.6]
  const expected = [1, 38, 68, 195, 214, 236, 258, 282, 340, 397, 518, 561, 580,
    600, 614, 619, 642, 650, 660, 680, 700, 720, 746, 792]
  for (const height of [375, 844, 1080]) {
    const forward = points.map(n => frameAt(n * height, travelScreens * height))
    const back = [...points].reverse().map(n => frameAt(n * height, travelScreens * height))
    assert.deepEqual(forward, expected)
    assert.deepEqual(back, [...expected].reverse())
  }
})

test('scrubbing reaches every frame in order and does not stop or lurch at joins', () => {
  const distance = travelScreens * 1000
  let previous = 1
  for (let pixel = 1; pixel <= distance; pixel++) {
    const current = frameAt(pixel, distance)
    assert.ok(current === previous || current === previous + 1)
    previous = current
  }
  for (const join of [420, 780, 1650, 2000, 2350, 2640, 3000, 3290, 3620, 3970, 4490,
    5020, 5700, 5980, 6280, 6580, 7010, 7290, 7500, 7760, 7970, 8250, 8690, 8860, 9160,
    9820, 10500, 10780, 11140, 11460, 11800, 12120]) {
    const before = frameAt(join, distance) - frameAt(join - 30, distance)
    const after = frameAt(join + 30, distance) - frameAt(join, distance)
    assert.ok(before > 0 && after > 0 && Math.abs(before - after) <= 1)
  }
})

test('each clip begins and ends inside its own media duration', () => {
  for (const [index, first] of cuts.slice(0, -1).entries()) {
    const end = cuts[index + 1]
    assert.equal(clipAt(first + 1).time, 0.5 / 24)
    assert.equal(clipAt(end).time, (end - first - 0.5) / 24)
    assert.equal(clipAt(end).index, index)
  }
})

test('the same opening matches the hero and the handoff when reversing', () => {
  for (const f of [2, 88, 114, 120, 121, 192, 121, 120, 85]) {
    assert.equal(clipAt(f).name, f <= 120 ? openingClip : '1')
  }
  assert.equal(stillAt(90), 'grip-' + openingClip)
  assert.equal(stillAt(155), 'wake')
})

function screensBetween(first: number, last: number) {
  const height = 1000
  let visible = 0
  for (let y = 0; y <= height * travelScreens; y++) {
    const frame = frameAt(y, height * travelScreens)
    if (frame >= first && frame <= last) visible++
  }
  return visible / height
}

test('each new card is readable before the next one moves, including on video failure', () => {
  const cards = [[214, 221, 'price'], [236, 244, 'headline'], [258, 264, 'chat'], [282, 302, 'noise']] as const
  for (const [first, last, name] of cards) {
    assert.ok(screensBetween(first, last) >= (name === 'noise' ? .5 : .32), name)
    for (let f = first; f <= last; f++) assert.equal(stillAt(f), name)
  }
  // Wheel steps should land on each completed card, even without smoothing.
  for (const height of [568, 844, 1228]) {
    for (const offset of [0, 40, 80]) {
      const seen = new Set<string>()
      for (let y = offset; y < 5 * height; y += 120) {
        const f = frameAt(y, height * travelScreens)
        for (const [first, last, name] of cards) if (f >= first && f <= last) seen.add(name)
      }
      assert.deepEqual([...seen], cards.map(card => card[2]))
    }
  }
})

test('Replay pins the headline before revealing the earlier jump, even without video', () => {
  // The time cursor runs backward inside the clip, never in page scroll.
  const moments = [[282,302,'noise'], [340,370,'replay'], [392,425,'story'], [474,518,'why']] as const
  for (const [first, last, scene] of moments) {
    assert.ok(screensBetween(first, last) >= .25, scene)
    for (let f = first; f <= last; f++) assert.equal(stillAt(f), scene)
  }
  for (const height of [568, 844, 1228]) {
    for (const step of [120, -120]) {
      const seen = new Set<string>()
      for (let y = (step > 0 ? 4 : 6.5)*height; y >= 4*height && y <= 6.5*height; y += step) {
        const f = frameAt(y, height*travelScreens)
        for (const [first, last, scene] of moments) if (first <= f && f <= last) seen.add(scene)
      }
      const expected = moments.map(m => m[2])
      assert.deepEqual([...seen], step > 0 ? expected : expected.reverse())
    }
  }
})

test('the recap uses about 30% of its old span, leaving room for the fold and the apps', () => {
  const recap = screensBetween(397, 518) / (7.12 - 4.19)
  assert.ok(recap >= .29 && recap <= .31)
  assert.ok(screensBetween(519, 548) >= .4)
  assert.ok(screensBetween(620, 642) >= .5)
})

test('both app pairs settle, then Boon looks at Phoenix before the highlight and tap', () => {
  // Frame numbers in the finished film, including the extra half ticks.
  const beats = [[561, 565, 'apps-left', .2], [580, 586, 'apps-outer', .2],
    [600, 608, 'action', .43], [614, 619, 'phoenix', .29]] as const
  for (const [start, end, image, hold] of beats) {
    assert.ok(screensBetween(start, end) >= hold, image)
    for (let frame = start; frame <= end; frame++) assert.equal(stillAt(frame), image)
  }
  assert.ok(screensBetween(600, 619) >= .91)
  for (const height of [568, 844, 1228]) {
    const seen = new Set<string>()
    for (let y = 7 * height; y <= 10 * height; y += 120) {
      const frame = frameAt(y, travelScreens * height)
      for (const [start, end, image] of beats) if (frame >= start && frame <= end) seen.add(image)
    }
    assert.deepEqual([...seen], beats.map(beat => beat[2]))
  }
})

test('the chart settles before the phone lowers, mug rises and Boon takes a sip', () => {
  // These are the poses in the two adjoining clips, including the cut at 660.
  const beats = [[642, 650, .68], [651, 660, .25], [661, 680, .34],
    [681, 700, .3], [701, 720, .32], [721, 746, .3]] as const
  for (const [start, end, minimum] of beats) {
    assert.ok(screensBetween(start, end) >= minimum, start + '–' + end)
  }
  for (const height of [568, 844, 1228]) {
    for (const direction of [1, -1]) {
      const seen = new Set<number>()
      for (let y = height * (direction === 1 ? 9 : 12.5); y >= 9 * height && y <= 12.5 * height; y += direction * 120) {
        const frame = frameAt(y, height * travelScreens)
        for (const [start, end] of beats) if (frame >= start && frame <= end) seen.add(start)
      }
      const poses = beats.map(([start]) => start)
      assert.deepEqual([...seen], direction === 1 ? poses : poses.reverse())
    }
  }
})

test('a stalled video keeps the chart, lift, sip and smile in order with matching text', () => {
  for (const [frame, image, title, action] of [
    [650, 'market', 0, 0], [682, 'mug', 1, 0], [720, 'sip', 1, 1],
    [754, 'steam', 1, 1], [786, 'coffee', 1, 1],
  ] as const) {
    assert.equal(stillAt(frame), image)
    assert.equal(overlayAt(frame, true).outro, title)
    assert.equal(overlayAt(frame, true).action, action)
    assert.equal(overlayAt(frame, true).download, action)
  }
})

test('still and motion payoffs are actionable only when their CTA appears', () => {
  for (const still of [true, false]) {
    const first = still ? 702 : 701
    assert.equal(overlayAt(first - 1, still).payoff, false)
    assert.equal(overlayAt(first, still).payoff, true)
    assert.equal(overlayAt(1, still).intro, 1)
    assert.equal(overlayAt(397, still).intro, 0)
    assert.equal(overlayAt(frames, still).action, 1)
  }
})

test('the curtain lasts through the printed opening and the promise arrives with coffee', () => {
  assert.equal(overlayAt(192, false).cover, 1)
  assert.equal(overlayAt(211, false).cover, 0)
  assert.equal(overlayAt(216, false).intro, 0)
  assert.equal(overlayAt(660, false).outro, 0)
  assert.equal(overlayAt(710, false).outro, 1)
  assert.equal(overlayAt(206, true).cover, 1)
  assert.equal(overlayAt(207, true).cover, 0)
  assert.equal(overlayAt(668, true).outro, 1)
  for (let frame = 2; frame <= frames; frame++) {
    const prev = overlayAt(frame - 1, false), next = overlayAt(frame, false)
    assert.ok(prev.cover >= next.cover && prev.intro >= next.intro)
    assert.ok(prev.outro <= next.outro && prev.action <= next.action && prev.download <= next.download)
    assert.ok(next.outro >= next.action && next.action >= next.download)
    assert.equal(next.payoff, next.download > 0)
    assert.equal(next.intro * next.outro, 0)
  }
})

test('sleep marks clear before the eyes open, and the closing line follows the headline', () => {
  assert.equal(overlayAt(1, false).sleep, 1)
  assert.equal(overlayAt(36, false).sleep, 0)
  assert.equal(overlayAt(680, false).action, 0)
  assert.equal(overlayAt(690, false).outro, 1)
  assert.equal(overlayAt(705, false).action, 1)
  assert.equal(overlayAt(700, false).download, 0)
  assert.equal(overlayAt(710, false).download, .5)
  assert.equal(overlayAt(720, false).download, 1)
})

test('the first scroll starts the wake-up with either motion preference', () => {
  const target = frameAt(100, 900 * travelScreens)
  for (const reduced of [true, false]) {
    assert.equal(advanceFrame(1, 1, 16, reduced), 1)
    assert.ok(advanceFrame(1, target, 16, reduced) > 1)
  }
})

test('reduced motion tracks scroll exactly without coasting in either direction', () => {
  assert.equal(advanceFrame(1, 38, 16, true), 38)
  assert.equal(advanceFrame(38, 38, 50, true), 38)
  assert.equal(advanceFrame(38, 1, 16, true), 1)
})

test('full motion eases through a long swipe and the return to the top', () => {
  for (const [from, to] of [[1, 125], [125, 1], [290, 410], [410, 290]]) {
    let current = advanceFrame(from, to, 16)
    assert.ok(current > Math.min(from, to) && current < Math.max(from, to))
    for (let i = 0; i < 50 && current !== to; i++) {
      const next = advanceFrame(current, to, 16)
      assert.ok(Math.abs(next - to) < Math.abs(current - to))
      current = next
    }
    assert.equal(current, to)
  }
  assert.equal(advanceFrame(1, frames, 16), frames)
  assert.equal(advanceFrame(680, 154, 16), 154)
})

test('data saving and 2G avoid motion even on an otherwise capable browser', () => {
  assert.ok(lowData({ saveData: true, effectiveType: '4g' }))
  assert.ok(lowData({ effectiveType: 'slow-2g' }))
  assert.ok(lowData({ effectiveType: '2g' }))
  assert.equal(lowData({ effectiveType: '4g' }), false)
  assert.equal(lowData(undefined), false)
})

test('detects a slow poster transfer while ignoring cached or incomplete timing', () => {
  const base = { encodedBodySize: 220_000, transferSize: 220_400, responseStart: 305, responseEnd: 1490 }
  assert.equal(slowTransfer(base), true)
  assert.equal(slowTransfer({ ...base, responseEnd: 490 }), false)
  assert.equal(slowTransfer({ ...base, transferSize: 0 }), false)
  assert.equal(slowTransfer(undefined), false)
  assert.equal(useCompact({ downlink: 4 }), true)
  assert.equal(useCompact({ effectiveType: '3g' }), true)
  assert.equal(useCompact({ downlink: 10 }, base), true)
  assert.equal(useCompact({ downlink: 2 }, { ...base, responseEnd: 345 }), false)
  assert.equal(useCompact({ downlink: 10 }), false)
})

test('every responsive path has local clips and fallback frames within the media budget', () => {
  const root = join(__dirname, '../../../public/boon')
  for (const view of ['tall', 'wide']) {
    const paths = new Set<string>()
    for (let f = 1; f <= frames; f++) {
      paths.add(view + '-' + clipAt(f).name + '.mp4')
      paths.add(view + '-' + stillAt(f) + '.webp')
    }
    let videoBytes = 0, compactBytes = 0
    for (const path of paths) {
      const { size } = statSync(join(root, path))
      assert.ok(size > 0, path)
      if (path.endsWith('.mp4')) {
        videoBytes += size
        const compact = statSync(join(root, 'compact', path))
        assert.ok(compact.size > 0 && compact.size < size)
        compactBytes += compact.size
      } else assert.ok(size < 250_000, path)
    }
    assert.ok(videoBytes < 11_500_000, view)
    assert.ok(compactBytes < 2_000_000, view)
  }
})
