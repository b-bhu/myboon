import { test } from 'node:test'
import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { advanceFrame, clipAt, cuts, frameAt, frames, lowData, motionMode, overlayAt, screens, slowTransfer, stillAt } from './boon-timeline'

test('even a small scroll leaves the opening, clamped at both ends', () => {
  assert.equal(frameAt(-12, 6800), 1)
  assert.equal(frameAt(0, 6800), 1)
  assert.equal(frameAt(0.5, 6800), 2)
  assert.equal(frameAt(7000, 6800), 792)
  assert.equal(frameAt(10, 0), 1)
})

test('scrolling lands exactly on the six chapter starts and the last frame', () => {
  const points = [0, 2.5, 5.5, 7, 9.5, 11.5, 13]
  const expected = [1, 195, 302, 397, 528, 663, 792]
  for (const height of [375, 844, 1080]) {
    const forward = points.map(n => frameAt(n * height, 13 * height))
    const back = [...points].reverse().map(n => frameAt(n * height, 13 * height))
    assert.deepEqual(forward, expected)
    assert.deepEqual(back, [...expected].reverse())
  }
})

test('scrubbing reaches every frame in order and does not stop or lurch at joins', () => {
  const distance = 13_000
  let previous = 1
  for (let pixel = 1; pixel <= distance; pixel++) {
    const current = frameAt(pixel, distance)
    assert.ok(current === previous || current === previous + 1)
    previous = current
  }
  for (const join of [2500, 5500, 7000, 9500, 11500]) {
    const before = frameAt(join, distance) - frameAt(join - 100, distance)
    const after = frameAt(join + 100, distance) - frameAt(join, distance)
    assert.ok(before > 0 && after > 0 && Math.abs(before - after) <= 1)
  }
})

test('each clip begins and ends inside its own media duration', () => {
  for (const [index, first] of cuts.slice(0, -1).entries()) {
    const end = cuts[index + 1]
    assert.equal(clipAt(first + 1, 'sol').time, 0.5 / 24)
    assert.equal(clipAt(end, 'sol').time, (end - first - 0.5) / 24)
    assert.equal(clipAt(end, 'sol').index, index)
  }
})

test('only the pickup depends on the active phone screen, including in reverse', () => {
  for (const screen of screens) {
    for (const f of [2, 88, 114, 120, 121, 300, frames, 121, 120, 85]) {
      assert.equal(clipAt(f, screen).name, f <= 120 ? screen : clipAt(f, 'sol').name)
    }
    assert.equal(stillAt(90, screen), 'grip-' + screen)
    assert.equal(stillAt(155, screen), 'wake')
  }
})

test('still and motion payoffs are actionable only when their CTA appears', () => {
  for (const still of [true, false]) {
    const first = still ? 657 : 697
    assert.equal(overlayAt(first - 1, still).payoff, false)
    assert.equal(overlayAt(first, still).payoff, true)
    assert.equal(overlayAt(1, still).intro, 1)
    assert.equal(overlayAt(397, still).intro, 0)
    assert.equal(overlayAt(397, still).sample, true)
    assert.equal(overlayAt(frames, still).sample, false)
  }
})

test('the curtain lasts through the printed opening and the promise arrives with coffee', () => {
  assert.equal(overlayAt(192, false).cover, 1)
  assert.equal(overlayAt(211, false).cover, 0)
  assert.equal(overlayAt(216, false).intro, 0)
  assert.equal(overlayAt(669, false).outro, 0)
  assert.equal(overlayAt(710, false).outro, 1)
  assert.equal(overlayAt(214, true).cover, 1)
  assert.equal(overlayAt(215, true).cover, 0)
  assert.equal(overlayAt(657, true).outro, 1)
  for (let frame = 2; frame <= frames; frame++) {
    const prev = overlayAt(frame - 1, false), next = overlayAt(frame, false)
    assert.ok(prev.cover >= next.cover && prev.intro >= next.intro)
    assert.ok(prev.outro <= next.outro)
    assert.equal(next.intro * next.outro, 0)
  }
})

test('the replay date stays with the story until the paper folds away', () => {
  assert.equal(overlayAt(192, false).sample, false)
  assert.equal(overlayAt(193, false).sample, true)
  assert.equal(overlayAt(528, false).sample, true)
  assert.equal(overlayAt(541, false).sample, false)
  assert.equal(overlayAt(500, true).sample, true)
  assert.equal(overlayAt(525, true).sample, false)
})

test('reduced motion scrubs the actual clips in both directions without drift or easing', () => {
  const mode = motionMode(true, { effectiveType: '4g' })
  assert.equal(mode, 'direct')
  assert.equal(motionMode(false), 'full')
  assert.equal(motionMode(true, { saveData: true }), 'lite')
  assert.equal(motionMode(false, { effectiveType: '2g' }), 'lite')
  let current = 1
  for (const next of [13, 26, 50, 75, 87, 97, 106, 116, 126, 126, 105, 89, 1]) {
    current = advanceFrame(current, next, 16, mode)
    assert.equal(current, next)
  }
})

test('full motion eases through a long swipe and the return to the top', () => {
  for (const [from, to] of [[1, 125], [125, 1], [290, 565], [565, 290]]) {
    let current = advanceFrame(from, to, 16, 'full')
    assert.ok(current > Math.min(from, to) && current < Math.max(from, to))
    for (let i = 0; i < 50 && current !== to; i++) {
      const next = advanceFrame(current, to, 16, 'full')
      assert.ok(Math.abs(next - to) < Math.abs(current - to))
      current = next
    }
    assert.equal(current, to)
  }
  assert.equal(advanceFrame(1, frames, 16, 'full'), frames)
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
})

test('every responsive path has local clips and fallback frames within the media budget', () => {
  const root = join(__dirname, '../../../public/boon')
  for (const view of ['tall', 'wide']) {
    for (const screen of screens) {
      const paths = new Set<string>()
      for (let f = 1; f <= frames; f++) {
        paths.add(view + '-' + clipAt(f, screen).name + '.mp4')
        paths.add(view + '-' + stillAt(f, screen) + '.webp')
      }
      let videoBytes = 0
      for (const path of paths) {
        const { size } = statSync(join(root, path))
        assert.ok(size > 0, path)
        if (path.endsWith('.mp4')) videoBytes += size
        else assert.ok(size < 250_000, path)
      }
      assert.ok(videoBytes < 15_000_000, view + ' ' + screen)
    }
  }
})
