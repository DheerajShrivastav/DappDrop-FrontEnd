'use client'

/**
 * Dev-only fixtures for the campaign page (see page.tsx). EVERY value here is example data: the
 * campaign, the wallets, the list and the reports are invented, and the page shows an "Example"
 * chip. Wallet-only states (connected, host, claimable…) can't be captured on the live page
 * without a wallet, so this renders <CampaignView/> with a pretend wallet and answers the page's
 * own API calls for the example campaign (#9000) from memory.
 */
import { useEffect, useState, type ReactNode } from 'react'
import type { Campaign, CampaignSettlement, UserTask } from '@/lib/types'
import { getCampaignStatus } from '@/lib/campaign-status'
import type { SponsoredClaimState } from '@/hooks/use-sponsored-claim'
import { ClaimActions } from '@/components/app/claim-actions'
import { ExampleChip } from '@/components/app/chip'
import type { HeldNFT, TakeBackFacts } from '@/lib/take-back'
import type { TakeBackLoad } from '../../campaign/[id]/_components/take-back'
import { CampaignView } from '../../campaign/[id]/_components/campaign-view'
import { RewardPanel, reviewReason, type RewardViewState } from '../../campaign/[id]/_components/reward-panel'
import { deadlineLine } from '../../campaign/[id]/_components/claim-section'
import { PaymentTaskDialog } from '../../campaign/[id]/_components/payment-task-dialog'
import { RecordTaskDialog } from '../../campaign/[id]/_components/record-task'
import { TaskVerificationForm } from '@/components/task-verification-form'
import { CampaignAnalytics } from '@/components/campaign-analytics'
import { notRecordedMessage } from '@/lib/attestation-rules'
import { DEPLOYMENT_CHAIN } from '@/lib/deployment-chain'
import { paymentRequestFromTask } from '@/lib/payment-request'
import { incompleteParticipantsMessage, nobodyQualifiedMessage } from '@/lib/reward-list-rules'

const H = 60 * 60 * 1000
const D = 24 * H
const now = Date.now()
const at = (ms: number) => new Date(now + ms)
const ID = '9000'
const HOST = '0x51e2000000000000000000000000000000007bd0'
const ME = '0x3f9c00000000000000000000000000000000a1e2'
const ROOT = '0x' + 'ab'.repeat(32)
const ZERO = '0x' + '00'.repeat(32)
const WEI = '000000000000000000'
const NFT = '0x' + '2'.repeat(40)
const wallet = (i: number) => '0x' + (i + 10).toString(16).padStart(4, '0') + '0'.repeat(32) + 'c0de'

// The hosts' invite links (example values): participants get them as "Join the server ↗" /
// "Join the group ↗" (src/lib/invite-links.ts).
const TASKS: Campaign['tasks'] = [
  { id: 't1', type: 'JOIN_DISCORD', description: 'Join the Example Discord server', discordInviteLink: 'https://discord.gg/example' },
  { id: 't2', type: 'WALLET_CONNECT', description: 'Sign in with your wallet' },
  { id: 't3', type: 'SOCIAL_FOLLOW', description: 'Follow @example on X', metadata: { xHandle: 'example' } },
]
const TASKS_5: Campaign['tasks'] = [
  ...TASKS,
  { id: 't4', type: 'HUMANITY_VERIFICATION', description: 'Confirm you’re a real person' },
  { id: 't5', type: 'JOIN_TELEGRAM', description: 'Join the Example Telegram group', isOptional: true, telegramInviteLink: 'https://t.me/+ExampleInvite1' },
]
// Links that must never render as a join link: a look-alike host and a script URL.
const TASKS_BAD_INVITES: Campaign['tasks'] = [
  { ...TASKS_5[0], discordInviteLink: 'https://discord.gg.evil.example/example' },
  TASKS_5[1],
  { ...TASKS_5[4], telegramInviteLink: 'javascript:alert(1)' },
]

const PAY_TASK: Campaign['tasks'][number] = {
  id: 't6',
  type: 'ONCHAIN_TX',
  description: 'Pay the example entry fee',
  metadata: {
    paymentRequired: true,
    paymentRecipient: HOST,
    chainId: DEPLOYMENT_CHAIN.id,
    network: DEPLOYMENT_CHAIN.network,
    tokenAddress: null,
    tokenSymbol: 'ETH',
    amount: '0.001',
    amountDisplay: '0.001 ETH',
  },
}

// #45: proof-by-post. The host's required text; the participant's code comes from the example API.
const POST_TASK: Campaign['tasks'][number] = {
  id: 't7',
  type: 'SOCIAL_POST',
  description: 'Tell people why you’re joining Example week',
  metadata: { xRequiredText: '#ExampleWeek' },
}
const TASKS_X: Campaign['tasks'] = [...TASKS, POST_TASK]

function campaign(over: Partial<Campaign> & { settlement?: Campaign['settlement'] }): Campaign {
  return {
    id: ID,
    title: 'Example: Community week',
    description: 'Join the Example community, introduce yourself, and help us test the claim flow before launch.',
    longDescription: '',
    startDate: at(-9 * D),
    endDate: at(-2 * D),
    status: 'Ended',
    participants: 11,
    host: HOST,
    tasks: TASKS,
    imageUrl: '',
    ...over,
  }
}

/** 2,500 EXAMPLE tokens in the contract. */
const merkle = (extra: Partial<CampaignSettlement> = {}): CampaignSettlement => ({
  mode: 'MERKLE_ERC20',
  maxParticipants: 500,
  erc20Token: '0x' + '1'.repeat(40),
  erc20EscrowedNet: `2500${WEI}`,
  erc20Symbol: 'EXAMPLE',
  erc20Decimals: 18,
  ...extra,
})
const OPEN = { status: 'Open' as const, startDate: at(-2 * D), endDate: at(3 * D) }
const FINALIZING = merkle({ erc20MerkleRoot: ZERO })
const REVIEW = merkle({ erc20MerkleRoot: ROOT, erc20RootPublishedAt: at(-18 * H) })
const CLAIMS = merkle({ erc20MerkleRoot: ROOT, erc20RootPublishedAt: at(-3 * D) })
const CLOSED = merkle({ erc20MerkleRoot: ROOT, erc20RootPublishedAt: at(-6 * D), closedAt: at(-2 * D) })
const SWEPT = merkle({ erc20MerkleRoot: ROOT, erc20RootPublishedAt: at(-40 * D), closedAt: at(-35 * D), erc20Swept: true, erc20SweptAt: at(-4 * D) })

const done = (ids: string[], extra: Partial<Record<string, Partial<UserTask>>> = {}): UserTask[] =>
  TASKS_5.map((t) => ({ taskId: t.id, completed: ids.includes(t.id), ...extra[t.id] }))

// ---------------------------------------------------------------------------------------------
// The example API (only for campaign #9000)
// ---------------------------------------------------------------------------------------------
type Api = {
  list?: 'proposed' | 'published'
  /** Laid over the example list: an empty one, wallets already paid, or outdated. */
  listExtra?: Record<string, unknown>
  /** What [Propose the list] answers (as the propose route's 422). An empty list is then accepted. */
  proposeProblem?: { error: string; code: string; reason?: string; unverified?: string[] }
  reports?: boolean
  nft?: boolean
  /** #44: the accounts linked to the (pretend) signed-in wallet, by username; null = not linked. */
  linked?: { discord?: string | null; telegram?: string | null }
  /** #45: the wallet's saved X handle (null = none), and whether its post code loads. */
  xHandle?: string | null
  postCode?: boolean
  /** #45: participants' self-entered X handles, for the host's analytics table. */
  participantXHandles?: Record<string, string>
}
let API: Api = {}

const entries = Array.from({ length: 10 }, (_, i) => ({ wallet: i === 0 ? ME : wallet(i), amount: `250${WEI}`, tasksCompleted: 3 }))
function allocation(status: 'PROPOSED' | 'PUBLISHED') {
  return {
    version: status === 'PUBLISHED' ? 1 : 2,
    root: ROOT,
    token: '0x' + '1'.repeat(40),
    decimals: 18,
    symbol: 'EXAMPLE',
    totalAmount: `2500${WEI}`,
    policy: 'equal split',
    status,
    createdAt: at(-1 * D).toISOString(),
    publishedAt: status === 'PUBLISHED' ? at(-18 * H).toISOString() : null,
    excludedForHumanity: [wallet(42)],
    entries,
    ...API.listExtra,
  }
}
const EMPTY_LIST = { entries: [], totalAmount: '0', excludedForHumanity: [] }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function answer(path: string, init?: RequestInit): Response | null {
  // #44 / #45 participant routes (no campaign id in the path). Writes are answered as the real
  // routes would for this example wallet, and change nothing.
  if (path === '/api/auth/linked-accounts') {
    if (init?.method === 'DELETE') return json({ ok: true })
    const u = (name: string | null | undefined) => (name ? { username: name } : null)
    return json({ discord: u(API.linked?.discord), telegram: u(API.linked?.telegram) })
  }
  if (path === '/api/profile/x-handle') {
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body ?? '{}')) as { xHandle?: string }
      API.xHandle = body.xHandle ?? null
      return json({ xHandle: API.xHandle })
    }
    return json({ xHandle: API.xHandle ?? null })
  }
  if (path === '/api/tasks/post-code') return API.postCode === false ? json({ error: 'Sign in first' }, 401) : json({ code: 'DD-EXAMPL' })
  if (!path.startsWith(`/api/campaigns/${ID}/`)) return null
  const rest = path.slice(`/api/campaigns/${ID}/`.length)
  if (rest === 'allocations/propose' && API.proposeProblem) {
    if (!JSON.parse(String(init?.body ?? '{}')).confirmEmpty) return json(API.proposeProblem, 422)
    API = { ...API, list: 'proposed', listExtra: { ...EMPTY_LIST, version: 1, excludedForHumanity: API.proposeProblem.unverified ?? [] } }
    return json({ success: true, allocation: allocation('PROPOSED') })
  }
  if (rest.startsWith('allocations/latest'))
    return API.list && !API.nft ? json({ allocation: allocation(API.list === 'published' ? 'PUBLISHED' : 'PROPOSED'), livePublishedVersion: API.list === 'published' || API.listExtra?.alreadyPaid ? 1 : null }) : json({ allocation: null })
  if (rest.startsWith('nft-allocations/latest')) return json({ allocation: null })
  if (rest.startsWith('reports'))
    return json({
      merkleRoot: ROOT,
      priorRootReports: [],
      reports: API.reports
        ? [
            {
              id: 'r1',
              reporterWallet: wallet(42),
              merkleRoot: ROOT,
              category: 'missing_allocation',
              reason: 'I finished every task on 5 Oct but I’m not on the list. (Example report.)',
              status: 'OPEN',
              hostResponse: null,
              createdAt: at(-6 * H).toISOString(),
              reviewedAt: null,
              allocation: null,
            },
          ]
        : [],
    })
  if (rest.startsWith('participant-x-handles')) return json({ handles: API.participantXHandles ?? {} })
  if (rest.startsWith('analytics'))
    return json({ funnel: { joined: 38, tasksStarted: 36, qualified: 31, claimed: API.list === 'published' ? 4 : 0 }, taskStats: [], humanityGated: false, humanityExcluded: 0, claimSplit: { sponsored: 0, self: 0 }, claimsOverTime: [] })
  return json({ error: 'Example API: not mocked' }, 404)
}

function installExampleApi() {
  const w = window as unknown as { __ddFixtureFetch?: boolean }
  if (w.__ddFixtureFetch) return
  w.__ddFixtureFetch = true
  const real = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const path = new URL(url, window.location.origin).pathname
    return answer(path, init) ?? real(input, init)
  }
}

// ---------------------------------------------------------------------------------------------
// The states
// ---------------------------------------------------------------------------------------------
type Fixture = {
  label: string
  campaign: Campaign
  connected?: boolean
  host?: boolean
  joined?: boolean
  userTasks?: UserTask[]
  taskErrors?: Record<string, string>
  taskNotes?: Record<string, string>
  /** Open the "Record this task from your wallet?" question with this message. */
  recordQuestion?: string
  api?: Api
  claim?: (c: Campaign) => ReactNode
  /** Open the payment dialog for the campaign's ONCHAIN_TX task (its [Pay] button reopens it). */
  payDialog?: boolean
  /** Open the task dialog (TaskVerificationForm) for this task id; [Start] reopens it. */
  verifyTask?: string
  /** Host: what the contract still holds (otherwise the page would ask the real chain). */
  takeBack?: TakeBackLoad
  /** Host: render "More numbers" (the analytics table with participants' X handles), opened. */
  numbers?: boolean
}

// Nothing locked, and what the contract still holds after a close or a cancel.
const NO_REWARD: Campaign['settlement'] = { mode: 'UNSET', maxParticipants: 500, erc20EscrowedNet: '0' }
const CLOSED_31 = merkle({ erc20MerkleRoot: ROOT, erc20RootPublishedAt: at(-34 * D), closedAt: at(-31 * D) })
const NFT_LOCK: CampaignSettlement = { mode: 'NFT', erc20EscrowedNet: '0', nftModule: '0x' + '5'.repeat(40), nftMerkleRoot: null }
const heldNFTs = (n: number): HeldNFT[] => Array.from({ length: n }, (_, i) => ({ standard: 'ERC721', token: NFT, tokenId: String(i + 12), amount: '1' }))
const held = (over: Partial<TakeBackFacts>): TakeBackFacts => ({ status: 'Closed', closedAt: Math.floor((now - 31 * D) / 1000), chainTime: Math.floor(now / 1000), readAt: now, tokens: null, nfts: null, ...over })
const TOKENS_LEFT: TakeBackFacts['tokens'] = { left: BigInt(`1250${WEI}`), decimals: 18, symbol: 'EXAMPLE' }

const AMOUNT = { value: '250', unit: 'EXAMPLE' }
function claimPanel(view: RewardViewState, sponsored?: SponsoredClaimState, opts: { walletError?: string; nft?: boolean; rankLine?: string; gasFree?: boolean } = {}) {
  return function ClaimFixture(c: Campaign) {
    const status = getCampaignStatus(c)
    const label = opts.nft ? 'ERC721 #12' : '250 EXAMPLE'
    const actions =
      view.kind === 'claimable' || view.kind === 'review' ? (
        <ClaimActions
          amountLabel={label}
          sponsored={sponsored}
          sponsoredEnabled={opts.gasFree ?? true}
          onSponsoredClaim={() => {}}
          onRetrySponsored={() => {}}
          onWalletClaim={() => {}}
          walletError={opts.walletError}
          disabledReason={view.kind === 'review' ? reviewReason(view.claimsOpenAt) : undefined}
        />
      ) : undefined
    return (
      <RewardPanel
        view={view}
        address={ME}
        nft={opts.nft}
        rankLine={opts.rankLine}
        actions={actions}
        deadline={deadlineLine(status)}
        report={<a className="dd-link" href="#cp-list">Report a concern</a>}
        onConnect={() => {}}
        onRetry={() => {}}
      />
    )
  }
}

const FIXTURES: Record<string, Fixture> = {
  'p-open-visitor': { label: 'Participant · open · not connected', campaign: campaign({ ...OPEN, settlement: merkle() }) },
  'p-open-tasks': {
    label: 'Participant · open · every task-row state',
    campaign: campaign({ ...OPEN, tasks: TASKS_5, settlement: merkle() }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't3'], { t2: { isCompleting: true } }),
    taskErrors: { t4: 'this wallet isn’t verified as human yet.' },
  },
  'p-recording': {
    label: 'Participant · open · task checked, still being recorded',
    campaign: campaign({ ...OPEN, settlement: merkle() }),
    connected: true,
    joined: true,
    userTasks: done(['t1']),
    taskNotes: { t3: notRecordedMessage(null) },
  },
  'p-record-from-wallet': {
    label: 'Participant · open · DappDrop can’t pay to record a task',
    campaign: campaign({ ...OPEN, settlement: merkle() }),
    connected: true,
    joined: true,
    userTasks: done(['t1']),
    taskNotes: { t3: 'This task isn’t recorded yet.' },
    recordQuestion: notRecordedMessage('limit-total'),
  },
  'p-pay': {
    label: 'Participant · open · payment task dialog',
    campaign: campaign({ ...OPEN, tasks: [...TASKS, PAY_TASK], settlement: merkle() }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't2', 't3']),
    payDialog: true,
  },
  // #44: Discord / Telegram accounts are linked on the server; the check unlocks once linked.
  'p-discord-connect': {
    label: 'Participant · Discord task · account not linked',
    campaign: campaign({ ...OPEN, settlement: merkle() }),
    connected: true,
    joined: true,
    userTasks: done(['t2']),
    api: { linked: {} },
    verifyTask: 't1',
  },
  'p-discord-linked': {
    label: 'Participant · Discord task · account linked',
    campaign: campaign({ ...OPEN, settlement: merkle() }),
    connected: true,
    joined: true,
    userTasks: done(['t2']),
    api: { linked: { discord: 'example_tester' } },
    verifyTask: 't1',
  },
  'p-telegram-linked': {
    label: 'Participant · Telegram task · account linked',
    campaign: campaign({ ...OPEN, tasks: TASKS_5, settlement: merkle() }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't2']),
    api: { linked: { telegram: 'example_tester' } },
    verifyTask: 't5',
  },
  'p-join-invalid': {
    label: 'Participant · Discord / Telegram tasks · invite links not valid',
    campaign: campaign({ ...OPEN, tasks: TASKS_BAD_INVITES, settlement: merkle() }),
    connected: true,
    joined: true,
    userTasks: done(['t2']),
    api: { linked: {} },
    verifyTask: 't1',
  },
  'p-telegram-unset': {
    label: 'Participant · Telegram task · sign-in not configured',
    campaign: campaign({ ...OPEN, tasks: TASKS_5, settlement: merkle() }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't2']),
    api: { linked: {} },
    verifyTask: 't5',
  },
  // #45: proof-by-post for SOCIAL_POST, and the self-reported X dialog with the handle field.
  'p-post': {
    label: 'Participant · Post on X · handle saved',
    campaign: campaign({ ...OPEN, tasks: TASKS_X, settlement: merkle() }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't2', 't3']),
    api: { xHandle: 'example_tester', postCode: true },
    verifyTask: 't7',
  },
  'p-post-no-handle': {
    label: 'Participant · Post on X · no handle saved yet',
    campaign: campaign({ ...OPEN, tasks: TASKS_X, settlement: merkle() }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't2', 't3']),
    api: { xHandle: null, postCode: true },
    verifyTask: 't7',
  },
  'p-follow': {
    label: 'Participant · Follow on X (self-reported)',
    campaign: campaign({ ...OPEN, settlement: merkle() }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't2']),
    api: { xHandle: null },
    verifyTask: 't3',
  },
  'p-open-nfts': { label: 'Participant · open · NFTs locked', campaign: campaign({ ...OPEN, settlement: { ...NFT_LOCK, nftCount: 12, nftToken: NFT } }), connected: true },
  'p-open-both': { label: 'Participant · open · tokens and NFTs locked', campaign: campaign({ ...OPEN, settlement: merkle({ nftModule: NFT_LOCK.nftModule, nftMerkleRoot: null, nftCount: 12, nftToken: NFT }) }), connected: true },
  'p-full': { label: 'Participant · open · campaign full', campaign: campaign({ ...OPEN, participants: 500, settlement: merkle() }), connected: true },
  'p-record-end': { label: 'Participant · end time passed, not recorded', campaign: campaign({ status: 'Open', settlement: merkle() }), connected: true, joined: true, userTasks: done(['t1', 't2', 't3']) },
  'p-record-end-visitor': { label: 'Participant · end time passed, not recorded · not connected', campaign: campaign({ status: 'Open', settlement: merkle() }) },
  'p-waiting': { label: 'Participant · ended, list next', campaign: campaign({ settlement: FINALIZING }), connected: true, joined: true, userTasks: done(['t1', 't2', 't3']) },
  'p-review': {
    label: 'Participant · list public, 24 h review',
    campaign: campaign({ settlement: REVIEW }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't2', 't3']),
    api: { list: 'published' },
    claim: claimPanel({ kind: 'review', amount: AMOUNT, claimsOpenAt: at(6 * H) }),
  },
  'p-claimable': {
    label: 'Participant · claimable (gas-free first)',
    campaign: campaign({ settlement: CLAIMS }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't2', 't3']),
    api: { list: 'published' },
    claim: claimPanel({ kind: 'claimable', amount: AMOUNT }, { phase: 'idle' }),
  },
  'p-claimable-wallet': {
    label: 'Participant · claimable, gas-free off (the default)',
    campaign: campaign({ settlement: CLAIMS }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't2', 't3']),
    api: { list: 'published' },
    claim: claimPanel({ kind: 'claimable', amount: AMOUNT }, undefined, { gasFree: false }),
  },
  'p-claim-processing': {
    label: 'Participant · gas-free claim in progress',
    campaign: campaign({ settlement: CLAIMS }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't2', 't3']),
    api: { list: 'published' },
    claim: claimPanel({ kind: 'claimable', amount: AMOUNT }, { phase: 'processing', status: 'PENDING' }),
  },
  'p-claim-fallback': {
    label: 'Participant · gas-free unavailable → wallet claim',
    campaign: campaign({ settlement: CLAIMS }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't2', 't3']),
    api: { list: 'published' },
    claim: claimPanel({ kind: 'claimable', amount: AMOUNT }, { phase: 'unavailable', reason: 'Today’s gas budget is used up' }, { walletError: 'You cancelled in your wallet.' }),
  },
  'p-claim-by': {
    label: 'Participant · closed, claim by',
    campaign: campaign({ status: 'Closed', settlement: CLOSED }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't2', 't3']),
    api: { list: 'published' },
    claim: claimPanel({ kind: 'claimable', amount: AMOUNT }, { phase: 'idle' }),
  },
  'p-claimed': {
    label: 'Participant · claimed',
    campaign: campaign({ settlement: CLAIMS }),
    connected: true,
    joined: true,
    userTasks: done(['t1', 't2', 't3']),
    api: { list: 'published' },
    claim: claimPanel({ kind: 'claimed', amount: AMOUNT, txHash: '0x' + 'cd'.repeat(32) }),
  },
  'p-not-on-list': { label: 'Participant · not on the list', campaign: campaign({ settlement: CLAIMS }), connected: true, api: { list: 'published' }, claim: claimPanel({ kind: 'not-on-list' }) },
  'p-swept': { label: 'Participant · swept', campaign: campaign({ status: 'Closed', settlement: SWEPT }), connected: true, joined: true, api: { list: 'published' }, claim: claimPanel({ kind: 'swept', endedOn: at(-4 * D) }) },
  'p-claim-visitor': { label: 'Participant · claims open · not connected', campaign: campaign({ settlement: CLAIMS }), api: { list: 'published' } },
  'p-nft': {
    label: 'Participant · NFT, claimable',
    campaign: campaign({ settlement: { ...NFT_LOCK, nftMerkleRoot: ROOT, nftRootPublishedAt: at(-3 * D) } }),
    connected: true,
    joined: true,
    api: { nft: true },
    claim: claimPanel({ kind: 'claimable', amount: { value: '#12', unit: 'ERC721' } }, { phase: 'idle' }, { nft: true }),
  },
  'p-tiered': {
    label: 'Participant · ranked, claimable',
    campaign: campaign({ settlement: merkle({ mode: 'RANK_TIERED' }) }),
    connected: true,
    joined: true,
    claim: claimPanel({ kind: 'claimable', amount: { value: '100', unit: 'EXAMPLE' } }, { phase: 'idle' }, { rankLine: 'Completion rank #3' }),
  },
  'p-tiered-no-rank': {
    label: 'Participant · ranked, not eligible',
    campaign: campaign({ settlement: merkle({ mode: 'SCORE_TIERED' }) }),
    connected: true,
    joined: true,
    claim: claimPanel({ kind: 'not-eligible', message: 'Your score doesn’t reach a reward tier.' }, undefined, { rankLine: 'Score: 20 points' }),
  },
  'h-draft': { label: 'Host · draft', campaign: campaign({ status: 'Draft', startDate: at(1 * D), endDate: at(8 * D), participants: 0, settlement: merkle() }), connected: true, host: true },
  'h-open': { label: 'Host · open', campaign: campaign({ ...OPEN, participants: 38, settlement: merkle() }), connected: true, host: true },
  'h-record-end': { label: 'Host · end time passed', campaign: campaign({ status: 'Open', participants: 38, settlement: merkle() }), connected: true, host: true },
  'h-publish': {
    label: 'Host · publish the list (close guarded)',
    campaign: campaign({ participants: 38, settlement: FINALIZING }),
    connected: true,
    host: true,
    api: { list: 'proposed' },
  },
  'h-numbers': {
    label: 'Host · More numbers (participants’ X handles)',
    campaign: campaign({ ...OPEN, participants: 3, settlement: merkle() }),
    connected: true,
    host: true,
    api: { participantXHandles: { [ME.toLowerCase()]: 'example_tester', [wallet(1).toLowerCase()]: 'another_tester' } },
    numbers: true,
  },
  'h-review': { label: 'Host · 24 h review with a report', campaign: campaign({ participants: 38, settlement: REVIEW }), connected: true, host: true, api: { list: 'published', reports: true } },
  'h-list-incomplete': {
    label: 'Host · propose: participants not all read',
    campaign: campaign({ participants: 1100, settlement: FINALIZING }),
    connected: true,
    host: true,
    api: { proposeProblem: { error: incompleteParticipantsMessage(1000, 1100), code: 'INCOMPLETE' } },
  },
  'h-list-nobody': {
    label: 'Host · propose: nobody finished',
    campaign: campaign({ participants: 38, settlement: FINALIZING }),
    connected: true,
    host: true,
    api: { proposeProblem: { error: nobodyQualifiedMessage('nobody_finished', 38, 0), code: 'NOBODY_QUALIFIED', reason: 'nobody_finished' } },
  },
  'h-list-unverified': {
    label: 'Host · propose: finished, not verified as human',
    campaign: campaign({ participants: 38, settlement: FINALIZING }),
    connected: true,
    host: true,
    api: {
      proposeProblem: {
        error: nobodyQualifiedMessage('nobody_verified', 38, 3),
        code: 'NOBODY_QUALIFIED',
        reason: 'nobody_verified',
        unverified: [wallet(42), wallet(43), wallet(44)],
      },
    },
  },
  'h-list-empty': { label: 'Host · empty list published', campaign: campaign({ participants: 38, settlement: REVIEW }), connected: true, host: true, api: { list: 'published', listExtra: EMPTY_LIST } },
  'h-list-corrected': {
    label: 'Host · corrected list, some already paid',
    campaign: campaign({ participants: 38, settlement: CLAIMS }),
    connected: true,
    host: true,
    api: { list: 'proposed', listExtra: { alreadyPaid: 3, excludedForHumanity: [] } },
  },
  'h-list-outdated': {
    label: 'Host · corrected list, outdated by a claim',
    campaign: campaign({ participants: 38, settlement: CLAIMS }),
    connected: true,
    host: true,
    api: { list: 'proposed', listExtra: { alreadyPaid: 3, outdated: true, excludedForHumanity: [] } },
  },
  'p-list-empty': { label: 'Participant · empty list published', campaign: campaign({ participants: 38, settlement: REVIEW }), connected: true, joined: true, api: { list: 'published', listExtra: EMPTY_LIST }, claim: claimPanel({ kind: 'not-on-list' }) },
  'h-close': { label: 'Host · claims open, close next', campaign: campaign({ participants: 38, settlement: CLAIMS }), connected: true, host: true, api: { list: 'published' } },
  'h-closed': { label: 'Host · closed, 30 days', campaign: campaign({ status: 'Closed', participants: 38, settlement: CLOSED }), connected: true, host: true, api: { list: 'published' } },
  'h-swept': { label: 'Host · swept', campaign: campaign({ status: 'Closed', participants: 38, settlement: SWEPT }), connected: true, host: true, api: { list: 'published' } },
  // No reward in the contract, and "Take back what's left".
  'p-no-reward': { label: 'Participant · open · no reward locked', campaign: campaign({ ...OPEN, settlement: NO_REWARD }), connected: true, joined: true },
  'p-no-reward-ended': { label: 'Participant · ended · no reward locked', campaign: campaign({ settlement: NO_REWARD }), connected: true, joined: true },
  'h-draft-no-reward': { label: 'Host · draft · no reward locked', campaign: campaign({ status: 'Draft', startDate: at(1 * D), endDate: at(8 * D), participants: 0, settlement: NO_REWARD }), connected: true, host: true },
  'h-open-no-reward': { label: 'Host · open · no reward locked', campaign: campaign({ ...OPEN, participants: 38, settlement: NO_REWARD }), connected: true, host: true },
  'h-ended-no-reward': { label: 'Host · ended · no reward locked', campaign: campaign({ participants: 38, settlement: NO_REWARD }), connected: true, host: true },
  'h-unknown-reward': { label: 'Host · open · locked reward didn’t load', campaign: campaign({ ...OPEN, participants: 38, settlement: undefined }), connected: true, host: true },
  'h-take-back-wait': {
    label: 'Host · closed · take back later',
    campaign: campaign({ status: 'Closed', participants: 38, settlement: CLOSED }),
    connected: true,
    host: true,
    api: { list: 'published' },
    takeBack: held({ closedAt: Math.floor((now - 2 * D) / 1000), tokens: TOKENS_LEFT }),
  },
  'h-take-back': {
    label: 'Host · 30 days over · take back tokens',
    campaign: campaign({ status: 'Closed', participants: 38, endDate: at(-35 * D), startDate: at(-42 * D), settlement: CLOSED_31 }),
    connected: true,
    host: true,
    api: { list: 'published' },
    takeBack: held({ tokens: TOKENS_LEFT }),
  },
  'h-take-back-none': {
    label: 'Host · 30 days over · nothing left',
    campaign: campaign({ status: 'Closed', participants: 38, endDate: at(-35 * D), startDate: at(-42 * D), settlement: CLOSED_31 }),
    connected: true,
    host: true,
    api: { list: 'published' },
    takeBack: held({ tokens: { ...TOKENS_LEFT, left: BigInt(0) } }),
  },
  'h-take-back-error': {
    label: 'Host · 30 days over · couldn’t check what’s left',
    campaign: campaign({ status: 'Closed', participants: 38, endDate: at(-35 * D), startDate: at(-42 * D), settlement: CLOSED_31 }),
    connected: true,
    host: true,
    api: { list: 'published' },
    takeBack: 'error',
  },
  'h-cancelled': { label: 'Host · cancelled · tokens refunded', campaign: campaign({ status: 'Cancelled', participants: 0, settlement: merkle({ mode: 'UNSET' }) }), connected: true, host: true },
  'h-cancelled-nft': {
    label: 'Host · cancelled · NFTs still in the contract',
    campaign: campaign({ status: 'Cancelled', participants: 0, settlement: NFT_LOCK }),
    connected: true,
    host: true,
    takeBack: held({ status: 'Cancelled', closedAt: 0, nfts: { items: heldNFTs(130), complete: true } }),
  },
  'h-cancelled-nft-done': {
    label: 'Host · cancelled · NFTs taken back',
    campaign: campaign({ status: 'Cancelled', participants: 0, settlement: NFT_LOCK }),
    connected: true,
    host: true,
    takeBack: held({ status: 'Cancelled', closedAt: 0, nfts: { items: [], complete: true } }),
  },
  'p-cancelled-nft': { label: 'Participant · cancelled · NFT campaign', campaign: campaign({ status: 'Cancelled', participants: 0, settlement: NFT_LOCK }) },
}

export function CampaignFixtures() {
  const [key, setKey] = useState<string | null>(null)
  const [payOpen, setPayOpen] = useState(false)
  const [verifyId, setVerifyId] = useState<string | null>(null)
  const [question, setQuestion] = useState<string | null>(null)
  useEffect(() => {
    installExampleApi()
    const k = new URLSearchParams(window.location.search).get('state') ?? 'p-claimable'
    const f = FIXTURES[k] ?? FIXTURES['p-claimable']
    API = { ...(f.api ?? {}) }
    setKey(FIXTURES[k] ? k : 'p-claimable')
    setPayOpen(!!f.payDialog)
    setVerifyId(f.verifyTask ?? null)
    setQuestion(f.recordQuestion ?? null)
  }, [])
  useEffect(() => {
    // "More numbers" is a closed <details>; open it so the analytics table is on screen (and gated).
    if (key && FIXTURES[key].numbers) document.querySelectorAll<HTMLDetailsElement>('.cp-details').forEach((d) => (d.open = true))
  }, [key])

  if (!key) return <h1 className="sr-only">Campaign fixtures</h1>
  const f = FIXTURES[key]
  const userTasks = f.userTasks ? f.userTasks.filter((u) => f.campaign.tasks.some((t) => t.id === u.taskId)) : f.campaign.tasks.map((t) => ({ taskId: t.id, completed: false }))
  const payIndex = f.campaign.tasks.findIndex((t) => t.type === 'ONCHAIN_TX')
  const payRequest = payIndex === -1 ? null : paymentRequestFromTask(f.campaign.tasks[payIndex], DEPLOYMENT_CHAIN.id)
  const verifyTask = verifyId ? f.campaign.tasks.find((t) => t.id === verifyId) ?? null : null
  const participants = f.numbers ? [ME, wallet(1), wallet(2)].map((address, i) => ({ address, tasksCompleted: 3 - i, claimed: false })) : []

  return (
    <>
      <nav aria-label="Fixture states" className="lp-container pt-4">
        <p className="font-mono text-[0.75rem] text-ink-2">
          Dev fixture · example data · <span className="text-ink">{f.label}</span> ·{' '}
          <label>
            <span className="sr-only">Choose a state</span>
            <select
              className="mt-1 block w-full max-w-full border-b border-rule-strong bg-transparent text-ink sm:inline-block sm:w-auto"
              value={key}
              onChange={(e) => (window.location.search = `?state=${e.target.value}`)}
            >
              {Object.entries(FIXTURES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        </p>
      </nav>
      <CampaignView
        campaign={f.campaign}
        address={f.connected ? (f.host ? HOST : ME) : null}
        isConnected={!!f.connected}
        isHost={!!f.host}
        userTasks={userTasks}
        taskErrors={f.taskErrors ?? {}}
        taskNotes={f.taskNotes}
        isJoined={!!f.joined}
        onConnect={() => {}}
        onStartTask={(taskId, type) => (type === 'ONCHAIN_TX' ? setPayOpen(true) : setVerifyId(taskId))}
        onCheckAgain={() => {}}
        onRecordEnd={() => {}}
        isRecordingEnd={false}
        onCopyLink={() => {}}
        onRefresh={() => {}}
        isRefreshing={false}
        onStatusChange={() => {}}
        extraChips={<ExampleChip />}
        claimOverride={f.claim?.(f.campaign)}
        takeBackOverride={f.takeBack ?? null}
        moreNumbers={
          f.numbers ? <CampaignAnalytics campaign={f.campaign} participants={participants} participantAddresses={participants.map((p) => p.address)} isLoading={false} /> : undefined
        }
      />
      {verifyTask && (
        <TaskVerificationForm
          isOpen={!!verifyId}
          onOpenChange={(open) => !open && setVerifyId(null)}
          taskId={verifyTask.id}
          taskType={verifyTask.type}
          campaignId={ID}
          task={verifyTask}
          onVerify={async () => {}}
        />
      )}
      {payRequest && (
        <PaymentTaskDialog
          open={payOpen}
          onOpenChange={setPayOpen}
          campaignId={ID}
          taskId={f.campaign.tasks[payIndex].id}
          taskIndex={payIndex}
          taskDescription={f.campaign.tasks[payIndex].description}
          request={payRequest}
          address={ME}
          onVerified={async () => true}
        />
      )}
      <RecordTaskDialog message={question} onAnswer={() => setQuestion(null)} />
    </>
  )
}
