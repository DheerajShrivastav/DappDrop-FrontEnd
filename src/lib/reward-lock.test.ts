import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cancelOutcome, rewardLock } from './reward-lock'
import type { CampaignSettlement } from './types'

const MODULE = '0x' + '5'.repeat(40)
const s = (over: Partial<CampaignSettlement>): CampaignSettlement => ({ mode: 'UNSET', ...over })

test('tokens or deposited NFTs count as a locked reward', () => {
  assert.equal(rewardLock(s({ erc20EscrowedNet: '1' })), 'locked')
  assert.equal(rewardLock(s({ erc20EscrowedNet: '0', nftModule: MODULE })), 'locked')
  assert.equal(rewardLock(s({ mode: 'NFT' })), 'locked')
  // The contract keeps the total after a sweep, so a finished campaign still reads as locked.
  assert.equal(rewardLock(s({ mode: 'MERKLE_ERC20', erc20EscrowedNet: '500', erc20Swept: true })), 'locked')
})

test('zero tokens and no NFTs is "none", whatever payout was chosen', () => {
  assert.equal(rewardLock(s({ erc20EscrowedNet: '0' })), 'none')
  assert.equal(rewardLock(s({ mode: 'RANK_TIERED', erc20EscrowedNet: '0' })), 'none')
})

test('missing or unreadable facts are "unknown", never "none"', () => {
  assert.equal(rewardLock(undefined), 'unknown')
  assert.equal(rewardLock(s({})), 'unknown')
  assert.equal(rewardLock(s({ erc20EscrowedNet: 'n/a' })), 'unknown')
})

test('after a cancel: tokens went back, NFTs wait for the host', () => {
  assert.equal(cancelOutcome(s({ erc20EscrowedNet: '5' })), 'tokens_refunded')
  assert.equal(cancelOutcome(s({ erc20EscrowedNet: '0', nftModule: MODULE })), 'nfts_to_take_back')
  assert.equal(cancelOutcome(s({ erc20EscrowedNet: '5', nftModule: MODULE })), 'nfts_to_take_back')
  assert.equal(cancelOutcome(s({ erc20EscrowedNet: '0' })), 'nothing_locked')
  assert.equal(cancelOutcome(undefined), 'unknown')
})
