import type { Metadata } from 'next'
import { onlyForFixtures } from '@/lib/fixtures-allowed'
import { CreateCampaignFixture } from './fixture'

/**
 * /_dev/create-campaign?state=…: the /create-campaign gate and wizard in wallet-only states, with
 * example data, for screenshots and visual QA (08-site phase 2). Like /_dev/primitives, a
 * production build renders the app's 404 here (gated in tests/landing/app-create.gates.spec.ts).
 */
export const metadata: Metadata = {
  title: 'Create campaign fixture · DappDrop',
  robots: { index: false, follow: false },
}

// Asked for each request, so one build can serve both the 404 and the fixtures.
export const dynamic = 'force-dynamic'

export default async function CreateCampaignFixturePage({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  onlyForFixtures()
  const { state } = await searchParams
  return <CreateCampaignFixture state={state ?? 'index'} />
}
