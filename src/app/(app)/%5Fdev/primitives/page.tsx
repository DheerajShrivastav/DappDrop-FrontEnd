import type { Metadata } from 'next'
import { onlyForFixtures } from '@/lib/fixtures-allowed'
import { PrimitivesGallery } from './gallery'

/**
 * /_dev/primitives: the 08-site primitives gallery, for visual QA only.
 *
 * NEVER shipped as a page in production: a production build (`next build`, NODE_ENV=production,
 * inlined at build time) renders the app's 404 here, and the gates check that
 * (tests/landing/gates.spec.ts, "app shell"). The folder is `%5Fdev` because Next.js treats
 * `_dev` as a private (unroutable) folder; `%5F` is the URL-encoded underscore.
 */
export const metadata: Metadata = {
  title: 'Primitives · DappDrop',
  robots: { index: false, follow: false },
}

// Asked for each request, so one build can serve both the 404 and the fixtures.
export const dynamic = 'force-dynamic'

export default function PrimitivesPage() {
  onlyForFixtures()
  return <PrimitivesGallery />
}
