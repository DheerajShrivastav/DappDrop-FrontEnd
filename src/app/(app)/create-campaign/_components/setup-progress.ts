import { nftKey } from '@/lib/nft-key'
import type { CampaignFormValues } from './campaign-form'
import { nftItems } from './campaign-save'

/**
 * How far the setup of a campaign is: several transactions, any of which can be cut short by a
 * closed tab. It's kept with the draft, and the blockchain is asked before anything is sent again:
 * tasks, tokens and NFTs that are sent twice are added twice. Apart from the component, and given
 * its reads, so it can be tested.
 */

/** The contract takes up to 100 NFTs at a time. */
export const NFT_BATCH = 100

/** `nfts:100` is the batch that starts with the 101st NFT. */
export type SetupStep = 'create' | 'tasks' | 'fund' | 'tiers' | 'cap' | `nfts:${number}`

export type Setup = {
  /** Null while it isn't known: the page was closed before the campaign was confirmed. */
  campaignId: string | null
  /** As sent to the contract (unix seconds). Fixed from then on. */
  startTime: number
  endTime: number
  done: SetupStep[]
  /** The wallet was asked for this one and we haven't seen it confirmed. No hash: it may not have been sent. */
  sending: { step: SetupStep; hash?: string } | null
}

export type SetupReads = {
  campaign: (id: string) => Promise<{ status: string; tasks: number; cap: number }>
  /** The token whose pool is locked for this campaign, or null. */
  lockedToken: (id: string) => Promise<string | null>
  hasTiers: (id: string) => Promise<boolean>
  /** How many copies of each NFT the contract holds for this campaign. */
  nftsHeld: (id: string, items: { tokenAddress: string; standard: string; tokenId: string }[]) => Promise<bigint[]>
  /** This wallet's campaign with that name, start and end. */
  findCampaign: (title: string, startTime: number, endTime: number) => Promise<string | null>
  transaction: (hash: string) => Promise<{ state: 'confirmed'; campaignId: string | null } | { state: 'failed' | 'pending' | 'unknown' }>
}

export type SetupCheck =
  /** Carry on from here. `setup` null: the campaign was never created. */
  | { state: 'ready'; setup: Setup | null; lockedToken: string | null }
  /** The last transaction is on its way: wait. */
  | { state: 'confirming' }
  /** It can't be told whether the last transaction was sent: ask the host. */
  | { state: 'unsure' }
  /** Still a draft, but its end time has passed. */
  | { state: 'ended' }
  /** Not a draft any more: opened or cancelled somewhere else. */
  | { state: 'over'; status: string }

/** Sending these again replaces what was set, so they need no question. */
const REPEATABLE: SetupStep[] = ['tiers', 'cap']

export const isDone = (setup: Setup | null, step: SetupStep): boolean => !!setup?.done.includes(step)
/** The reward can't be changed once any of it is locked. */
export const isRewardLocked = (setup: Setup | null): boolean => !!setup?.done.some((s) => s === 'fund' || s.startsWith('nfts:'))

export type NFTBatch = { step: SetupStep; ids: string[]; amounts: string[] }
export function nftBatches(reward: CampaignFormValues['reward']): NFTBatch[] {
  if (reward.type !== 'ERC721') return []
  const { ids, amounts } = nftItems(reward)
  return Array.from({ length: Math.ceil(ids.length / NFT_BATCH) }, (_, i) => {
    const at = i * NFT_BATCH
    return { step: `nfts:${at}` as const, ids: ids.slice(at, at + NFT_BATCH), amounts: amounts.slice(at, at + NFT_BATCH) }
  })
}

/** The transactions this campaign still needs, in order. Saving its details comes after them. */
export function stepsLeft(setup: Setup | null, data: Pick<CampaignFormValues, 'reward' | 'maxParticipants'>): SetupStep[] {
  const { reward, maxParticipants } = data
  const all: SetupStep[] = [
    'create',
    'tasks',
    ...(reward.type === 'ERC20' ? (['fund'] as const) : nftBatches(reward).map((b) => b.step)),
    ...(reward.type === 'ERC20' && reward.settlementMode !== 'MERKLE' ? (['tiers'] as const) : []),
    ...(Number(maxParticipants) > 0 ? (['cap'] as const) : []),
  ]
  return all.filter((s) => !isDone(setup, s))
}

/** The step, as it's named to the host: “Next: …”. */
export const stepName = (step: SetupStep | undefined): string => {
  switch (step) {
    case 'create':
      return 'create the campaign'
    case 'tasks':
      return 'add the tasks'
    case 'fund':
      return 'lock the reward'
    case 'tiers':
      return 'set the reward tiers'
    case 'cap':
      return 'set the participant cap'
    case undefined:
      return 'save the details'
    default:
      return 'deposit the NFTs'
  }
}

/** What the blockchain says about this setup. Rejects when it can't be read. */
export async function checkSetup(setup: Setup, data: CampaignFormValues, reads: SetupReads, now = new Date()): Promise<SetupCheck> {
  const { sending } = setup
  const tx = sending?.hash ? await reads.transaction(sending.hash) : null
  if (tx?.state === 'pending') return { state: 'confirming' }

  const done = new Set(setup.done)
  let { campaignId } = setup
  if (!campaignId) {
    campaignId = (tx?.state === 'confirmed' ? tx.campaignId : null) ?? (await reads.findCampaign(data.title, setup.startTime, setup.endTime))
    if (!campaignId) return !sending || tx?.state === 'failed' ? { state: 'ready', setup: null, lockedToken: null } : { state: 'unsure' }
    done.add('create')
  } else if (sending && tx?.state === 'confirmed') {
    done.add(sending.step)
  }

  const [campaign, lockedToken, hasTiers] = await Promise.all([reads.campaign(campaignId), reads.lockedToken(campaignId), reads.hasTiers(campaignId)])
  if (campaign.status !== 'Draft') return { state: 'over', status: campaign.status }
  if (campaign.tasks > 0) done.add('tasks')
  if (campaign.cap > 0) done.add('cap')
  if (lockedToken) done.add('fund')
  if (hasTiers) done.add('tiers')
  for (const batch of await heldBatches(campaignId, data.reward, reads)) done.add(batch)

  if (sending && !done.has(sending.step) && !REPEATABLE.includes(sending.step) && tx?.state !== 'failed') return { state: 'unsure' }
  if (now.getTime() >= setup.endTime * 1000) return { state: 'ended' }
  return { state: 'ready', setup: { ...setup, campaignId, done: [...done], sending: null }, lockedToken }
}

/** The batches whose NFTs are all in the contract. */
async function heldBatches(campaignId: string, reward: CampaignFormValues['reward'], reads: SetupReads): Promise<SetupStep[]> {
  const batches = nftBatches(reward)
  if (reward.type !== 'ERC721' || batches.length === 0) return []
  const items = batches.flatMap((b) => b.ids.map((tokenId) => ({ tokenAddress: reward.tokenAddress, standard: reward.nftStandard, tokenId })))
  const held = new Map((await reads.nftsHeld(campaignId, items)).map((n, i) => [nftKey(items[i]), n]))
  return batches
    .filter((b) => b.ids.every((tokenId, i) => (held.get(nftKey({ tokenAddress: reward.tokenAddress, tokenId })) ?? BigInt(0)) >= BigInt(b.amounts[i])))
    .map((b) => b.step)
}
