import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { CampaignFormValues } from './campaign-form'
import { checkSetup, isRewardLocked, nftBatches, stepsLeft, type Setup, type SetupReads, type SetupStep } from './setup-progress'

const TOKEN = '0x51e2c0f3a4b5c6d7e8f9a0b1c2d3e4f5b8a907bd' as const
const now = new Date('2026-12-27T10:00:00Z')
const at = (days: number) => now.getTime() / 1000 + days * 86_400

const form = (reward: Partial<CampaignFormValues['reward']> = {}, over: Partial<CampaignFormValues> = {}) =>
  ({
    title: 'Example quest',
    reward: { type: 'ERC20', tokenAddress: TOKEN, amount: '100', settlementMode: 'MERKLE', rankTiers: [], scoreTiers: [], taskPoints: [], ...reward },
    ...over,
  }) as CampaignFormValues
const nfts = (n: number) => form({ type: 'ERC721', nftStandard: 'ERC1155', tokenAddress: TOKEN, tokenIds: Array.from({ length: n }, (_, i) => i + 1).join(','), tokenAmounts: Array(n).fill('3').join(',') } as never)
const setup = (done: SetupStep[], sending: Setup['sending'] = null, campaignId: string | null = '12'): Setup => ({ campaignId, startTime: at(-1), endTime: at(6), done, sending })

/** A blockchain where only the campaign exists, unless told otherwise. */
const reads = (over: { [K in keyof SetupReads]?: SetupReads[K] } = {}): SetupReads => ({
  campaign: async () => ({ status: 'Draft', tasks: 0, cap: 0 }),
  lockedToken: async () => null,
  hasTiers: async () => false,
  nftsHeld: async (_, items) => items.map(() => BigInt(0)),
  findCampaign: async () => null,
  transaction: async () => ({ state: 'unknown' }),
  ...over,
})
const check = (s: Setup, r: SetupReads = reads(), data = form()) => checkSetup(s, data, r, now)
const hash = '0xabc'

test('the steps a campaign needs, in order', () => {
  assert.deepEqual(stepsLeft(null, form()), ['create', 'tasks', 'fund'])
  assert.deepEqual(stepsLeft(null, form({ settlementMode: 'RANK_TIERED' }, { maxParticipants: '50' as never })), ['create', 'tasks', 'fund', 'tiers', 'cap'])
  assert.deepEqual(stepsLeft(setup(['create', 'nfts:0']), nfts(250)), ['tasks', 'nfts:100', 'nfts:200'])
  assert.deepEqual(stepsLeft(setup(['create', 'tasks', 'fund']), form()), [])
})

test('NFTs go in parts of 100', () => {
  assert.deepEqual(nftBatches(nfts(250).reward).map((b) => [b.step, b.ids.length, b.ids[0], b.amounts.length]), [['nfts:0', 100, '1', 100], ['nfts:100', 100, '101', 100], ['nfts:200', 50, '201', 50]])
  assert.deepEqual(nftBatches(form().reward), [])
})

test('the reward is fixed from its first part on', () => {
  assert.equal(isRewardLocked(setup(['create', 'tasks'])), false)
  assert.equal(isRewardLocked(setup(['create', 'fund'])), true)
  assert.equal(isRewardLocked(setup(['create', 'nfts:100'])), true)
})

test('what the blockchain has is done, whatever was noted', async () => {
  const all = reads({ campaign: async () => ({ status: 'Draft', tasks: 2, cap: 50 }), lockedToken: async () => TOKEN, hasTiers: async () => true })
  assert.deepEqual(await check(setup(['create']), all), { state: 'ready', setup: setup(['create', 'tasks', 'cap', 'fund', 'tiers']), lockedToken: TOKEN })
  // And what was confirmed stays done while the network we read from is a block behind.
  assert.deepEqual(await check(setup(['create', 'tasks', 'fund'])), { state: 'ready', setup: setup(['create', 'tasks', 'fund']), lockedToken: null })
})

test('a payment is never repeated on a guess', async () => {
  const paying = (h?: string) => setup(['create', 'tasks'], { step: 'fund', hash: h })
  const tx = (state: 'pending' | 'failed' | 'unknown') => reads({ transaction: async () => ({ state }) })
  const again = { state: 'ready', setup: setup(['create', 'tasks']), lockedToken: null }
  const paid = { state: 'ready', setup: setup(['create', 'tasks', 'fund']), lockedToken: null }

  assert.deepEqual(await check(paying(hash), tx('pending')), { state: 'confirming' })
  assert.deepEqual(await check(paying(hash), tx('failed')), again)
  assert.deepEqual(await check(paying(hash), tx('unknown')), { state: 'unsure' })
  assert.deepEqual(await check(paying()), { state: 'unsure' })
  assert.deepEqual(await check(paying(hash), reads({ transaction: async () => ({ state: 'confirmed', campaignId: null }) })), paid)
  // No trace of the transaction, but the pool is there.
  assert.deepEqual(await check(paying(), reads({ lockedToken: async () => TOKEN })), { ...paid, lockedToken: TOKEN })
})

test('tasks and NFTs are asked about too; tiers and the cap can simply be sent again', async () => {
  const sending = (step: SetupStep) => check(setup(['create'], { step }), reads(), nfts(100))
  assert.deepEqual(await sending('tasks'), { state: 'unsure' })
  assert.deepEqual(await sending('nfts:0'), { state: 'unsure' })
  assert.equal((await sending('tiers')).state, 'ready')
  assert.equal((await sending('cap')).state, 'ready')
})

test('a part of the NFTs counts once all of its copies are there', async () => {
  const held = (n: (id: number) => number) => reads({ nftsHeld: async (_, items) => items.map((i) => BigInt(n(Number(i.tokenId)))) })
  const done = async (r: SetupReads) => {
    const result = await check(setup(['create', 'tasks']), r, nfts(150))
    return result.state === 'ready' && result.setup?.done.slice(2)
  }
  assert.deepEqual(await done(held((id) => (id <= 100 ? 3 : 0))), ['nfts:0'])
  assert.deepEqual(await done(held((id) => (id === 7 ? 2 : 3))), ['nfts:100'])
})

test('a page closed while the campaign was created', async () => {
  const creating = (h?: string) => setup([], { step: 'create', hash: h }, null)
  const found = { state: 'ready', setup: setup(['create']), lockedToken: null }
  const seen: unknown[] = []
  const byName = reads({ findCampaign: async (...args) => (seen.push(args), '12') })

  assert.deepEqual(await check(creating(hash), reads({ transaction: async () => ({ state: 'confirmed', campaignId: '12' }) })), found)
  assert.deepEqual(await check(creating(), byName), found)
  assert.deepEqual(seen, [['Example quest', at(-1), at(6)]])
  assert.deepEqual(await check(creating()), { state: 'unsure' })
  // Refused, or never asked for: there's no campaign.
  const none = { state: 'ready', setup: null, lockedToken: null }
  assert.deepEqual(await check(creating(hash), reads({ transaction: async () => ({ state: 'failed' }) })), none)
  assert.deepEqual(await check(setup([], null, null)), none)
})

test('a campaign that was opened, cancelled or ran out of time', async () => {
  for (const status of ['Open', 'Cancelled']) {
    assert.deepEqual(await check(setup(['create']), reads({ campaign: async () => ({ status, tasks: 1, cap: 0 }) })), { state: 'over', status })
  }
  assert.deepEqual(await checkSetup(setup(['create']), form(), reads(), new Date(at(6) * 1000)), { state: 'ended' })
})

test('nothing is assumed when the blockchain can’t be read', async () => {
  await assert.rejects(check(setup(['create']), reads({ lockedToken: async () => Promise.reject(new Error('offline')) })))
})
