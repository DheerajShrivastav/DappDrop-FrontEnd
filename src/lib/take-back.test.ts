import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CLAIM_GRACE_PERIOD_MS,
  leftovers,
  nftsLabel,
  nftsOutcome,
  takeBackBatches,
  takeBackGate,
  type HeldNFT,
  type TakeBackFacts,
} from './take-back'

const CLOSED_AT = 1_790_000_000
const GRACE = CLAIM_GRACE_PERIOD_MS / 1000
const READ_AT = 1_000_000 // this device's clock, deliberately far from the chain's
const facts = (over: Partial<TakeBackFacts> = {}): TakeBackFacts => ({
  status: 'Closed',
  closedAt: CLOSED_AT,
  chainTime: CLOSED_AT + 60,
  readAt: READ_AT,
  tokens: null,
  nfts: null,
  ...over,
})
const nft = (tokenId: number, over: Partial<HeldNFT> = {}): HeldNFT => ({ standard: 'ERC721', token: '0xAa', tokenId: String(tokenId), amount: '1', ...over })

test('after a close, both kinds open exactly 30 days later on the chain’s clock', () => {
  const now = new Date(READ_AT)
  for (const kind of ['tokens', 'nfts'] as const) {
    const early = takeBackGate(facts({ chainTime: CLOSED_AT + GRACE - 1 }), kind, now)
    assert.deepEqual(early, { state: 'waiting', from: new Date((CLOSED_AT + GRACE) * 1000) })
    assert.deepEqual(takeBackGate(facts({ chainTime: CLOSED_AT + GRACE }), kind, now), { state: 'open' })
    // Time that passes while the page is open counts.
    assert.equal(takeBackGate(facts({ chainTime: CLOSED_AT + GRACE - 1 }), kind, new Date(READ_AT + 1000)).state, 'open')
  }
})

test('after a cancel, NFTs are open at once and tokens are not (the cancel refunds them)', () => {
  const f = facts({ status: 'Cancelled', closedAt: 0 })
  assert.equal(takeBackGate(f, 'nfts').state, 'open')
  assert.equal(takeBackGate(f, 'tokens').state, 'not_available')
})

test('nothing can be taken back before the campaign is closed', () => {
  for (const status of ['Draft', 'Open', 'Ended'] as const) {
    assert.equal(takeBackGate(facts({ status, closedAt: 0 }), 'tokens').state, 'not_available')
    assert.equal(takeBackGate(facts({ status, closedAt: 0 }), 'nfts').state, 'not_available')
  }
})

test('leftovers: "none" only when the chain and a complete list agree', () => {
  const t = (left: bigint) => ({ left, decimals: 18, symbol: 'EXAMPLE' })
  assert.equal(leftovers(null), 'unknown')
  assert.equal(leftovers(facts({ tokens: t(BigInt(1)) })), 'some')
  assert.equal(leftovers(facts({ tokens: t(BigInt(0)) })), 'none')
  assert.equal(leftovers(facts({ nfts: { items: [nft(1)], complete: false } })), 'some')
  assert.equal(leftovers(facts({ nfts: { items: [], complete: true } })), 'none')
  assert.equal(leftovers(facts({ nfts: { items: [], complete: false } })), 'unknown')
})

test('one transaction per collection and standard, 100 IDs at most', () => {
  const many = Array.from({ length: 230 }, (_, i) => nft(i))
  const batches = takeBackBatches([...many, nft(7, { token: '0xBb' }), nft(8, { standard: 'ERC1155', amount: '3' }), nft(500, { token: '0xAA' })])
  assert.deepEqual(batches.map((b) => b.length), [100, 100, 31, 1, 1])
  for (const b of batches) assert.equal(new Set(b.map((i) => `${i.standard}${i.token.toLowerCase()}`)).size, 1)
  assert.deepEqual(takeBackBatches([]), [])
})

test('labels name one NFT by its ID and count the rest, copies included', () => {
  assert.equal(nftsLabel([nft(12)]), 'NFT #12')
  assert.equal(nftsLabel([nft(1), nft(2)]), '2 NFTs')
  assert.equal(nftsLabel([nft(70, { standard: 'ERC1155', amount: '3' })]), '3 NFTs')
})

test('the outcome says what came back and what didn’t', () => {
  const a = [nft(1), nft(2)]
  assert.equal(nftsOutcome({ returned: a, left: [] }), '2 NFTs came back to your wallet.')
  assert.equal(nftsOutcome({ returned: a, left: [nft(3)] }, 'You cancelled in your wallet.'), '2 NFTs came back to your wallet. NFT #3 is still in the contract. You cancelled in your wallet.')
  assert.equal(nftsOutcome({ returned: [], left: a }, 'The network didn’t answer.'), 'Nothing came back. The network didn’t answer.')
  assert.equal(nftsOutcome({ returned: [], left: [] }), 'Nothing was left to take back.')
})
