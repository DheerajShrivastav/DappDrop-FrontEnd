import { NextRequest, NextResponse } from 'next/server'
import type { CampaignCache } from '@prisma/client'
import { UTApi } from 'uploadthing/server'
import config from '@/app/config'
import { verifyWalletSession } from '@/app/lib/dal'
import { extractFileKeyFromUrl, isHttpsUrl } from '@/lib/cover-image'
import { prisma } from '@/lib/prisma'
import {
  checkCampaignHost,
  hostCheckUnavailableResponse,
  ONCHAIN_STATUS_DRAFT,
  type HostCheck,
} from '@/lib/require-host'
import { isUploadTokenValid } from '@/lib/upload-token'
import { getEntrypointReadContract } from '@/lib/web3-service'

const utapi = new UTApi()

/** What a campaign without a saved row counts as (the column defaults in schema.prisma). */
const POLICY_DEFAULTS = { humanityGated: false, allocationPolicy: 'EQUAL_SPLIT' }

/** The reply to anyone but the campaign's host. */
function refusal(check: Exclude<HostCheck, { kind: 'host' }>): NextResponse {
  if (check.kind === 'unauthenticated') {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }
  if (check.kind === 'unavailable') return hostCheckUnavailableResponse(check)
  return NextResponse.json(
    { error: 'Only this campaign’s host can change its details.' },
    { status: 403 },
  )
}

/** Campaign numbers start again with every deployment, so a row may describe another campaign. */
const isCurrentDeployment = (row: CampaignCache): boolean =>
  row.contractAddress.toLowerCase() === config.campaignFactoryAddress.toLowerCase()

/**
 * Remove the uploaded cover this campaign no longer shows, unless another campaign shows it too.
 * Never fails the request: by now the row is saved.
 */
async function deleteReplacedCover(row: CampaignCache): Promise<void> {
  const fileKey = row.imageUrl && extractFileKeyFromUrl(row.imageUrl)
  if (!fileKey) return
  try {
    const shownElsewhere = await prisma.campaignCache.findFirst({
      where: { id: { not: row.id }, imageUrl: { contains: fileKey } },
      select: { id: true },
    })
    if (!shownElsewhere) await utapi.deleteFiles(fileKey)
  } catch (e) {
    console.warn('[campaign-image] could not delete a replaced cover:', e)
  }
}

// POST — save a campaign's cover, descriptions, reward name and allocation policy. HOST-ONLY.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ campaignId: string }> }
) {
  try {
    const campaignId = parseInt((await params).campaignId)
    if (isNaN(campaignId)) {
      return NextResponse.json({ error: 'Invalid campaignId' }, { status: 400 })
    }

    const host = await checkCampaignHost(campaignId, verifyWalletSession)
    if (host.kind !== 'host') return refusal(host)

    const {
      imageUrl,
      uploadToken,
      shortDescription,
      longDescription,
      rewardType,
      rewardName,
      humanityGated,
      allocationPolicy,
    } = await request.json()

    if (typeof imageUrl !== 'string' || !isHttpsUrl(imageUrl)) {
      return NextResponse.json(
        { error: 'Use an https:// link for the image.' },
        { status: 400 },
      )
    }

    const metadataFields: Partial<CampaignCache> = {}
    if (shortDescription && typeof shortDescription === 'string') metadataFields.shortDescription = shortDescription
    if (longDescription && typeof longDescription === 'string') metadataFields.longDescription = longDescription
    if (rewardType && typeof rewardType === 'string') metadataFields.rewardType = rewardType
    // v0.6.0 allocation policy metadata (BR-G2) — set once at creation, consumed by the
    // allocation pipeline (src/lib/allocation.ts) at tree-build time.
    if (typeof humanityGated === 'boolean') metadataFields.humanityGated = humanityGated
    if (allocationPolicy && typeof allocationPolicy === 'string') metadataFields.allocationPolicy = allocationPolicy
    if (rewardName && typeof rewardName === 'string') metadataFields.rewardName = rewardName

    const row = await prisma.campaignCache.findFirst({ where: { campaignId } })
    const saved = row && isCurrentDeployment(row) ? row : null

    // An uploaded file can be the cover only of its uploader's campaigns, which is also what lets
    // us delete the file when the cover changes. A link to any other site needs no token.
    const fileKey = extractFileKeyFromUrl(imageUrl)
    if (
      fileKey &&
      imageUrl !== saved?.imageUrl &&
      !isUploadTokenValid(uploadToken, fileKey, host.walletAddress)
    ) {
      return NextResponse.json(
        { error: 'This image was uploaded by another wallet. Upload it yourself, or use a link from another site.' },
        { status: 403 },
      )
    }

    // Participants join on these terms, so they are fixed once the campaign opens.
    const current = saved ?? POLICY_DEFAULTS
    const next = { ...current, ...metadataFields }
    if (
      host.status !== ONCHAIN_STATUS_DRAFT &&
      (next.humanityGated !== current.humanityGated || next.allocationPolicy !== current.allocationPolicy)
    ) {
      return NextResponse.json(
        { error: '“Verified humans only” and how rewards are split can only be set before the campaign opens.' },
        { status: 409 },
      )
    }

    let campaign: CampaignCache
    if (saved) {
      campaign = await prisma.campaignCache.update({
        where: { id: saved.id },
        data: { imageUrl, ...metadataFields, lastSyncedAt: new Date() },
      })
      if (saved.imageUrl && extractFileKeyFromUrl(saved.imageUrl) !== fileKey) {
        await deleteReplacedCover(saved)
      }
    } else {
      let onChain
      try {
        onChain = await getEntrypointReadContract().getCampaign(campaignId)
      } catch (e) {
        console.error('[campaign-image] could not read the campaign from chain:', e)
        return NextResponse.json(
          { error: 'Could not read the campaign from the network. Please try again.' },
          { status: 503 },
        )
      }
      // Every field, so nothing is kept from a row that belongs to an earlier deployment.
      const data = {
        contractAddress: config.campaignFactoryAddress,
        title: onChain.name || `Campaign ${campaignId}`,
        description: `Campaign hosted by ${onChain.host}`,
        hostAddress: onChain.host,
        isActive: Number(onChain.status) === 1, // 1 = Open status
        imageUrl,
        shortDescription: null,
        longDescription: null,
        tags: [],
        featuredUntil: null,
        rewardType: null,
        rewardName: null,
        ...POLICY_DEFAULTS,
        hiddenFromDiscovery: false,
        hiddenReason: null,
        ...metadataFields,
        lastSyncedAt: new Date(),
      }
      campaign = row
        ? await prisma.campaignCache.update({ where: { id: row.id }, data })
        : await prisma.campaignCache.create({ data: { campaignId, ...data } })
    }

    return NextResponse.json({
      success: true,
      campaignId: campaign.campaignId,
      imageUrl: campaign.imageUrl,
    })
  } catch (error) {
    console.error('[campaign-image] saving failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// GET endpoint to retrieve campaign image
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ campaignId: string }> }
) {
  try {
    const resolvedParams = await params
    const campaignId = parseInt(resolvedParams.campaignId)

    if (isNaN(campaignId)) {
      return NextResponse.json({ error: 'Invalid campaignId' }, { status: 400 })
    }

    const campaign = await prisma.campaignCache.findFirst({
      where: { campaignId },
      select: {
        campaignId: true,
        imageUrl: true,
        shortDescription: true,
        longDescription: true,
        rewardType: true,
        rewardName: true,
        hiddenFromDiscovery: true,
      },
    })

    if (!campaign) {
      return NextResponse.json({ error: 'Campaign not found' }, { status: 404 })
    }

    return NextResponse.json({
      campaignId: campaign.campaignId,
      imageUrl: campaign.imageUrl,
      shortDescription: campaign.shortDescription,
      longDescription: campaign.longDescription,
      rewardType: campaign.rewardType,
      rewardName: campaign.rewardName,
      hiddenFromDiscovery: campaign.hiddenFromDiscovery,
    })
  } catch (error) {
    console.error('Error fetching campaign image:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

// DELETE — remove a campaign's cover. HOST-ONLY.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ campaignId: string }> }
) {
  try {
    const campaignId = parseInt((await params).campaignId)
    if (isNaN(campaignId)) {
      return NextResponse.json({ error: 'Invalid campaignId' }, { status: 400 })
    }

    const host = await checkCampaignHost(campaignId, verifyWalletSession)
    if (host.kind !== 'host') return refusal(host)

    const row = await prisma.campaignCache.findFirst({ where: { campaignId } })
    if (!row?.imageUrl || !isCurrentDeployment(row)) {
      return NextResponse.json(
        { error: 'Campaign has no image to delete' },
        { status: 404 },
      )
    }

    await prisma.campaignCache.update({
      where: { id: row.id },
      data: { imageUrl: null, lastSyncedAt: new Date() },
    })
    await deleteReplacedCover(row)

    return NextResponse.json({ success: true, message: 'Image deleted successfully' })
  } catch (error) {
    console.error('[campaign-image] deleting failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
