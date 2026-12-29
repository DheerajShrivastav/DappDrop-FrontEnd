import type { Metadata } from 'next'
import { onlyForFixtures } from '@/lib/fixtures-allowed'
import '../../campaign/[id]/campaign.css'
import { CampaignFixtures } from './fixtures'

/**
 * /_dev/campaign?state=<key>: the campaign page in every wallet-only state (connected, host,
 * claimable, claimed…), on EXAMPLE data, for screenshots and the dev-server gates.
 *
 * NEVER shipped in production: a production build renders the app's 404 here (gated in
 * tests/landing/app-campaign.gates.spec.ts), like /_dev/primitives. `%5Fdev` because Next treats
 * `_dev` as a private folder.
 */
export const metadata: Metadata = {
  title: 'Campaign fixtures · DappDrop',
  robots: { index: false, follow: false },
}

// Asked for each request, so one build can serve both the 404 and the fixtures.
export const dynamic = 'force-dynamic'

export default function CampaignFixturesPage() {
  onlyForFixtures()
  return <CampaignFixtures />
}
