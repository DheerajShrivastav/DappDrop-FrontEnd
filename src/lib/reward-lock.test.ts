import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cancelOutcome, rewardLine, rewardLock } from './reward-lock'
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

const line = (over: Partial<CampaignSettlement>, status: 'Open' | 'Cancelled' = 'Open') => rewardLine({ status, settlement: s(over) })
/** `units` of a token with 6 decimals, as the contract and the token report it. */
const usd = (units: string, over: Partial<CampaignSettlement> = {}) => ({ erc20EscrowedNet: units, erc20Decimals: 6, erc20Symbol: 'USDX', ...over })

test('the reward line is the locked amount, in the token’s own units', () => {
  assert.equal(line(usd('2500000000')), '2,500 USDX')
  assert.equal(line(usd('999990000')), '999.99 USDX')
  assert.equal(line(usd('1')), '0.000001 USDX')
  assert.equal(line({ erc20EscrowedNet: '1234567' + '0'.repeat(18), erc20Decimals: 18, erc20Symbol: 'EXAMPLE' }), '1,234,567 EXAMPLE')
  assert.equal(line({ erc20EscrowedNet: '7', erc20Decimals: 0, erc20Symbol: 'POINT' }), '7 POINT')
})

test('without the token’s decimals there is no amount to show', () => {
  assert.equal(line({ erc20EscrowedNet: '2500000000' }), 'Tokens (amount not loaded)')
  assert.equal(line(usd('2500000000', { erc20Decimals: 255 })), 'Tokens (amount not loaded)')
})

test('only a plain symbol goes next to the amount', () => {
  for (const symbol of ['EXAMPLE', 'stETH', 'USDC.e', 'a-b_c+1', '$EXMPL', 'x'.repeat(16)]) assert.equal(line(usd('5000000', { erc20Symbol: symbol })), `5 ${symbol}`)
  for (const symbol of ['', ' ', ',000 USDC', '000', '1INCH', 'A B', 'ＵＳＤ', 'x'.repeat(17), undefined]) assert.equal(line(usd('5000000', { erc20Symbol: symbol })), '5 tokens')
})

test('NFTs are counted when the count is known', () => {
  const nfts = { erc20EscrowedNet: '0', nftModule: MODULE }
  assert.equal(line({ ...nfts, nftCount: 1 }), '1 NFT')
  assert.equal(line({ ...nfts, nftCount: 1200 }), '1,200 NFTs')
  assert.equal(line(nfts), 'NFTs')
  assert.equal(line({ mode: 'NFT' }), 'NFTs')
  assert.equal(line(usd('2500000000', { nftModule: MODULE, nftCount: 3 })), '2,500 USDX + 3 NFTs')
})

test('nothing locked, cancelled and unread each say so', () => {
  assert.equal(line({ erc20EscrowedNet: '0' }), 'No reward locked')
  assert.equal(line({ erc20EscrowedNet: '0' }, 'Cancelled'), 'No reward locked')
  assert.equal(line(usd('2500000000'), 'Cancelled'), 'Sent back to the host')
  assert.equal(line(usd('2500000000', { nftModule: MODULE }), 'Cancelled'), 'NFTs')
  assert.equal(line({}), 'Not available')
  assert.equal(rewardLine({ status: 'Open' }), 'Not available')
})
