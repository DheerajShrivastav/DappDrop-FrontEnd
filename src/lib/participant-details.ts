import 'server-only'

import { countsAsHuman } from './humanity-person'
import { prisma } from './prisma'
import { getCampaignParticipantAddresses } from './web3-service'

export interface ParticipantDetails {
  walletAddress: string
  discordUsername: string | null
  telegramUsername: string | null
  humanityVerified: boolean
}

/**
 * Who joined a campaign, with the accounts they linked for its tasks. For the campaign's host only:
 * the caller checks that first. There is no API route for this on purpose.
 */
export async function getParticipantDetails(campaignId: number): Promise<ParticipantDetails[]> {
  const participants = await getCampaignParticipantAddresses(String(campaignId))
  if (participants.length === 0) return []
  const wallets = participants.map((a) => a.toLowerCase())

  const [users, socials] = await Promise.all([
    prisma.user.findMany({
      where: { walletAddress: { in: wallets } },
      select: { walletAddress: true, humanityVerified: true, humanityIdHash: true },
    }),
    // A task's id is "<campaign>-<task index>": the dash keeps campaign 1 apart from 10, 11, 12…
    prisma.socialVerification.findMany({
      where: { userAddress: { in: wallets }, taskId: { startsWith: `${campaignId}-` } },
      select: { userAddress: true, platform: true, proofData: true },
    }),
  ])

  const human = new Map(users.map((u) => [u.walletAddress.toLowerCase(), countsAsHuman(u)]))
  const username = (wallet: string, platform: string) => {
    const row = socials.find((s) => s.userAddress.toLowerCase() === wallet && s.platform.toUpperCase() === platform)
    const proof = row?.proofData as { username?: unknown } | null | undefined
    return typeof proof?.username === 'string' ? proof.username : null
  }

  return participants.map((walletAddress) => {
    const wallet = walletAddress.toLowerCase()
    return {
      walletAddress,
      discordUsername: username(wallet, 'DISCORD'),
      telegramUsername: username(wallet, 'TELEGRAM'),
      humanityVerified: human.get(wallet) ?? false,
    }
  })
}
