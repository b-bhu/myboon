'use client'

import { useRef, useState, type CSSProperties } from 'react'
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

export default function BoonLanding() {
  const track = useRef<HTMLDivElement>(null)
  const [paused, setPaused] = useState(false)

  function toggleRotation() {
    track.current?.dispatchEvent(new Event(paused ? 'boon-resume' : 'boon-pause'))
    setPaused(!paused)
  }

  return (
    <div className={s.page} style={colorVars as CSSProperties}>
      <a href="#try" className={s.skip}>Skip the animation</a>
      <main id="top">
        <div ref={track} className={s.track}>
          <div className={s.viewport}>
            <div className={s.stage}>
              <BoonMotion track={track} />
              <div className={s.intro}>
                <h1><span>gm.</span> What’d I miss?</h1>
                <p>Understand why crypto moved.<br />Act in the same app.</p>
              </div>
              <header className={s.header}>
                <span className="sr-only">MyBoon</span>
                <span className={s.sample} aria-hidden>Dec 7 · Replay</span>
                <a href={STORE_URL} className={s.install}>Get MyBoon <Arrow /></a>
              </header>
              <a className={s.payoff} href={STORE_URL} aria-label="Get MyBoon on the Solana dApp Store" />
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
              <button
                type="button"
                className={s.motion}
                onClick={() => track.current?.dispatchEvent(new Event('boon-motion'))}
              >
                <span>Full animation</span>
                <span>Use defaults</span>
              </button>
            </div>
          </div>
        </div>
        <section id="try" className={s.summary} tabIndex={-1} aria-labelledby="caught-up">
          <div>
            <h2 id="caught-up">Every move has a story.</h2>
            <p>Bitcoin rallied hours before the White House called for a rate cut. The MyBoon Feed puts headlines, posts and price moves in order so you can see what happened first. Then open apps like Jupiter and Phoenix right inside MyBoon.</p>
            <a className={s.source} href={`${X_URL}/status/2129752886628520022`}>Read the December 7 post on X <Arrow /></a>
          </div>
          <a href={STORE_URL} className={s.install}>Get MyBoon <Arrow /></a>
        </section>
      </main>
      <footer className={s.footer}>
        <span>© 2026 MyBoon · Illustrated example · Not financial advice.</span>
        <nav aria-label="MyBoon links">
          <a href={X_URL}>X @myboonapp</a>
          <PolicyLinks />
        </nav>
      </footer>
    </div>
  )
}
