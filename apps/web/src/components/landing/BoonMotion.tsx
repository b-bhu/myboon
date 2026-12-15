'use client'

import { useEffect, useRef, type RefObject } from 'react'
import { mountMotion } from './boon-motion'
import s from './BoonOpening.module.css'

export default function BoonMotion({ track }: { track: RefObject<HTMLDivElement | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const poster = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (track.current && canvas.current && poster.current) {
      return mountMotion(track.current, canvas.current, poster.current)
    }
  }, [track])

  return (
    <>
      <picture>
        <source media="(max-aspect-ratio: 1/1)" srcSet="/boon/tall-sol.webp" />
        {/* A native picture selects exactly one pre-sized asset before hydration. */}
        <img ref={poster} className="absolute inset-0 h-full w-full" src="/boon/wide-sol.webp"
          alt="Boon sleeps behind a Seeker showing a Solana headline and its price chart in MyBoon."
          width="1664" height="1040" fetchPriority="high" />
      </picture>
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-hidden="true" />
      <div className={s.cover} aria-hidden="true" />
    </>
  )
}
