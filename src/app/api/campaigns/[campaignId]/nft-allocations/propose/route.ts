import { NextResponse } from 'next/server'
import { verifyWalletSession } from '@/app/lib/dal'
import { requireCampaignHost } from '@/lib/require-host'
import { proposeNFTAllocation } from '@/lib/nft-allocation'
import { AllocationError } from '@/lib/allocation'

/** Seconds. Reading and confirming every participant takes a while on a large campaign. */
export const maxDuration = 60

/**
 * POST /api/campaigns/:campaignId/nft-allocations/propose — NFT counterpart of
 * .../allocations/propose (BR-M1/M3, host-review trigger). Host-only: runs the NFT allocation
 * pipeline for an Ended campaign and persists a new PROPOSED MerkleTree(rewardKind=NFT)
 * version for the host to review before publishing (setNFTMerkleRoot) themselves.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
) {
  const { campaignId: campaignIdRaw } = await params
  const campaignId = parseInt(campaignIdRaw, 10)
  if (isNaN(campaignId)) {
    return NextResponse.json({ error: 'Invalid campaignId' }, { status: 400 })
  }

  let walletAddress: string
  try {
    ;({ walletAddress } = await verifyWalletSession())
  } catch {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  try {
    await requireCampaignHost(campaignId, walletAddress)
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 403 })
  }

  // The host's separate "nobody will be paid" confirmation, after a first answer that nobody qualified.
  const body = await request.json().catch(() => null)

  try {
    const result = await proposeNFTAllocation(campaignId, { confirmEmpty: body?.confirmEmpty === true })
    return NextResponse.json({ success: true, allocation: result })
  } catch (e: any) {
    if (e instanceof AllocationError) {
      return NextResponse.json({ error: e.message, ...e.details }, { status: 422 })
    }
    console.error('[nft-allocations/propose] error:', e)
    return NextResponse.json({ error: 'Failed to propose NFT allocation' }, { status: 500 })
  }
}
