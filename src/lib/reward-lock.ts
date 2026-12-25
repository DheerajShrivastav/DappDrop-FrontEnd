/**
 * What the chain says is locked for a campaign, on its own so web3-service, the status model and
 * every page read the same answer. Pure: no ethers, no React, no date-fns.
 */
import type { CampaignSettlement } from './types'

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
