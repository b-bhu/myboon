import type { Metadata } from 'next'
import QRCode from 'qrcode'
import { STORE_URL } from '@/components/downloads/ua'
import BoonLanding from '@/components/landing/BoonLanding'
import { colors } from '@/lib/tokens'

const title = 'MyBoon · Understand why markets move. Act in the same app.'
const description = 'Catch up on the stories behind crypto price moves, follow new developments and open Solana apps from the same place.'
const images = [{ url: '/boon/share.jpg', width: 1280, height: 800, alt: 'gm. What’d I miss? A Solana story in the MyBoon Feed.' }]

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: '/' },
  openGraph: { type: 'website', siteName: 'MyBoon', url: '/', title, description, images },
  twitter: { card: 'summary_large_image', site: '@myboonapp', title, description, images },
}

export default async function Home() {
  const qrSvg = await QRCode.toString(STORE_URL, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 4,
    color: { dark: colors.walletCore, light: colors.bone },
  })
  return <BoonLanding qrSvg={qrSvg} />
}
