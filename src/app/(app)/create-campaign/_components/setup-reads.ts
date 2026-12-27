import { ethers } from 'ethers'
import {
  CAMPAIGN_STATUSES,
  createdCampaignId,
  getEntrypointReadContract,
  getPinnedNFTModule,
  getTieredTiers,
  getWalletBrowserProvider,
  readNFTsHeld,
} from '@/lib/web3-service'
import type { SetupReads } from './setup-progress'

/** How many of the wallet's newest campaigns are compared when a campaign's number isn't known. */
const NEWEST = 5

/** What `checkSetup` needs to know, read from the blockchain. */
export const setupReads = (wallet: string): SetupReads => ({
  campaign: async (id) => {
    const c = getEntrypointReadContract()
    const [[, status], tasks, cap] = await Promise.all([c.getCampaignHostAndStatus(id), c.getCampaignTaskCount(id), c.getMaxParticipants(id)])
    return { status: CAMPAIGN_STATUSES[Number(status)], tasks: Number(tasks), cap: Number(cap) }
  },
  lockedToken: async (id) => {
    const { token, escrowed } = await getEntrypointReadContract().getERC20Settlement(id)
    return escrowed > BigInt(0) ? token : null
  },
  hasTiers: async (id) => (await getTieredTiers(id)).length > 0,
  nftsHeld: async (id, items) => {
    const nftModule = await getPinnedNFTModule(id)
    return nftModule ? readNFTsHeld(nftModule, id, items) : items.map(() => BigInt(0))
  },
  findCampaign: async (title, startTime, endTime) => {
    const c = getEntrypointReadContract()
    // Copied: ethers' own lists can't be reordered.
    const ids: bigint[] = [...(await c.getCampaignsByHost(wallet))]
    for (const id of ids.slice(-NEWEST).reverse()) {
      const campaign = await c.getCampaign(id)
      if (campaign.name === title && Number(campaign.startTime) === startTime && Number(campaign.endTime) === endTime) return id.toString()
    }
    return null
  },
  transaction: async (hash) => {
    const provider = getEntrypointReadContract().runner as ethers.Provider
    const receipt = await provider.getTransactionReceipt(hash)
    if (receipt) return receipt.status === 1 ? { state: 'confirmed', campaignId: campaignIn(receipt) } : { state: 'failed' }
    // The wallet's own network connection can know it before ours does.
    const sent = (await provider.getTransaction(hash)) ?? (await getWalletBrowserProvider()?.getTransaction(hash).catch(() => null))
    return { state: sent ? 'pending' : 'unknown' }
  },
})

function campaignIn(receipt: ethers.TransactionReceipt): string | null {
  try {
    return createdCampaignId(receipt)
  } catch {
    return null
  }
}

/** Run it unless another tab is already running it for this draft. False when it is. */
export async function runAlone(name: string, run: () => Promise<void>): Promise<boolean> {
  if (!navigator.locks) {
    await run()
    return true
  }
  return navigator.locks.request(name, { ifAvailable: true }, async (lock) => {
    if (lock) await run()
    return !!lock
  })
}
