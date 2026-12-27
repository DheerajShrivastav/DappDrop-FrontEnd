import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getCampaignStatus, type CampaignDisplayState, type CampaignStatusInput } from '@/lib/campaign-status'
import { dateRange, hostPlan, ribbonStops } from './campaign-model'

const D = 24 * 60 * 60 * 1000
const NOW = new Date('2026-10-16T12:00:00Z')
const at = (ms: number) => new Date(NOW.getTime() + ms)
const ROOT = '0x' + 'ab'.repeat(32)
const ZERO = '0x' + '00'.repeat(32)
const base: CampaignStatusInput = { status: 'Open', startDate: at(-3 * D), endDate: at(3 * D), participants: 11 }

// One example per display state (list campaign), mirroring the primitives gallery.
const CASES: [CampaignDisplayState, CampaignStatusInput][] = [
  ['draft', { ...base, status: 'Draft' }],
  ['upcoming', { ...base, startDate: at(2 * D), endDate: at(9 * D) }],
  ['open', base],
  ['ended_unrecorded', { ...base, startDate: at(-20 * D), endDate: at(-2 * D) }],
  ['ended_finalizing', { ...base, status: 'Ended', endDate: at(-2 * D), settlement: { mode: 'MERKLE_ERC20', erc20MerkleRoot: ZERO } }],
  ['overdue_fallback', { ...base, status: 'Ended', endDate: at(-20 * D), settlement: { mode: 'MERKLE_ERC20', erc20MerkleRoot: ZERO } }],
  ['allocations_published', { ...base, status: 'Ended', endDate: at(-2 * D), settlement: { mode: 'MERKLE_ERC20', erc20MerkleRoot: ROOT, erc20RootPublishedAt: at(-6 * 60 * 60 * 1000) } }],
  ['claims_open', { ...base, status: 'Ended', endDate: at(-3 * D), settlement: { mode: 'MERKLE_ERC20', erc20MerkleRoot: ROOT, erc20RootPublishedAt: at(-2 * D) } }],
  ['closed_claimable', { ...base, status: 'Closed', endDate: at(-9 * D), settlement: { mode: 'MERKLE_ERC20', erc20MerkleRoot: ROOT, erc20RootPublishedAt: at(-8 * D), closedAt: at(-1 * D) } }],
  ['closed_no_claimants', { ...base, status: 'Closed', participants: 0, endDate: at(-9 * D), settlement: { mode: 'MERKLE_ERC20', closedAt: at(-1 * D) } }],
  ['swept', { ...base, status: 'Closed', endDate: at(-60 * D), settlement: { mode: 'MERKLE_ERC20', erc20MerkleRoot: ROOT, erc20Swept: true } }],
  ['cancelled', { ...base, status: 'Cancelled' }],
]

test('the cases cover every display state', () => {
  for (const [state, input] of CASES) assert.equal(getCampaignStatus(input, NOW).state, state)
})

test('ribbon: exactly one stop is "now", and it moves forward with the lifecycle', () => {
  let last = -1
  for (const [state, input] of CASES) {
    const stops = ribbonStops(input, getCampaignStatus(input, NOW))
    assert.equal(stops.filter((s) => s.state === 'now').length, 1, state)
    if (state === 'cancelled') continue
    assert.equal(stops.length, 6, state)
    const i = stops.findIndex((s) => s.state === 'now')
    assert.ok(i >= last, `${state} goes backwards`)
    last = i
    // Everything before "now" is past; everything after is later.
    stops.forEach((s, j) => assert.equal(s.state, j < i ? 'past' : j === i ? 'now' : 'later'))
  }
})

test('ribbon: the open stop says when it ends; the 24 h stop is current inside the review', () => {
  const open = ribbonStops(base, getCampaignStatus(base, NOW))
  assert.match(open.find((s) => s.state === 'now')!.label, /^Open · ends \d+ \w+$/)
  const review = CASES.find(([s]) => s === 'allocations_published')![1]
  assert.equal(ribbonStops(review, getCampaignStatus(review, NOW)).find((s) => s.state === 'now')!.label, 'List public · 24 h')
})

test('ribbon: ranked and by-points campaigns have no list stop', () => {
  const tiered: CampaignStatusInput = { ...base, status: 'Ended', endDate: at(-1 * D), settlement: { mode: 'RANK_TIERED' } }
  const stops = ribbonStops(tiered, getCampaignStatus(tiered, NOW))
  assert.equal(stops.length, 5)
  assert.ok(!stops.some((s) => /List/.test(s.label)))
  assert.equal(stops.find((s) => s.state === 'now')!.label, 'Claims open')
})

test('host plan: the current step follows the state; the close guard holds only with participants and no list', () => {
  const expectNow: Partial<Record<CampaignDisplayState, string | null>> = {
    draft: 'opened',
    open: 'ended',
    ended_unrecorded: 'ended',
    ended_finalizing: 'list',
    overdue_fallback: 'list',
    allocations_published: 'review',
    claims_open: 'close',
    closed_claimable: 'reclaim',
    swept: null,
  }
  for (const [state, input] of CASES) {
    if (!(state in expectNow)) continue
    const plan = hostPlan(input, getCampaignStatus(input, NOW))
    const now = plan.steps.find((s) => s.state === 'now')
    assert.equal(now?.key ?? null, expectNow[state], state)
    assert.equal(plan.steps.length, 7)
    assert.equal(plan.closeBlocked, state === 'ended_finalizing' || state === 'overdue_fallback', state)
  }
  // Nobody joined: closing is allowed (the dialog offers "Cancel campaign instead").
  const empty = { ...CASES.find(([s]) => s === 'ended_finalizing')![1], participants: 0 }
  assert.equal(hostPlan(empty, getCampaignStatus(empty, NOW)).closeBlocked, false)
})

test('host plan: tiered campaigns skip the list and review steps and are never close-guarded', () => {
  const tiered: CampaignStatusInput = { ...base, status: 'Ended', endDate: at(-1 * D), settlement: { mode: 'SCORE_TIERED' } }
  const plan = hostPlan(tiered, getCampaignStatus(tiered, NOW))
  assert.deepEqual(plan.steps.map((s) => s.key), ['created', 'opened', 'ended', 'close', 'reclaim'])
  assert.equal(plan.steps.find((s) => s.state === 'now')!.key, 'close')
  assert.equal(plan.closeBlocked, false)
  assert.equal(plan.currentIndex, 4)
})

test('host plan: the host bar never invents a deadline', () => {
  const finalizing = CASES.find(([s]) => s === 'ended_finalizing')![1]
  assert.match(hostPlan(finalizing, getCampaignStatus(finalizing, NOW)).needsYou, /^One thing needs you: publish the reward list by \d+ \w+\.$/)
  const swept = CASES.find(([s]) => s === 'swept')![1]
  assert.equal(hostPlan(swept, getCampaignStatus(swept, NOW)).currentIndex, null)
})

test('date ranges read like the mockups', () => {
  assert.equal(dateRange(new Date(2026, 7, 7, 9), new Date(2026, 7, 7, 18)), '7 Aug')
  assert.equal(dateRange(new Date(2026, 9, 1), new Date(2026, 9, 8)), '1–8 Oct')
  assert.equal(dateRange(new Date(2026, 8, 28), new Date(2026, 9, 8)), '28 Sep – 8 Oct')
  assert.equal(dateRange(new Date(2026, 11, 28), new Date(2027, 0, 3)), '28 Dec 2026 – 3 Jan 2027')
})

test('host plan: with settlement facts loaded, the close guard follows the contract (SettlementNotPublished)', () => {
  const MOD = '0x' + '11'.repeat(20)
  const ended = (settlement: CampaignStatusInput['settlement'], participants = 5): CampaignStatusInput => ({
    ...base,
    status: 'Ended',
    endDate: at(-1 * D),
    participants,
    settlement,
  })
  const blocked = (c: CampaignStatusInput) => hostPlan(c, getCampaignStatus(c, NOW)).closeBlocked
  // Escrowed tokens, no list: the contract refuses close.
  assert.equal(blocked(ended({ mode: 'UNSET', erc20EscrowedNet: '1000', erc20MerkleRoot: null })), true)
  // Nothing escrowed (an off-chain reward): the contract lets the host close, so the UI does too.
  assert.equal(blocked(ended({ mode: 'UNSET', erc20EscrowedNet: '0', erc20MerkleRoot: null })), false)
  // Deposited NFTs with a published root: not blocked; without one: blocked.
  assert.equal(blocked(ended({ mode: 'NFT', nftModule: MOD, nftMerkleRoot: '0x' + 'ab'.repeat(32), erc20EscrowedNet: '0' })), false)
  assert.equal(blocked(ended({ mode: 'NFT', nftModule: MOD, nftMerkleRoot: null, erc20EscrowedNet: '0' })), true)
  // Nobody joined: the button stays live so the dialog can offer "Cancel campaign instead".
  assert.equal(blocked(ended({ mode: 'UNSET', erc20EscrowedNet: '1000', erc20MerkleRoot: null }, 0)), false)
})

const NONE = { mode: 'UNSET', erc20EscrowedNet: '0' } as const
const TOKENS = { mode: 'MERKLE_ERC20', erc20EscrowedNet: '1000' } as const
const planAt = (input: CampaignStatusInput, left?: 'some' | 'none' | 'unknown') => hostPlan(input, getCampaignStatus(input, NOW), { left, now: NOW })
const step = (p: ReturnType<typeof hostPlan>, key: string) => p.steps.find((x) => x.key === key)!

test('host plan: a draft without a locked reward says it can’t be opened', () => {
  const p = planAt({ ...base, status: 'Draft', settlement: NONE })
  assert.match(p.needsYou, /can’t be opened/)
  assert.equal(step(p, 'created').detail, 'No reward is locked in this campaign.')
  assert.match(step(p, 'opened').detail, /start a new campaign/)
  assert.equal(step(planAt({ ...base, status: 'Draft', settlement: TOKENS }), 'created').detail, 'The campaign and its reward are set up as a draft.')
})

test('host plan: a draft this browser is still setting up is finished first', () => {
  for (const settlement of [NONE, TOKENS]) {
    const input: CampaignStatusInput = { ...base, status: 'Draft', settlement }
    const p = hostPlan(input, getCampaignStatus(input, NOW), { unfinished: true, now: NOW })
    assert.match(p.needsYou, /finish its setup/)
    assert.equal(step(p, 'opened').title, 'Finish the setup')
    assert.doesNotMatch(p.steps.map((x) => x.detail).join(' '), /its reward are set up|once you open it/)
  }
  const open = hostPlan(base, getCampaignStatus(base, NOW), { unfinished: true, now: NOW })
  assert.equal(step(open, 'opened').title, 'Opened to participants')
})

test('host plan: escrow is only mentioned when the chain confirms a locked reward', () => {
  const created = (settlement: CampaignStatusInput['settlement']) => step(planAt({ ...base, settlement }), 'created')
  assert.deepEqual([created(TOKENS).title, created(TOKENS).detail], ['Created and funded', 'The reward is held in escrow by the contract.'])
  assert.deepEqual([created(NONE).title, created(NONE).detail], ['Created', 'No reward is locked in this campaign.'])
  assert.equal(created(undefined).title, 'Created')
  assert.match(created(undefined).detail, /couldn’t check/)
})

test('nothing locked: no list, claims or take-back anywhere, from open to closed', () => {
  const cases: [CampaignStatusInput, string | null][] = [
    [{ ...base, settlement: NONE }, 'ended'],
    [{ ...base, status: 'Ended', endDate: at(-2 * D), settlement: NONE }, 'close'],
    [{ ...base, status: 'Ended', endDate: at(-20 * D), settlement: NONE }, 'close'],
    [{ ...base, status: 'Ended', endDate: at(-2 * D), settlement: { ...NONE, mode: 'RANK_TIERED' } }, 'close'],
    [{ ...base, status: 'Closed', endDate: at(-50 * D), settlement: { ...NONE, closedAt: at(-40 * D) } }, null],
  ]
  for (const [input, now] of cases) {
    const status = getCampaignStatus(input, NOW)
    const p = planAt(input)
    assert.equal(p.steps.find((x) => x.state === 'now')?.key ?? null, now)
    assert.equal(p.closeBlocked, false)
    assert.deepEqual(p.steps.map((x) => x.key), ['created', 'opened', 'ended', 'close'])
    const stops = ribbonStops(input, status)
    assert.equal(stops.filter((x) => x.state === 'now').length, 1)
    const words = [status.label, status.detail, p.needsYou, ...stops.map((x) => x.label), ...p.steps.map((x) => `${x.title} ${x.detail}`)].join(' ')
    assert.match(words, /No reward (is|was) locked/)
    assert.doesNotMatch(words, /escrow|funded|qualify|30 days|List public|Claims open|DappDrop/)
    assert.equal(status.claimable, false)
  }
})

test('cancelled: refunded for tokens; NFTs only "went back" once the chain says so', () => {
  const cancelled = (settlement: CampaignStatusInput['settlement']): CampaignStatusInput => ({ ...base, status: 'Cancelled', settlement })
  const chip = (settlement: CampaignStatusInput['settlement']) => getCampaignStatus(cancelled(settlement), NOW).label
  const NFTS = { mode: 'NFT', erc20EscrowedNet: '0', nftModule: '0x' + '5'.repeat(40) } as const
  assert.deepEqual([chip(TOKENS), chip(NFTS), chip(NONE), chip(undefined)], ['Cancelled · refunded', 'Cancelled', 'Cancelled', 'Cancelled'])
  assert.match(planAt(cancelled(TOKENS)).needsYou, /the reward went back to you/)
  assert.match(planAt(cancelled(NFTS)).needsYou, /take them back below/)
  assert.match(planAt(cancelled(NFTS), 'some').needsYou, /still in the contract: take them back below/)
  assert.match(planAt(cancelled(NFTS), 'none').needsYou, /NFTs went back to you/)
  assert.doesNotMatch(planAt(cancelled(undefined)).needsYou, /back/)
})

test('take back: dated while it waits, then a thing to do, then done', () => {
  const closed = (days: number): CampaignStatusInput => ({ ...base, status: 'Closed', endDate: at(-60 * D), settlement: { ...TOKENS, erc20MerkleRoot: ROOT, erc20RootPublishedAt: at(-58 * D), closedAt: at(-days * D) } })
  assert.match(step(planAt(closed(5)), 'reclaim').detail, /^From \d+ \w+ you can take back/)
  const due = planAt(closed(31), 'some')
  assert.match(due.needsYou, /One thing needs you/)
  assert.equal(due.steps.find((x) => x.state === 'now')?.key, 'reclaim')
  const done = planAt(closed(31), 'none')
  assert.equal(done.currentIndex, null)
  assert.match(step(done, 'reclaim').detail, /Nothing is left/)
  assert.equal(step(done, 'created').detail, 'The reward was held in escrow by the contract.')
})
