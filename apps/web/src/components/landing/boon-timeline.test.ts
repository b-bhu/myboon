import { test } from 'node:test'
import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { advanceFrame, clipAt, cuts, frameAt, frames, lowData, motionMode, overlayAt, screens, slowTransfer, stillAt } from './boon-timeline'

test('even a small scroll leaves the opening, clamped at both ends', () => {
  assert.equal(frameAt(-12, 6800), 1)
  assert.equal(frameAt(0, 6800), 1)
  assert.equal(frameAt(0.5, 6800), 2)
  assert.equal(frameAt(3400, 6800), 397)
  assert.equal(frameAt(7000, 6800), 792)
  assert.equal(frameAt(10, 0), 1)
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
    const first = still ? 657 : 724
    assert.equal(overlayAt(first - 1, still).payoff, false)
    assert.equal(overlayAt(first, still).payoff, true)
    assert.equal(overlayAt(1, still).intro, 1)
    assert.equal(overlayAt(397, still).intro, 0)
    assert.equal(overlayAt(397, still).sample, true)
    assert.equal(overlayAt(frames, still).sample, false)
  }
})

test('reduced motion scrubs the actual clips in both directions without drift or autoplay', () => {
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
