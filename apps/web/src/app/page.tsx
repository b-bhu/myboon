import type { Metadata } from 'next'
import BoonLanding from '@/components/landing/BoonLanding'

const title = 'MyBoon · Understand why crypto moved. Act in the same app.'
const description = 'Catch up on the stories behind crypto price moves, follow new developments and open Solana apps from the same place.'
const images = [{ url: '/boon/share.jpg', width: 1280, height: 800, alt: 'gm. What’d I miss? A Solana story in the MyBoon Feed.' }]

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: '/' },
  openGraph: { type: 'website', siteName: 'MyBoon', url: '/', title, description, images },
  twitter: { card: 'summary_large_image', site: '@myboonapp', title, description, images },
}

export default function Home() {
  return <BoonLanding />
}
