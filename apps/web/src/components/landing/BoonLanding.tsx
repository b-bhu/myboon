'use client'

import { useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { PolicyLinks } from '@/components/policy/PolicyLinks'
import { colorVars } from '@/lib/tokens'
import BoonMotion from './BoonMotion'
import { STORE_URL, X_URL } from './data'
import s from './BoonLanding.module.css'

function Arrow() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M4 16 16 4M5 4h11v11" />
    </svg>
  )
}

export default function BoonLanding({ qrSvg }: { qrSvg: string }) {
  const track = useRef<HTMLDivElement>(null)
  const payoff = useRef<HTMLElement>(null)
  const [paused, setPaused] = useState(false)

  function skip(event: MouseEvent<HTMLAnchorElement>) {
    if (!track.current?.dataset.motion) return
    event.preventDefault()
    track.current.dispatchEvent(new Event('boon-skip'))
    payoff.current?.focus({ preventScroll: true })
  }

  function toggleRotation() {
    track.current?.dispatchEvent(new Event(paused ? 'boon-resume' : 'boon-pause'))
    setPaused(!paused)
  }

  return (
    <div className={s.page} style={colorVars as CSSProperties}>
      <a href="#try" className={s.skip} onClick={skip}>Skip the animation</a>
      <main id="top">
        <div ref={track} className={s.track}>
          <div className={s.viewport}>
            <div className={s.stage}>
              <BoonMotion track={track} />
              <h1 className={s.intro}><span>gm.</span> What’d I miss?</h1>
              <header className={s.header}>
                <span className="sr-only">MyBoon</span>
                <span className={s.sample} aria-hidden>Dec 7 · Replay</span>
                <a href={STORE_URL} className={s.install}>Get MyBoon <Arrow /></a>
              </header>
              <p className="sr-only">
                Boon wakes up and picks up his Seeker. The MyBoon Feed brings a Bitcoin chart,
                headlines and social posts into one developing story. In this December 7 replay,
                the rally started before the White House called for a rate cut. Boon opens Phoenix
                from MyBoon, then settles back with his coffee.
              </p>
              <section id="try" className={s.payoff} tabIndex={-1} ref={payoff} aria-labelledby="promise">
                <h2 id="promise">
                  Understand why <br />markets move.
                  <span> Act in the same app.</span>
                </h2>
                <div className={s.download}>
                  <div
                    role="img"
                    aria-label="Scan to open MyBoon in the Solana dApp Store"
                    className={s.qr}
                    dangerouslySetInnerHTML={{ __html: qrSvg }}
                  />
                  <div>
                    <a href={STORE_URL} className={s.install}>Get MyBoon <Arrow /></a>
                    <p className={s.scan}>Scan with your Seeker</p>
                  </div>
                </div>
              </section>
            </div>
            <div className={s.hint}>
              <svg width="17" height="19" viewBox="0 0 17 19" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="M8.5 1v16m-7-7 7 7 7-7" />
              </svg>
              <span>Scroll to wake Boon</span>
              <button
                type="button"
                className={s.toggle}
                aria-pressed={paused}
                aria-label={paused ? 'Resume screen rotation' : 'Pause screen rotation'}
                onClick={toggleRotation}
              >
                <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
                  <path d={paused ? 'M4 1.5 14 8 4 14.5Z' : 'M3 2h3.5v12H3zm6.5 0H13v12H9.5z'} />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </main>
      <footer className={s.footer}>
        <span>© 2026 MyBoon · Not financial advice.</span>
        <nav aria-label="MyBoon links">
          <a href={X_URL}>X @myboonapp</a>
          <PolicyLinks />
        </nav>
      </footer>
    </div>
  )
}
