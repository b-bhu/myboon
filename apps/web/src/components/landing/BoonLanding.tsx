'use client'

import { useRef, type CSSProperties } from 'react'
import { PolicyLinks } from '@/components/policy/PolicyLinks'
import { colorVars } from '@/lib/tokens'
import BoonMotion from './BoonMotion'
import { stillSrc, travelScreens } from './boon-timeline'
import { STORE_URL, X_URL } from './data'
import s from './BoonLanding.module.css'

function Arrow() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M4 16 16 4M5 4h11v11" />
    </svg>
  )
}

function Panel({ scene, alt }: { scene: string; alt: string }) {
  return (
    <picture>
      <source media="(max-aspect-ratio: 1/1)" srcSet={stillSrc('tall', scene)} />
      <img src={stillSrc('wide', scene)} loading="lazy" decoding="async" alt={alt} />
    </picture>
  )
}

export default function BoonLanding({ qrSvg }: { qrSvg: string }) {
  const track = useRef<HTMLDivElement>(null)

  return (
    <div className={s.page} style={{ ...colorVars, '--screens': travelScreens } as CSSProperties}>
      <main id="top">
        <div ref={track} className={s.track}>
          <div className={s.viewport}>
            <div className={s.stage}>
              <div className={s.opening}>
                <BoonMotion track={track} />
                <div className={s.dawn} aria-hidden="true" />
                <div className={s.sleep} aria-hidden="true"><i>z</i><i>z</i><i>z</i></div>
                <div className={s.intro}>
                  <h1><span>gm.</span> What’d I miss?</h1>
                  <p>Understand why markets move.<br /> Act in the same app.</p>
                </div>
                <header className={s.header}>
                  <span className="sr-only">MyBoon</span>
                  <a href={STORE_URL} className={s.install}>Get MyBoon <Arrow /></a>
                </header>
              </div>
              <div className={s.stills}>
                <Panel scene="noise" alt="Bitcoin jumped 7%. The headline and the group chat point to a rate-cut call." />
                <Panel scene="story" alt="The MyBoon Feed puts the developments in order. Bitcoin rose before the headline." />
                <Panel scene="why" alt="The rate-cut call came about three hours later. Watch the upcoming Fed decision." />
                <Panel scene="market" alt="Boon opens the Bitcoin market in Phoenix from MyBoon." />
              </div>
              <p className="sr-only">
                Boon wakes up and picks up his Seeker. The MyBoon Feed brings a Bitcoin chart,
                headlines and social posts into one developing story. In this example,
                the rally started before the White House called for a rate cut. Boon opens Phoenix
                from MyBoon, then settles back with his coffee.
              </p>
              <div className={s.ending}>
                <div className={s.coffee}><Panel scene="coffee" alt="" /></div>
                <section id="try" className={s.payoff} aria-labelledby="promise">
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
                      <p className={s.platform}>For Solana Mobile</p>
                    </div>
                  </div>
                </section>
              </div>
            </div>
            <div className={s.hint}>
              <svg width="17" height="19" viewBox="0 0 17 19" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="M8.5 1v16m-7-7 7 7 7-7" />
              </svg>
              <span>Scroll to wake Boon</span>
            </div>
            <div className={s.progress} aria-hidden="true" />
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
