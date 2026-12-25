/**
 * "Take back what's left": when the contract allows it, what is still there, and the words for it.
 * Mirrors withdrawUnclaimedERC20 (CampaignManagement) and withdrawUnclaimedERC721 / ERC1155
 * (NFTSettlementModule). Pure: no ethers, no React, no date-fns; web3-service does the reads and
 * the transactions.
 */
import type { Campaign } from './types'

export const CLAIM_GRACE_PERIOD_MS = 30 * 24 * 60 * 60 * 1000 // CLAIM_GRACE_PERIOD

/** The contract takes at most 100 token IDs in one withdraw call. */
export const TAKE_BACK_BATCH = 100

/** One NFT (or one ERC1155 ID with its amount) the contract still holds for a campaign. */
export type HeldNFT = { standard: 'ERC721' | 'ERC1155'; token: string; tokenId: string; amount: string }

/** What the chain said about a campaign's leftovers, in one read. */
export type TakeBackFacts = {
  status: Campaign['status']
  /** Unix seconds; 0 while the campaign isn't closed. */
  closedAt: number
  /** The latest block's time (unix seconds) and this device's clock (ms) when it was read. */
  chainTime: number
  readAt: number
  /** The token reward, with what is still in the contract. null = no token was locked. */
  tokens: { left: bigint; decimals: number | null; symbol: string | null } | null
  /** The NFTs still in the contract. null = none were deposited. */
  nfts: {
    items: HeldNFT[]
    /** False when only our own records listed the deposits, so one could be missing. */
    complete: boolean
  } | null
}

/** What came back from a run of withdraw transactions. Some can go through and others not. */
export type TakeBackNFTsResult = {
  returned: HeldNFT[]
  txHashes: string[]
  left: HeldNFT[]
  /** Why the rest is still in the contract (the first failure). */
  error?: unknown
}

export type TakeBackGate =
  | { state: 'open' }
  /** Allowed from this moment. */
  | { state: 'waiting'; from: Date }
  /** Not closed or cancelled yet; or tokens after a cancel, which the cancel itself refunds. */
  | { state: 'not_available' }

/** Would the contract accept a withdraw now? Measured on the chain's clock, not this device's. */
export function takeBackGate(
  facts: Pick<TakeBackFacts, 'status' | 'closedAt' | 'chainTime' | 'readAt'>,
  kind: 'tokens' | 'nfts',
  now: Date = new Date(),
): TakeBackGate {
  if (facts.status === 'Cancelled') return { state: kind === 'nfts' ? 'open' : 'not_available' }
  if (facts.status !== 'Closed' || facts.closedAt <= 0) return { state: 'not_available' }
  const from = facts.closedAt * 1000 + CLAIM_GRACE_PERIOD_MS
  const chainNow = facts.chainTime * 1000 + Math.max(0, now.getTime() - facts.readAt)
  return chainNow >= from ? { state: 'open' } : { state: 'waiting', from: new Date(from) }
}

/** Is anything left? `unknown` when nothing was found but the list of deposits may be incomplete. */
export type Leftovers = 'some' | 'none' | 'unknown'

export function leftovers(facts: TakeBackFacts | null | undefined): Leftovers {
  if (!facts) return 'unknown'
  if ((facts.tokens && facts.tokens.left > BigInt(0)) || (facts.nfts && facts.nfts.items.length > 0)) return 'some'
  return facts.nfts && !facts.nfts.complete ? 'unknown' : 'none'
}

/** One group per withdraw transaction: one collection and standard each, at most `size` IDs. */
export function takeBackBatches(items: readonly HeldNFT[], size = TAKE_BACK_BATCH): HeldNFT[][] {
  const groups = new Map<string, HeldNFT[]>()
  for (const it of items) {
    const key = `${it.standard}:${it.token.toLowerCase()}`
    const g = groups.get(key)
    if (g) g.push(it)
    else groups.set(key, [it])
  }
  const out: HeldNFT[][] = []
  for (const g of groups.values()) for (let i = 0; i < g.length; i += size) out.push(g.slice(i, i + size))
  return out
}

/** "NFT #12", "3 NFTs". ERC1155 copies count one by one. */
export function nftsLabel(items: readonly HeldNFT[]): string {
  const n = items.reduce((sum, it) => sum + BigInt(it.amount), BigInt(0))
  if (items.length === 1 && n === BigInt(1)) return `NFT #${items[0].tokenId}`
  return `${n.toLocaleString('en-US')} NFTs`
}

/** What happened, once the transactions are done. `reason` is the mapped message of the failure. */
export function nftsOutcome(r: Pick<TakeBackNFTsResult, 'returned' | 'left'>, reason?: string): string {
  if (r.returned.length === 0 && r.left.length === 0) return 'Nothing was left to take back.'
  if (r.returned.length === 0) return `Nothing came back. ${reason ?? 'Try again.'}`
  const back = `${nftsLabel(r.returned)} came back to your wallet.`
  if (r.left.length === 0) return back
  const left = nftsLabel(r.left)
  return `${back} ${left} ${left.startsWith('NFT #') ? 'is' : 'are'} still in the contract. ${reason ?? ''}`.trim()
}
