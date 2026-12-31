import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mountMotion } from './boon-motion'
import { openingClip, stillSrc } from './boon-timeline'

// Drive media events independently of the clock. In particular, a full
// frame may arrive long after the last scroll event, or after a reversal.
class Video {
  src = ''
  readyState = 0
  currentTime = 0
  onloadeddata?: () => void
  onseeked?: () => void
  onerror?: () => void
  load() {}
  removeAttribute() { this.src = '' }
  ready() {
    this.readyState = 2
    this.onloadeddata?.()
    this.onseeked?.()
  }
}

function player(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const videos: Video[] = []
  const draws: Video[] = []
  let position = 0
  const window = Object.assign(new EventTarget(), { setTimeout, clearTimeout })
  const globals = {
    window, HTMLVideoElement: Video, Image: class {},
    document: { createElement: () => {
      const video = new Video()
      videos.push(video)
      return video
    } },
    navigator: { connection: Object.assign(new EventTarget(), { downlink: 1, effectiveType: '3g' }) },
    matchMedia: (query: string) => Object.assign(new EventTarget(), { matches: query.includes('reduced-motion') }),
    requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(() => fn(Date.now()), 1),
    cancelAnimationFrame: clearTimeout,
  }
  let dispose: ReturnType<typeof mountMotion>
  const restore: Array<() => void> = []
  t.after(() => {
    dispose?.()
    for (const reset of restore) reset()
  })
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    restore.push(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  const track = {
    dataset: {}, style: { setProperty() {} },
    firstElementChild: { clientHeight: 1000 }, offsetHeight: 13600,
    getBoundingClientRect: () => ({ top: -position }),
  } as unknown as HTMLElement
  const canvas = {
    style: {}, getContext: () => ({ drawImage: (video: Video) => draws.push(video) }),
  } as unknown as HTMLCanvasElement
  dispose = mountMotion(track, canvas, { complete: true } as HTMLImageElement)
  return {
    videos, draws,
    scroll(y: number) {
      position = y
      window.dispatchEvent(new Event('scroll'))
      t.mock.timers.tick(1)
    },
    clip(path: string) {
      const found = videos.find(video => video.src.split('?')[0] === '/boon/' + path + '.mp4')
      assert.ok(found, path)
      return found
    },
  }
}

test('the poster, grip still and both video qualities share the same opening revision', t => {
  const { clip, scroll } = player(t)
  const revision = (url: string) => new URL(url, 'https://myboon.tech').searchParams.get('v')
  const full = clip('wide-' + openingClip)
  const current = revision(full.src)
  assert.ok(current)
  for (const view of ['wide', 'tall'] as const) {
    assert.equal(revision(stillSrc(view, openingClip)), current)
    assert.equal(revision(stillSrc(view, 'grip-' + openingClip)), current)
  }
  scroll(100)
  full.onerror?.()
  assert.equal(revision(clip('compact/wide-' + openingClip).src), current)
})

test('desktop ignores a slow network hint and loads one scene ahead after the first seek', t => {
  const { scroll, clip, videos } = player(t)
  const opening = clip('wide-sol')
  scroll(100)
  assert.equal(videos.length, 1)
  opening.ready()
  clip('wide-1')
  assert.equal(videos.length, 2)
})

test('a delayed full video replaces the temporary clip at the latest frame without another scroll', t => {
  const { scroll, clip, draws } = player(t)
  scroll(4163)
  const full = clip('wide-2')
  t.mock.timers.tick(700)
  const backup = clip('compact/wide-2')
  backup.ready()
  scroll(4490)
  backup.onseeked?.()
  assert.equal(draws.at(-1), backup)
  full.ready()
  assert.equal(draws.at(-1), full)
  assert.equal(full.currentTime, backup.currentTime)
  assert.equal(backup.src, '')
  clip('wide-3')
})

test('a failed download retries while paused and a chapter change cancels obsolete retries', t => {
  const { scroll, clip, videos, draws } = player(t)
  scroll(4163)
  clip('wide-2').onerror?.()
  clip('compact/wide-2').ready()
  t.mock.timers.tick(1600)
  const retry = clip('wide-2')
  retry.ready()
  assert.equal(draws.at(-1), retry)
  retry.onerror?.()
  scroll(8250)
  const apps = clip('wide-4')
  apps.ready()
  const count = videos.length
  t.mock.timers.tick(7000)
  assert.equal(videos.length, count)
  assert.equal(draws.at(-1), apps)
})
