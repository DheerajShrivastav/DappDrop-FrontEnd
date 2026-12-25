import 'server-only'

import { extraPresets } from './humanity-presets'
import { prisma } from './prisma'
import { attestTaskCompletion } from './signer'
import { hasCompletedTaskOnChain, getEntrypointReadContract } from './web3-service'

/**
 * Proactive HUMANITY_VERIFICATION attestation on OAuth callback — docs/HUMANITY_GATING.md
 * point 3 ("On Humanity OAuth callback: ... for any active humanity-gated tiered campaign the
 * wallet participates in, sign and submit the HUMANITY_VERIFICATION attestation"). Deferred
 * from CP2 to CP1 because it's only reachable once a tiered campaign can actually require
 * HUMANITY_VERIFICATION as a required task — CP1 is what makes that task type meaningful.
 *
 * Why this exists ALONGSIDE the already-working reactive path: HUMANITY_VERIFICATION tasks in
 * ANY campaign (Merkle or tiered) already get attested through the ordinary
 * POST /api/verify-task -> attestTaskCompletion flow once isUserVerified() is true — a
 * participant who visits a campaign and clicks "verify" on the task gets attested exactly like
 * any other task type. This function's job is narrower: fire that same attestation immediately
 * at OAuth-callback time, for the humanity-gated campaigns this wallet has ALREADY JOINED, so
 * the participant doesn't have to visit and click verify in each one again.
 *
 * Only joined campaigns: recording a task for a wallet that isn't a participant yet makes it one
 * (the contract adds it, up to the campaign's participant limit), and joining is the person's
 * choice. The campaign they ran the check from is recorded by the route itself.
 *
 * Scope is bounded to keep this cheap and safe to run inline in the OAuth callback response:
 * only campaigns that are (a) humanity-gated (CampaignCache.humanityGated) AND (b) have an
 * actual HUMANITY_VERIFICATION task in CampaignTaskMetadata, both known from the DB, and then
 * (c) joined on-chain. Tasks that ask for more than the human check are skipped: what passed here
 * doesn't cover them. Whether the campaign ended up tiered vs Merkle doesn't need
 * to be checked here: attesting a HUMANITY_VERIFICATION task is harmless for a Merkle campaign
 * too (it's just a signed "task N complete" record; Merkle enforcement is the tree filter, not
 * this task), so no extra on-chain mode read is needed before deciding whether to attest.
 */

/** Read straight from the chain. An unreadable answer counts as "not joined". */
async function hasJoined(campaignId: number, walletAddress: string): Promise<boolean> {
  try {
    return Boolean(await getEntrypointReadContract().hasParticipated(campaignId, walletAddress))
  } catch (e) {
    console.warn('hasParticipated failed:', { campaignId, error: (e as Error)?.message })
    return false
  }
}

async function isCampaignAttestable(campaignId: number): Promise<boolean> {
  try {
    const c = getEntrypointReadContract()
    const campaign = await c.getCampaign(campaignId)
    const status = Number(campaign.status)
    // 1 = Open, 2 = Ended (CampaignStatus enum) — attestation is meaningless before Open and
    // moot after Closed (claims already frozen/settled by then).
    return status === 1 || status === 2
  } catch {
    return false
  }
}

export type AutoAttestResult = {
  attempted: number
  attested: number
  errors: string[]
}

/**
 * Best-effort, never throws — called from the verify-humanity route AFTER the OAuth
 * verification itself already succeeded and was persisted. A failure here must never turn a
 * successful humanity verification into an error response.
 *
 * @param alreadyHandled the task the request named, which the route records itself
 */
export async function autoAttestHumanityTasksForWallet(
  walletAddress: string,
  alreadyHandled: { campaignId: number; taskIndex: number } | null = null,
): Promise<AutoAttestResult> {
  const result: AutoAttestResult = { attempted: 0, attested: 0, errors: [] }

  let candidates: { campaignId: number; taskIndex: number }[]
  try {
    const gatedCampaigns = await prisma.campaignCache.findMany({
      where: { humanityGated: true },
      select: { campaignId: true },
    })
    if (gatedCampaigns.length === 0) return result

    const tasks = await prisma.campaignTaskMetadata.findMany({
      where: {
        taskType: 'HUMANITY_VERIFICATION',
        campaignId: { in: gatedCampaigns.map((c) => c.campaignId) },
      },
      select: { campaignId: true, taskIndex: true, metadata: true },
    })
    candidates = tasks.filter(
      (t) =>
        extraPresets((t.metadata as { humanityPreset?: unknown } | null)?.humanityPreset).length === 0 &&
        !(t.campaignId === alreadyHandled?.campaignId && t.taskIndex === alreadyHandled.taskIndex),
    )
  } catch (e) {
    result.errors.push(`DB lookup failed: ${(e as Error).message}`)
    return result
  }

  for (const { campaignId, taskIndex } of candidates) {
    if (!(await hasJoined(campaignId, walletAddress))) continue
    result.attempted++
    try {
      const [attestable, alreadyDone] = await Promise.all([
        isCampaignAttestable(campaignId),
        hasCompletedTaskOnChain(campaignId, walletAddress, taskIndex),
      ])
      if (!attestable || alreadyDone) continue

      await attestTaskCompletion({
        campaignId,
        participant: walletAddress,
        taskIndex,
        completed: true,
        evidence: { source: 'humanity-oauth-callback-auto-attest' },
      })
      result.attested++
    } catch (e) {
      // Rate-limit/concurrency errors are expected/benign here (e.g. the participant also
      // clicked "verify" on the task manually at nearly the same moment) — log, don't fail.
      result.errors.push(`campaign ${campaignId} task ${taskIndex}: ${(e as Error).message}`)
    }
  }

  return result
}
