import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DRAFT_MAX_AGE_MS, deleteDraft, hasContent, readDraft, saveDraft, type DraftContent } from './draft-store'
import { defaultScheduleState } from '@/lib/campaign-schedule'
import { draftKey, setupIn } from '@/lib/unfinished-campaign'
import type { Setup } from './setup-progress'

const memory = () => {
  const items = new Map<string, string>()
  return { items, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) }
}
const now = new Date('2026-12-27T10:00:00Z')
const draft = (over: Partial<DraftContent> = {}): DraftContent => ({
  step: 2,
  aiPrompt: 'Example is a lending protocol.',
  schedule: { ...defaultScheduleState(now), startMode: 'scheduled' },
  values: {
    title: 'Example quest',
    shortDescription: '',
    description: '',
    imageUrl: 'https://example.com/a.png',
    humanityGated: true,
    tasks: [{ type: 'JOIN_DISCORD', description: '', discordInviteLink: 'https://discord.gg/example' }],
    reward: { type: 'ERC20', tokenAddress: '0x' as `0x${string}`, amount: '', settlementMode: 'RANK_TIERED', rankTiers: [{ startRank: 1, endRank: 10, amount: '5' }] },
  },
  nftRows: [{ id: '4', qty: '10' }],
  cover: { url: 'https://example.com/f/1', token: 't' },
  setup: null,
  ...over,
})
const key = draftKey({ chainId: 11155111, contract: '0xAB', wallet: '0xCD' })

test('a half-filled form comes back as it was, with real dates', () => {
  const storage = memory()
  assert.equal(saveDraft(storage, key, draft(), now), true)
  assert.deepEqual(readDraft(storage, key, now), { draft: { ...draft(), savedAt: now }, expired: null })
})

test('each wallet, contract and chain has its own draft, however the address is written', () => {
  assert.equal(key, draftKey({ chainId: 11155111, contract: '0xab', wallet: '0xcd' }))
  assert.equal(new Set([key, draftKey({ chainId: 1, contract: '0xab', wallet: '0xcd' }), draftKey({ chainId: 11155111, contract: '0xef', wallet: '0xcd' }), draftKey({ chainId: 11155111, contract: '0xab', wallet: '0xef' })]).size, 4)
})

test('what the form can’t show counts as no draft', () => {
  const storage = memory()
  const none = { draft: null, expired: null }
  assert.deepEqual(readDraft(storage, key, now), none)
  assert.deepEqual(readDraft(null, key, now), none)
  saveDraft(storage, key, draft(), now)
  const good = JSON.parse(storage.items.get(key)!)
  const broken = [{ ...good, version: 99 }, { ...good, values: {} }, { ...good, schedule: null }, { ...good, savedAt: 'x' }, { ...good, values: { ...good.values, tasks: [{ type: 'OTHER', description: '' }] } }]
  for (const text of ['', '{', '[]', ...broken.map((b) => JSON.stringify(b))]) {
    storage.items.set(key, text)
    assert.deepEqual(readDraft(storage, key, now), none, text.slice(0, 60))
  }
})

test('a draft is kept for 30 days', () => {
  const storage = memory()
  saveDraft(storage, key, draft(), now)
  const after = (ms: number) => readDraft(storage, key, new Date(now.getTime() + ms))
  assert.equal(after(DRAFT_MAX_AGE_MS).draft?.values.title, 'Example quest')
  assert.equal(after(DRAFT_MAX_AGE_MS + 1).draft, null)
  assert.deepEqual(after(DRAFT_MAX_AGE_MS + 1).expired?.cover, draft().cover)
  deleteDraft(storage, key)
  assert.equal(storage.items.size, 0)
})

test('a campaign that’s being set up stays until it’s done, and other pages can find it', () => {
  const storage = memory()
  const setup: Setup = { campaignId: '12', startTime: 1, endTime: 2, done: ['create', 'nfts:100'], sending: { step: 'nfts:0', hash: '0x1' } }
  saveDraft(storage, key, draft({ setup }), now)
  assert.deepEqual(readDraft(storage, key, new Date(now.getTime() + 2 * DRAFT_MAX_AGE_MS)).draft?.setup, setup)
  assert.deepEqual(setupIn(storage.getItem(key)), { campaignId: '12' })
  saveDraft(storage, key, draft({ setup: { ...setup, campaignId: null } }), now)
  assert.deepEqual(setupIn(storage.getItem(key)), { campaignId: null })
  saveDraft(storage, key, draft(), now)
  for (const text of [storage.getItem(key), null, '{', '[]']) assert.equal(setupIn(text), null)
})

test('a draft saved before setups were kept still opens', () => {
  const storage = memory()
  const { setup: _, ...before } = draft()
  storage.setItem(key, JSON.stringify({ ...before, version: 1, savedAt: now }))
  assert.equal(readDraft(storage, key, now).draft?.setup, null)
})

test('a browser that won’t keep it says so', () => {
  const full = { ...memory(), setItem: () => { throw new Error('QuotaExceededError') } }
  assert.equal(saveDraft(full, key, draft(), now), false)
  assert.equal(saveDraft(null, key, draft(), now), false)
})

test('an untouched form is not a draft; another step alone doesn’t make it one', () => {
  const empty = draft()
  const later = { ...empty.schedule, customEnd: new Date(now.getTime() + 1), preset: 7 as const }
  assert.equal(hasContent({ ...empty, step: 3, schedule: later }, empty), false)
  assert.equal(hasContent({ ...empty, aiPrompt: 'Example' }, empty), true)
  assert.equal(hasContent({ ...empty, schedule: { ...empty.schedule, preset: 14 } }, empty), true)
  assert.equal(hasContent({ ...empty, values: { ...empty.values, title: 'x' } }, empty), true)
})
