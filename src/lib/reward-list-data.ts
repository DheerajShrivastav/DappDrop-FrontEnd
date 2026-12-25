import 'server-only'

import { prisma } from './prisma'
import { ParticipantsIncompleteError } from './participants'
import { filterQualifyingParticipants } from './reward-qualification'
import { isHumanityVerifiedDurable } from './humanity-service'
import { getEntrypointReadContract, readParticipantsForRewardList } from './web3-service'
import {
  incompleteParticipantsMessage,
  nobodyQualifiedMessage,
  type NobodyQualifiedReason,
} from './reward-list-rules'

/** A reward list can't be built, with a message for the host. `details` go to the page as they are. */
export class AllocationError extends Error {
  constructor(
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

type Qualifying = { address: string; tasksCompleted: number }

/** Wallets we signed a completed task for in this campaign. Only candidates: the contract confirms
 * each one, so rows for another contract's campaign with the same number do no harm. */
async function attestedWallets(campaignId: number): Promise<string[]> {
  try {
    const rows = await prisma.attestationRecord.findMany({
      where: { campaignId, completed: true },
      select: { participant: true },
      distinct: ['participant'],
    })
    return rows.map((r) => r.participant)
  } catch (e) {
    console.warn('[reward-list] could not read our own records of participants:', e)
    return []
  }
}

/**
 * Who earned a place on this campaign's reward list, for tokens and NFTs alike: every participant
 * the contract counts, minus those who didn't finish every required task, minus (when the campaign
 * asks for it) those not verified as human. Throws an AllocationError when the participants can't
 * all be read, or when nobody qualifies and the host hasn't confirmed an empty list.
 */
export async function collectQualifyingWallets(
  campaignId: number,
  { humanityGated, confirmEmpty }: { humanityGated: boolean; confirmEmpty: boolean },
): Promise<{ qualifying: Qualifying[]; excludedForHumanity: string[] }> {
  let participants: Awaited<ReturnType<typeof readParticipantsForRewardList>>
  try {
    participants = await readParticipantsForRewardList(String(campaignId), await attestedWallets(campaignId))
  } catch (e) {
    console.error('[reward-list] could not read every participant:', e)
    throw new AllocationError(
      e instanceof ParticipantsIncompleteError
        ? incompleteParticipantsMessage(e.found, e.total)
        : 'We couldn’t read this campaign’s participants just now. Nothing was changed. Try again in a few minutes.',
      { code: 'INCOMPLETE' },
    )
  }
  if (participants.length === 0) {
    throw new AllocationError(
      'Nobody joined this campaign, so it doesn’t need a list. Choose “Close campaign”, then cancel it to get the reward back right away.',
    )
  }

  // Every REQUIRED task (optional ones don't count) — see reward-qualification.ts. The completions
  // were just read from the contract, so its reader answers from those.
  const completed = new Map(participants.map((p) => [p.address, p.completed]))
  const finished = await filterQualifyingParticipants(campaignId, participants, {
    getCampaign: (id) => getEntrypointReadContract().getCampaign(id),
    hasCompletedTask: async (_id, address, taskIndex) => completed.get(address)?.[taskIndex] ?? false,
  })

  // PRIMARY humanity-gating enforcement (docs/HUMANITY_GATING.md point 1): for a gated
  // campaign, exclude every wallet not durably Humanity-verified from the leaf set. A wallet
  // with no leaf is mathematically unable to claim — no gas, no signature, no new trust; the
  // on-chain root commitment does all the work. This is the strongest enforcement point, which
  // is exactly why it must use the DURABLE status read (isHumanityVerifiedDurable), NOT the
  // TTL-bounded courtesy read (isUserVerified) the relayer uses: excluding a wallet here is
  // permanent for this allocation, so a merely-aged cache must never masquerade as "unverified"
  // and strip a genuinely-verified human of rewards they earned. Revoked wallets (their
  // humanityVerified flipped false) are naturally excluded from this and every future build.
  let qualifying: Qualifying[] = finished
  const excludedForHumanity: string[] = []
  if (humanityGated) {
    const verified = await Promise.all(finished.map((p) => isHumanityVerifiedDurable(p.address)))
    qualifying = finished.filter((_, i) => verified[i])
    excludedForHumanity.push(...finished.filter((_, i) => !verified[i]).map((p) => p.address))
  }

  if (qualifying.length === 0 && !confirmEmpty) {
    const reason: NobodyQualifiedReason = finished.length === 0 ? 'nobody_finished' : 'nobody_verified'
    throw new AllocationError(nobodyQualifiedMessage(reason, participants.length, finished.length), {
      code: 'NOBODY_QUALIFIED',
      reason,
      unverified: excludedForHumanity,
    })
  }
  if (qualifying.length > 0 && confirmEmpty) {
    throw new AllocationError(
      `${qualifying.length === 1 ? '1 wallet qualifies' : `${qualifying.length} wallets qualify`} now, so an empty list would leave them out. Propose the list again.`,
    )
  }
  return { qualifying, excludedForHumanity }
}
