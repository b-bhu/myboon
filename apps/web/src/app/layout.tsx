import type { Metadata, Viewport } from 'next'
import '@fontsource-variable/space-grotesk'
import '@fontsource-variable/inter'
import '@fontsource-variable/geist-mono'
import './globals.css'

export const metadata: Metadata = {
  metadataBase: new URL('https://myboon.tech'),
  title: 'MyBoon sticks market context to the next action — understand why it moved, then act in the same app.',
  description:
    'MyBoon sticks market context to the next action — understand why it moved, then act in the same app.',
  openGraph: {
    type: 'website',
    siteName: 'MyBoon',
    url: '/',
    title: 'MyBoon sticks market context to the next action — understand why it moved, then act in the same app.',
    description: 'MyBoon sticks market context to the next action — understand why it moved, then act in the same app.',
    images: [{ url: '/landing/og.png', width: 1200, height: 630, alt: 'MyBoon sticks market context to the next action — understand why it moved, then act in the same app.' }],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@myboonapp',
    title: 'MyBoon sticks market context to the next action — understand why it moved, then act in the same app.',
    description: 'MyBoon sticks market context to the next action — understand why it moved, then act in the same app.',
    images: ['/landing/og.png'],
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className="dark">
      <body
        className="bg-background text-on-background font-body selection:bg-primary-container selection:text-on-primary-container"
      >
        {children}
      </body>
    </html>
  )
}
