/**
 * What the chain says is locked for a campaign, on its own so web3-service, the status model and
 * every page read the same answer. Pure: no ethers, no React, no date-fns.
 */
import { formatTokenAmount } from './reward-plan'
import type { Campaign, CampaignSettlement } from './types'

/**
 * - `locked`: tokens or NFTs were locked in the contract for this campaign. They may since have
 *   been claimed, refunded or taken back;
 * - `none`: nothing was ever locked;
 * - `unknown`: the facts didn't load. Callers must not read that as either of the others.
 */
export type RewardLock = 'locked' | 'none' | 'unknown'

/** The reward line, in place of a reward name, when nothing is locked. */
export const NO_REWARD_LOCKED = 'No reward locked'

type LockFacts = Pick<CampaignSettlement, 'mode' | 'erc20EscrowedNet' | 'nftModule'>

/** Tokens locked for the campaign (null = not known). The contract keeps the total after claims and refunds. */
function tokensLocked(s: LockFacts): boolean | null {
  if (s.erc20EscrowedNet === undefined) return null
  try {
    return BigInt(s.erc20EscrowedNet) > BigInt(0)
  } catch {
    return null
  }
}

/** NFTs were deposited: the contract pins a campaign's NFT module at the first deposit, never before. */
function nftsDeposited(s: LockFacts): boolean {
  return Boolean(s.nftModule) || s.mode === 'NFT'
}

/** What the lists filter by. */
export const rewardHasTokens = (s: LockFacts | undefined): boolean => Boolean(s && tokensLocked(s))
export const rewardHasNFTs = (s: LockFacts | undefined): boolean => Boolean(s && nftsDeposited(s))

export function rewardLock(s: LockFacts | undefined): RewardLock {
  if (!s) return 'unknown'
  if (nftsDeposited(s)) return 'locked'
  const tokens = tokensLocked(s)
  return tokens === null ? 'unknown' : tokens ? 'locked' : 'none'
}

/**
 * Where the reward is after a cancel. The contract sends tokens back in the cancel itself; NFTs
 * stay in it until the host takes them back.
 */
export type CancelOutcome = 'tokens_refunded' | 'nfts_to_take_back' | 'nothing_locked' | 'unknown'

export function cancelOutcome(s: LockFacts | undefined): CancelOutcome {
  const lock = rewardLock(s)
  if (lock === 'none') return 'nothing_locked'
  if (lock === 'unknown') return 'unknown'
  return nftsDeposited(s!) ? 'nfts_to_take_back' : 'tokens_refunded'
}

type LineFacts = LockFacts & Pick<CampaignSettlement, 'erc20Symbol' | 'erc20Decimals' | 'nftCount'>

/**
 * What a campaign pays, from the contract's own figures: "1,000 EXAMPLE", "3 NFTs". The amount is
 * everything locked for it, after the protocol fee; the contract doesn't lower it as people claim.
 */
export function rewardLine({ status, settlement: s }: { status: Campaign['status']; settlement?: LineFacts }): string {
  const lock = rewardLock(s)
  if (lock === 'none') return NO_REWARD_LOCKED
  if (!s || lock === 'unknown') return 'Not available'
  const nfts = nftsDeposited(s) && (s.nftCount ? `${s.nftCount.toLocaleString('en-US')} NFT${s.nftCount === 1 ? '' : 's'}` : 'NFTs')
  if (status === 'Cancelled') return nfts || 'Sent back to the host'
  return [tokensLocked(s) && tokenLine(s), nfts].filter(Boolean).join(' + ')
}

function tokenLine({ erc20EscrowedNet, erc20Decimals, erc20Symbol = '' }: LineFacts): string {
  if (erc20Decimals === undefined || erc20Decimals > 36) return 'Tokens (amount not loaded)'
  // A token can call itself anything. Only a plain symbol goes next to the amount, so it can't read
  // as part of the number; the campaign page links the token's address.
  const name = /^[A-Za-z$][A-Za-z0-9$._+-]{0,15}$/.test(erc20Symbol) ? erc20Symbol : 'tokens'
  return `${formatTokenAmount(BigInt(erc20EscrowedNet!), erc20Decimals)} ${name}`
}
