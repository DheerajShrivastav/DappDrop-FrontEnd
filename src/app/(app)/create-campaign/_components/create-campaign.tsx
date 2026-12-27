'use client'

import React, { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import { Controller, FormProvider, useForm, useFieldArray } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { campaignDatesSchema, resolveCampaignTiming, campaignTimingMessage } from '@/lib/campaign-timing'
import { OptionCards } from '@/components/option-cards'
import { RewardTokenStatus, tokenVerdict } from '@/components/reward-token-status'
import { NftTokenTable } from '@/components/nft-token-table'
import { TierSummary, type TierFooter } from '@/components/tier-summary'
import { CampaignImageUpload, type UploadedImage } from '@/components/campaign-image-upload'
import { useRewardTokenCheck } from '@/hooks/use-reward-token-check'
import {
  MAX_TIERS,
  formatTokenAmount,
  nextRankTier,
  nftPrizeCount,
  nftRowsFromStrings,
  nftRowsToStrings,
  parseTokenAmount,
  rankTierProblem,
  rankTiersMaxPayout,
  scoreTierProblem,
  scoreTiersMaxPerWallet,
  sortRankTiers,
  sortScoreTiers,
  type NftRow,
} from '@/lib/reward-plan'
import { defaultScheduleState, scheduledStartWillMove, scheduleSummary, scheduleToDates, type ScheduleState } from '@/lib/campaign-schedule'
import config from '@/app/config'
import {
  Button,
  CharCount,
  ErrorSummary,
  Field,
  InlineError,
  Input,
  KeyValueList,
  PageContainer,
  PageHeader,
  Panel,
  ScheduleField,
  Textarea,
  VerificationChip,
  WizardStepper,
  plural,
  stepEyebrow,
  type KeyValueItem,
} from '@/components/app'
import { useToast } from '@/hooks/use-toast'
import { ensureSession } from '@/lib/wallet-auth'
import { isSelfReportedTask, TASK_VERIFICATION_METHOD } from '@/lib/task-types'
import { parseXTarget } from '@/lib/x-intents'
import type { TaskType } from '@/lib/types'
import {
  addDraftTasks,
  createDraftCampaign,
  configureAndFundERC20Reward,
  setCampaignMaxParticipantsOnChain,
  getProtocolFeeBps,
  openCampaign,
  configureRankTiers,
  configureScoreTiers,
  configureTaskPoints,
  getERC20TokenInfo,
  depositERC721Rewards,
  depositERC1155Rewards,
  getLatestBlockTimestamp,
  createdCampaignId,
  setupConfirmed,
  SetupStopped,
  type SendSetupTx,
  type SetupTx,
  quoteProtocolFee,
  getWalletBrowserProvider,
} from '@/lib/web3-service'
import { generateCampaign } from '@/ai/flows/generate-campaign-flow'
import type { GenerationErrorCategory } from '@/ai/flows/generate-campaign.errors'
import { describeContractError } from '@/lib/contract-errors'
import { browserStorage, walletDraftKey } from '@/lib/unfinished-campaign'
import { DEPLOYMENT_CHAIN } from '@/lib/deployment-chain'
import { claims } from '@/config/claims'
import { formatFeeBps, platformFeeLine } from '@/lib/protocol-fee'
import {
  CLIENT_GENERATION_GIVE_UP_MS,
  MAX_TASKS,
  PLACEHOLDER_IMAGE_URL,
  STEP_FIELDS,
  addsHumanityTask,
  campaignSchema,
  collectErrors,
  fieldId,
  isHttpUrl,
  newTask,
  parseIdList,
  taskSchema,
  taskTypeLabel,
  type CampaignFormValues,
} from './campaign-form'
import { AiDraftPanel, type GenerationError } from './ai-draft'
import { campaignSaves, campaignTasks, nftDepositSave, nftItems, sendSaves, type CampaignSave, type UnsavedPart } from './campaign-save'
import { DraftNotice } from './draft-notice'
import { deleteDraft, readDraft, type DraftContent } from './draft-store'
import { GoLiveChecklist } from './go-live'
import { HostGate, type HostGatePreview } from './host-gate'
import { NotSaved } from './not-saved'
import { TaskSummaryRow } from './task-summary-row'
import { SETUP_WAIT, SetupNotice, type SetupState } from './setup-notice'
import { checkSetup, isDone, isRewardLocked, nftBatches, stepsLeft, type Setup, type SetupCheck, type SetupStep } from './setup-progress'
import { runAlone, setupReads } from './setup-reads'
import type { BotConfig } from './task-editor'
import { RailPanels, WizardRail, WizardRailDisclosure } from './wizard-rail'
import { useDraftAutosave } from './use-draft-autosave'
import { CheckRow, CopyableAddress, Notice, ReviewSection } from './wizard-ui'

// Step 2 only: the expanded task editor (type menu, Discord/Telegram/payment/Humanity/X fields)
// loads when the host reaches it, not with the route (keeps /create-campaign within its
// first-load budget once #45's X fields landed in it).
const TaskEditor = dynamic(() => import('./task-editor').then((m) => m.TaskEditor), {
  ssr: false,
  loading: () => <div className="h-[22rem] rounded-[10px] border border-rule-strong bg-surface" aria-hidden="true" />,
})

/**
 * /create-campaign: the host gate, then the campaign wizard (08-site phase 2, app-design §2.4–2.5).
 * Moved here from page.tsx (a page can't take props) so the dev fixture can render wallet-only
 * states. What the setup has done, and what it still needs, is in setup-progress.ts.
 */

export type WizardWallet = {
  address: string | null
  isConnected: boolean
  role: 'host' | 'participant' | null
  checkRoles: (address: string) => Promise<void>
}

const GENERATION_ERROR_TITLES: Partial<Record<GenerationErrorCategory, string>> = {
  sign_in: 'Sign in with your wallet first',
  daily_limit: 'No more AI drafts today',
  rate_limit: 'The AI service is busy',
  timeout: 'That took too long',
  config: 'AI drafting isn’t set up',
  network: 'We couldn’t reach the AI service',
  validation: 'Check your description',
  api_error: 'The AI service had a problem',
}

/** Initial state for the dev fixture (/_dev/create-campaign) only. Production never passes it. */
export type WizardFixture = {
  step?: number
  values?: Partial<CampaignFormValues>
  aiOpen?: boolean
  aiPrompt?: string
  generating?: boolean
  generationError?: GenerationError
  /** How far the campaign's setup is, once it has started. */
  setup?: Setup
  setupState?: SetupState
  phase?: 'form' | 'created'
  unsaved?: UnsavedPart[]
  /** Press Continue once on mount (shows the inline errors and the summary). */
  continueOnMount?: boolean
  /** Collapse the first n tasks. */
  collapseFirst?: number
  gate?: HostGatePreview
  /** Preview the redeploy-coupled fee-cap note (app-design §3.3). */
  feeCapNote?: boolean
  /** Stand-ins for the bot config (NEXT_PUBLIC_DISCORD_BOT_INVITE_URL / _TELEGRAM_BOT_USERNAME). */
  bots?: BotConfig
  /** Keep the form in this browser, as the real page does. */
  keepDraft?: boolean
}

/** The redeployed Web3Campaigns caps any protocol fee at 10% (contracts PR #26; claims.feeCapEnforced). */
const FEE_CAP_SHIPPED = claims.feeCapEnforced

const STEPS = [
  { name: 'Details', hint: 'Name, schedule, image', title: 'Tell people what it is', lead: 'What participants see first: the name, the pitch, when it runs and a cover image.' },
  { name: 'Tasks', hint: 'What participants do', title: 'What should people do?', lead: 'Add the tasks that make a wallet eligible. Each task says how it’s checked, and participants see the same label.' },
  { name: 'Rewards', hint: 'What they receive', title: 'What do they get?', lead: 'What eligible wallets receive, and how it’s paid out. It’s escrowed when you create the campaign.' },
  { name: 'Review', hint: 'Check, then create', title: 'Check, then create', lead: 'Check everything before the campaign is created on-chain. It starts as a draft.' },
]

/** A section heading inside a step (an h2 under the step's h1). */
function StepSection({ title, help, id, children, className }: { title: string; help?: React.ReactNode; id?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={className} aria-labelledby={id}>
      <h2 id={id} className="text-[1.0625rem] font-semibold text-ink">
        {title}
      </h2>
      {help && <p className="mt-1 text-[0.8125rem] leading-snug text-ink-2">{help}</p>}
      <div className="mt-4 grid gap-5">{children}</div>
    </section>
  )
}

/** An empty form. The dates come from the schedule. */
const EMPTY_FORM: DraftContent['values'] = {
  title: '',
  shortDescription: '',
  description: '',
  imageUrl: PLACEHOLDER_IMAGE_URL,
  humanityGated: false,
  maxParticipants: '',
  tasks: [
    {
      type: 'SOCIAL_FOLLOW',
      isOptional: true, // self-reported → optional by default
      description: '',
      verificationData: '',
      discordInviteLink: '',
      telegramInviteLink: '',
    },
  ],
  reward: {
    type: 'ERC20',
    tokenAddress: '0x' as `0x${string}`,
    amount: '',
    name: '',
    settlementMode: 'MERKLE',
    rankTiers: [],
    scoreTiers: [],
    taskPoints: [],
  },
}
const NO_NFTS: NftRow[] = [{ id: '', qty: '1' }]

/** How often a transaction that isn't confirmed yet is looked up again. */
const CONFIRM_POLL_MS = 6000
/** The transactions that finish a step; the others (an approval, the token, the points) can be sent again. */
const finishes = (tx: SetupTx, step: SetupStep) => tx === step || (tx === 'deposit' && step.startsWith('nfts:'))
/** It failed or was refused, so it isn't on the blockchain and won't be. */
const didntHappen = (error: unknown) =>
  ['revert', 'rejected', 'gas'].includes(describeContractError(error).kind) || (error as { code?: string })?.code === 'TRANSACTION_REPLACED'

/** Delete an uploaded cover that no campaign uses. The server checks that this wallet uploaded it. */
function deleteUpload({ url, token }: UploadedImage) {
  fetch('/api/uploadthing/cleanup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageUrl: url, uploadToken: token }),
  }).catch((error) => console.warn('Failed to clean up the uploaded image:', error))
}

/**
 * One form per wallet: another wallet gets its own draft. Disconnecting keeps the form as it is,
 * and so does switching wallets once the campaign is being created: only this form can finish it.
 * `round` starts it again from what this browser has saved.
 */
export function CreateCampaign({ wallet, fixture }: { wallet: WizardWallet; fixture?: WizardFixture }) {
  const [owner, setOwner] = useState(wallet.address)
  const [round, setRound] = useState(0)
  const [isCreating, setIsCreating] = useState(false)
  if (wallet.address && wallet.address !== owner && !isCreating) setOwner(wallet.address)
  return <Wizard key={`${owner}:${round}`} wallet={wallet} fixture={fixture} owner={owner} onReload={() => setRound((r) => r + 1)} onCreating={setIsCreating} />
}

type WizardProps = { wallet: WizardWallet; fixture?: WizardFixture; owner: string | null; onReload: () => void; onCreating: (isCreating: boolean) => void }

function Wizard({ wallet, fixture, owner, onReload, onCreating }: WizardProps) {
  const storageKey = owner && (!fixture || fixture.keepDraft) ? walletDraftKey(owner) : null
  const [{ draft: restored, expired }] = useState(() => (storageKey ? readDraft(browserStorage(), storageKey) : { draft: null, expired: null }))
  // The Schedule field's input model. `dates` (what the schema validates and submit sends) is
  // always DERIVED from this via scheduleToDates — never edited directly — so the field, the
  // Review step and submit can't disagree. See src/lib/campaign-schedule.ts.
  const [emptySchedule] = useState(() => defaultScheduleState())
  const [schedule, setSchedule] = useState<ScheduleState>(restored?.schedule ?? emptySchedule)
  // Time has passed since: a start that's gone by now would move, or the end is too close.
  const [restoredDatesFit] = useState(() => {
    const now = new Date()
    return !restored || !!restored.setup || (!scheduledStartWillMove(schedule, now) && campaignDatesSchema.safeParse(scheduleToDates(schedule, now)).success)
  })
  // Step 0 ("Generate with AI") is now a panel on Details, so the wizard opens on step 1. A restored
  // draft opens where it was; one whose campaign is being set up, on Review.
  const [step, setStep] = useState(fixture?.step ?? (restored?.setup ? 4 : restored && restoredDatesFit ? restored.step : 1))
  const [aiOpen, setAiOpen] = useState(fixture?.aiOpen ?? !(restored?.values.title || restored?.values.description))
  const [isLoading, setIsLoading] = useState(false)
  const [isGenerating, setIsGenerating] = useState(fixture?.generating ?? false)
  // Real elapsed time instead of fake stage timers: the client can't see which stage the
  // server is in, and a "Reviewing quality…" that never moves read as a hang.
  const [generationStartedAt, setGenerationStartedAt] = useState<number | null>(fixture?.generating ? Date.now() - 12_000 : null)
  const [generationNow, setGenerationNow] = useState(() => Date.now())
  // Bumped on every start, cancel, skip and give-up. A response only applies if its id is still
  // current — so a late result can never overwrite a form the host has moved on from.
  const generationIdRef = useRef(0)
  const [generationError, setGenerationError] = useState<{
    message: string
    retryable: boolean
    category: string
  } | null>(fixture?.generationError ?? null)
  const [aiPrompt, setAiPrompt] = useState(fixture?.aiPrompt ?? restored?.aiPrompt ?? '')
  const [uploadedImage, setUploadedImage] = useState<(UploadedImage & { wallet: string | null }) | null>(restored?.cover ? { ...restored.cover, wallet: owner } : null)
  // v0.6.0 Draft flow: creation is a multi-tx sequence (createCampaign -> batchAddTasks ->
  // configureERC20Reward -> fund -> setMaxParticipants), always landing in Draft. Opening is
  // a SEPARATE, explicit action gated by the go-live checklist below (FR-H6).
  const [wizardPhase, setWizardPhase] = useState<'form' | 'created'>(fixture?.phase ?? 'form')
  // How far the setup is (setup-progress.ts), noted in the draft before and after each transaction, so
  // a retry or a refresh carries on from there and nothing is sent twice. The ref has it straight away.
  const [setup, setSetup] = useState<Setup | null>(restored?.setup ?? fixture?.setup ?? null)
  const setupRef = useRef(setup)
  const [setupState, setSetupState] = useState<SetupState>(fixture?.setupState ?? (restored?.setup ? 'checking' : 'ok'))
  const campaignId = setup?.campaignId ?? null
  const campaignCreated = campaignId !== null
  // What the last step couldn't save. The campaign can't be opened from here until it's empty.
  const [unsaved, setUnsaved] = useState<UnsavedPart[]>(fixture?.unsaved ?? [])
  const [creationProgress, setCreationProgress] = useState<string | null>(null)
  const [feeEnabled, setFeeEnabled] = useState(false)
  // The fee module's rate in bps (src/lib/protocol-fee.ts). Starts from the address book: with no
  // fee module configured it's 0 ("None during beta") until the live read says otherwise.
  const [feeBps, setFeeBps] = useState<number | null | undefined>(config.addresses.feeModule ? undefined : 0)
  const [isOpening, setIsOpening] = useState(false)
  const router = useRouter()
  const { toast } = useToast()
  const { address, isConnected, role, checkRoles } = wallet
  // The uploaded cover. Only the wallet that uploaded it can save it, so it doesn't follow the host
  // to another wallet.
  const cover = uploadedImage?.wallet === address ? uploadedImage : null
  const changeCover = (image: UploadedImage | null) => {
    if (cover && cover.url !== image?.url) deleteUpload(cover)
    setUploadedImage(image && { ...image, wallet: address })
  }
  const uploadedImageRef = useRef<UploadedImage | null>(null)

  const form = useForm<CampaignFormValues>({
    resolver: zodResolver(campaignSchema),
    defaultValues: {
      ...(restored?.values ?? EMPTY_FORM),
      dates: scheduleToDates(campaignCreated ? emptySchedule : schedule, new Date()),
      ...fixture?.values,
    },
    mode: 'onChange',
  })

  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: 'tasks',
  })
  const {
    fields: rankTierFields,
    append: appendRankTier,
    remove: removeRankTier,
  } = useFieldArray({ control: form.control, name: 'reward.rankTiers' })
  const {
    fields: scoreTierFields,
    append: appendScoreTier,
    remove: removeScoreTier,
  } = useFieldArray({ control: form.control, name: 'reward.scoreTiers' })

  const rewardType = form.watch('reward.type')
  const settlementMode = form.watch('reward.settlementMode')
  const rankTiersWatched = form.watch('reward.rankTiers')
  const scoreTiersWatched = form.watch('reward.scoreTiers')
  const taskPointsWatched = form.watch('reward.taskPoints')
  const humanityGatedWatched = form.watch('humanityGated')
  const applySchedule = (next: ScheduleState) => {
    setSchedule(next)
    form.setValue('dates', scheduleToDates(next, new Date()), { shouldValidate: true, shouldDirty: true })
  }
  // "As soon as it's created" and preset durations are relative to NOW, so `dates` goes stale
  // while the tab sits open. Re-derive every minute; Next and submit re-derive again anyway.
  // Once the campaign exists its start/end are fixed on-chain (`setup`) and nothing reads `dates`:
  // it only has to stay valid, or finishing the setup of a short campaign would be refused.
  useEffect(() => {
    if (campaignCreated) form.setValue('dates', scheduleToDates(emptySchedule, new Date()))
    const t = setInterval(() => {
      form.setValue('dates', scheduleToDates(campaignCreated ? emptySchedule : schedule, new Date()), {
        shouldValidate: Boolean(form.formState.errors.dates),
      })
    }, 60_000)
    return () => clearInterval(t)
  }, [schedule, form, campaignCreated, emptySchedule])
  const tasks = form.watch('tasks')

  // --- Rewards step: token pre-flight, real symbol, tier totals, fee quote ---------------------
  const rewardTokenAddress = form.watch('reward.tokenAddress')
  const rewardAmount = form.watch('reward.amount')
  const nftStandard: 'ERC721' | 'ERC1155' = form.watch('reward.nftStandard') ?? 'ERC721'
  const [nftRows, setNftRows] = useState<NftRow[]>(restored?.nftRows ?? NO_NFTS)
  const applyNftRows = (rows: NftRow[]) => {
    setNftRows(rows)
    const { tokenIds, tokenAmounts } = nftRowsToStrings(rows)
    const revalidate = Boolean((form.formState.errors.reward as any)?.tokenIds)
    form.setValue('reward.tokenIds', tokenIds, { shouldDirty: true, shouldValidate: revalidate })
    form.setValue('reward.tokenAmounts', tokenAmounts, { shouldDirty: true, shouldValidate: revalidate })
  }
  const tokenCheck = useRewardTokenCheck({
    tokenAddress: rewardType === 'None' ? undefined : rewardTokenAddress,
    owner: address,
    kind: rewardType === 'ERC20' ? 'ERC20' : rewardType === 'ERC721' ? nftStandard : null,
    items: rewardType === 'ERC721' ? nftRows : undefined,
  })
  const tokenStatus =
    rewardType === 'None'
      ? null
      : tokenVerdict(tokenCheck, {
          kind: rewardType === 'ERC20' ? 'ERC20' : nftStandard,
          chainId: config.chainId,
          amount: rewardType === 'ERC20' ? rewardAmount : undefined,
          connected: Boolean(address),
        })
  const rewardToken =
    rewardType === 'ERC20' && tokenCheck.status === 'done' && tokenCheck.result.kind === 'erc20'
      ? tokenCheck.result
      : null
  const tokenSymbol = rewardToken?.symbol ?? 'tokens'
  // The reward is fixed once any of it is locked. The payout method, as soon as the campaign exists.
  const rewardLocked = isRewardLocked(setup)
  const settlementLocked = campaignCreated
  const tiersEditable = rewardType === 'ERC20' && settlementMode !== 'MERKLE' && !isDone(setup, 'tiers')
  const minStep = setupState !== 'ok' ? 4 : !campaignCreated ? 1 : !rewardLocked || tiersEditable ? 3 : 4
  const payoutLabel =
    settlementMode === 'RANK_TIERED'
      ? 'Ranked'
      : settlementMode === 'SCORE_TIERED'
        ? 'By points'
        : 'Equal split'
  // No decimals fallback: every caller already requires rewardToken; if one ever doesn't, show a
  // dash rather than a number scaled by a guessed 18.
  const fmtToken = (v: bigint) =>
    rewardToken ? `${formatTokenAmount(v, rewardToken.decimals)} ${tokenSymbol}` : '—'

  const poolParsed = rewardToken && rewardAmount ? parseTokenAmount(rewardAmount, rewardToken.decimals) : null
  const poolGross = poolParsed?.ok ? poolParsed.value : null
  // The real fee from the registered fee module (quoteProtocolFee), never a hardcoded 0.
  const [feeQuote, setFeeQuote] = useState<{ gross: bigint; fee: bigint | null } | null>(null)
  useEffect(() => {
    if (poolGross === null) {
      setFeeQuote(null)
      return
    }
    let cancelled = false
    const gross = poolGross
    const t = setTimeout(() => {
      quoteProtocolFee(gross).then((fee) => {
        if (!cancelled) setFeeQuote({ gross, fee })
      })
    }, 400)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [poolGross])
  // undefined = still loading; null = couldn't read it.
  const fee = feeQuote && poolGross !== null && feeQuote.gross === poolGross ? feeQuote.fee : undefined
  const poolNet = poolGross !== null && typeof fee === 'bigint' ? poolGross - fee : null

  const funding = ((): { gross: string; fee: string; net: string; note: string | null } => {
    if (poolGross === null) {
      return { gross: `${rewardAmount || '0'} ${tokenSymbol}`, fee: '—', net: '—', note: 'Enter a valid token and amount to see the breakdown.' }
    }
    if (fee === undefined) return { gross: fmtToken(poolGross), fee: 'Calculating…', net: '…', note: null }
    if (fee === null) {
      return feeEnabled
        ? { gross: fmtToken(poolGross), fee: 'Couldn’t read', net: 'Unknown', note: 'The fee couldn’t be read right now. Check the amounts in your wallet before signing.' }
        : { gross: fmtToken(poolGross), fee: 'None', net: fmtToken(poolGross), note: null }
    }
    return {
      gross: fmtToken(poolGross),
      fee: fee === BigInt(0) ? 'None' : fmtToken(fee),
      net: fmtToken(poolGross - fee),
      note: fee > BigInt(0) ? 'The platform fee is taken from the pool when it’s funded.' : null,
    }
  })()

  const rankPayoutFooter = ((): TierFooter => {
    if (!rewardToken || !rankTiersWatched?.length || rankTierProblem(rankTiersWatched)) return null
    const max = rankTiersMaxPayout(rankTiersWatched, rewardToken.decimals)
    if (max === null) return null
    const pool = poolNet ?? poolGross
    if (pool === null) return { tone: 'muted', text: `Tiers pay out up to ${fmtToken(max)} in total.` }
    if (max > pool) {
      return {
        tone: 'warn',
        text: `Tiers can pay out up to ${fmtToken(max)}, but only ${fmtToken(pool)} will be escrowed. If every tier fills, the last wallets to claim won’t be paid.`,
      }
    }
    return { tone: 'muted', text: `Tiers pay out up to ${fmtToken(max)} of the ${fmtToken(pool)} escrowed.` }
  })()

  const scorePayoutFooter = ((): TierFooter => {
    if (!rewardToken || !scoreTiersWatched?.length || scoreTierProblem(scoreTiersWatched)) return null
    const maxPer = scoreTiersMaxPerWallet(scoreTiersWatched, rewardToken.decimals)
    if (!maxPer) return null
    const pool = poolNet ?? poolGross
    if (pool === null) return { tone: 'muted', text: `Each wallet gets at most ${fmtToken(maxPer)}.` }
    const covers = pool / maxPer
    if (covers === BigInt(0)) {
      return { tone: 'warn', text: `The pool can’t cover even one wallet at the top tier (${fmtToken(maxPer)}).` }
    }
    return {
      tone: 'muted',
      text: `Each wallet gets at most ${fmtToken(maxPer)}. The pool covers ${covers.toString()} wallet${covers === BigInt(1) ? '' : 's'} even if all of them reach the top tier.`,
    }
  })()

  // Keep reward.taskPoints aligned 1:1 with the tasks array (index i = tasks[i]'s points) as
  // tasks are added/removed, only while SCORE_TIERED is actually selected (no-op otherwise).
  useEffect(() => {
    if (settlementMode !== 'SCORE_TIERED') return
    const current = form.getValues('reward.taskPoints') || []
    if (current.length !== tasks.length) {
      const resized = tasks.map((_, i) => current[i] ?? 0)
      form.setValue('reward.taskPoints', resized)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks.length, settlementMode])

  // --- The draft in this browser ---------------------------------------------------------------
  const draft = useDraftAutosave(
    storageKey,
    () => {
      const { dates: _, ...values } = form.getValues()
      return { step, aiPrompt, schedule, values, nftRows, cover: uploadedImage && { url: uploadedImage.url, token: uploadedImage.token }, setup: setupRef.current }
    },
    { step: 1, aiPrompt: '', schedule: emptySchedule, values: EMPTY_FORM, nftRows: NO_NFTS, cover: null, setup: null },
    !!restored,
  )
  const { queue: queueDraft } = draft
  useEffect(() => {
    const typed = form.watch(queueDraft)
    return () => typed.unsubscribe()
  }, [form, queueDraft])
  useEffect(queueDraft, [queueDraft, step, aiPrompt, schedule, nftRows, uploadedImage])
  useEffect(() => {
    if (expired && storageKey) {
      if (expired.cover) deleteUpload(expired.cover)
      deleteDraft(browserStorage(), storageKey)
    }
    if (!restoredDatesFit) form.trigger('dates')
    if (restored?.setup) checkProgress()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // What is saved already, so the last step sends only what's new or didn't go through.
  const savedRef = useRef(new Set<string>())
  const saveKey = ({ url, body }: CampaignSave) => JSON.stringify([url, body])
  /** Save the off-chain part of the campaign. Resolves to what couldn't be saved. */
  const save = async (all: CampaignSave[]): Promise<UnsavedPart[]> => {
    const saves = all.filter((s) => !savedRef.current.has(saveKey(s)))
    if (saves.length === 0) return []
    try {
      await ensureSession(getWalletBrowserProvider(), address)
    } catch (e) {
      return saves.map((s) => ({ ...s, reason: (e as Error).message }))
    }
    const notSaved = await sendSaves(saves)
    const failed = new Set(notSaved.map(saveKey))
    saves.map(saveKey).forEach((key) => failed.has(key) || savedRef.current.add(key))
    return notSaved
  }
  /** Everything is sent and saved, so the draft is no longer needed. */
  const finished = () => {
    draft.discard()
    toast({
      title: 'Campaign created',
      description: `Campaign ${setupRef.current?.campaignId} is funded and ready. Open it when you’re ready to go live.`,
    })
  }
  const retrySave = async () => {
    setIsLoading(true)
    const notSaved = await save(unsaved)
    setIsLoading(false)
    setUnsaved(notSaved)
    if (notSaved.length === 0) finished()
    else toast({ variant: 'destructive', title: 'Not saved yet', description: notSaved[0].reason })
  }
  // Ask before closing or reloading while the AI draft is written, the setup runs, or details that
  // aren't saved are only on this page.
  const wouldLose = isGenerating || isLoading || (unsaved.length > 0 && !draft.isKept)
  useEffect(() => {
    if (!wouldLose) return
    const ask = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [wouldLose])

  // --- The setup: several transactions, noted one by one -----------------------------------------
  const noteSetup = (next: Setup | null) => {
    if (JSON.stringify(next) === JSON.stringify(setupRef.current)) return
    setupRef.current = next
    setSetup(next)
    draft.saveOver()
  }

  /** Ask the blockchain how far the setup is. False when it can't go on yet; the notice says why. */
  const checkProgress = async (): Promise<boolean> => {
    const current = setupRef.current
    if (!current || !owner || !storageKey) return true
    let result: SetupCheck
    try {
      result = await checkSetup(current, form.getValues(), setupReads(owner))
    } catch (e) {
      console.warn('Could not check the campaign on the blockchain:', e)
      setSetupState('unreadable')
      return false
    }
    // Something else was noted while this was being read.
    if (setupRef.current !== current) return false
    if (result.state === 'over') {
      // Cancelled: what's filled in can be used for a new campaign. Opened: there's nothing to finish.
      const isCancelled = result.status === 'Cancelled'
      toast({
        title: `Campaign ${current.campaignId} is ${isCancelled ? 'cancelled' : 'already open'}`,
        description: isCancelled ? 'What you filled in is still here, for a new campaign.' : 'This form is for a new campaign.',
      })
      if (isCancelled) noteSetup(null)
      else draft.discard()
      onReload()
      return false
    }
    if (result.state !== 'ready') {
      setSetupState(result.state)
      return false
    }
    // The locked token is what the tiers are set for, whatever the form says.
    if (result.lockedToken && result.lockedToken.toLowerCase() !== form.getValues('reward.tokenAddress')?.toLowerCase()) {
      form.setValue('reward.tokenAddress', result.lockedToken as `0x${string}`)
    }
    noteSetup(result.setup)
    setSetupState('ok')
    return true
  }
  const checkAgain = () => {
    setSetupState('checking')
    checkProgress()
  }
  useEffect(() => {
    if (setupState !== 'confirming' || fixture) return
    const t = setInterval(checkProgress, CONFIRM_POLL_MS)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setupState])
  /** The host says the wallet never sent it. */
  const notSent = () => {
    const { campaignId: known, ...rest } = setupRef.current!
    noteSetup(known ? { ...rest, campaignId: known, sending: null } : null)
    setSetupState('ok')
  }

  // Leaving the page stops the setup before the next question to the wallet.
  const hasLeft = useRef(false)
  useEffect(() => {
    hasLeft.current = false
    return () => {
      hasLeft.current = true
    }
  }, [])
  const sendFor =
    (step: SetupStep): SendSetupTx =>
    async (tx, request) => {
      if (hasLeft.current) throw new SetupStopped()
      if (!finishes(tx, step)) return setupConfirmed(await request())
      const note = (change: Partial<Setup>) => noteSetup({ ...setupRef.current!, ...change })
      note({ sending: { step } })
      try {
        const sent = await request()
        note({ sending: { step, hash: sent.hash } })
        const receipt = await setupConfirmed(sent)
        note({ ...(step === 'create' && { campaignId: createdCampaignId(receipt) }), done: [...setupRef.current!.done, step], sending: null })
        return receipt
      } catch (e) {
        if (didntHappen(e)) step === 'create' ? noteSetup(null) : note({ sending: null })
        throw e
      }
    }

  /** Only a definite "no" stops the host: each one would otherwise be refused after the campaign exists. */
  const rewardProblem = (): { title: string; description: string } | null => {
    // Once it's locked the token is fixed, and its amount has already left the wallet.
    if (rewardType === 'None' || rewardLocked) return null
    if (tokenCheck.status === 'checking') return { title: 'Still checking the token', description: 'Give it a second, then continue.' }
    return tokenStatus?.blocking ? { title: 'Fix the reward before continuing', description: tokenStatus.blocking } : null
  }

  const onSubmit = async (data: CampaignFormValues) => {
    const stop = (title: string, description: string) => toast({ variant: 'destructive', title, description })
    if (!isConnected || !address) return stop('Connect your wallet first', 'Connect the wallet you host with to create a campaign.')
    if (address !== owner) return stop('Switch back to your other wallet', `Only ${owner} can finish setting up this campaign.`)
    if (data.reward.type === 'None') return stop('Not available yet', 'Off-chain rewards are coming in a later phase — choose ERC20 or NFT for now.')
    if (draft.changedElsewhere) return stop('Changed in another tab', 'Choose which draft to use at the top of the page first.')
    const problem = rewardProblem()
    if (problem) return stop(problem.title, problem.description)

    setIsLoading(true)
    const wasFree = await runAlone(`${storageKey}:setup`, () => runSetup(data))
    if (!wasFree) stop('Already being set up', 'Another tab is setting up this campaign. Finish it there.')
    setCreationProgress(null)
    setIsLoading(false)
  }

  // createCampaign -> batchAddTasks -> save the details and task settings -> lock the reward -> tiers
  // -> participant cap -> save what's left. Always lands in Draft: opening is a separate, explicit
  // step gated by the go-live checklist (see wizardPhase==='created'). Steps that are done are skipped.
  const runSetup = async (data: CampaignFormValues) => {
    // The details and the task settings (Discord server, Telegram chat, payment terms) are saved
    // host-only, which needs a wallet sign-in session. Get it BEFORE the first transaction:
    // finding out after the campaign exists would leave it with tasks nobody can verify.
    setCreationProgress('Checking your sign-in…')
    try {
      await ensureSession(getWalletBrowserProvider(), address)
    } catch (e) {
      toast({ variant: 'destructive', title: 'Sign in with your wallet first', description: `${(e as Error).message} Nothing was sent.` })
      return
    }
    if (setupRef.current) {
      setCreationProgress('Checking what’s done…')
      if (!(await checkProgress())) return
    }
    const { reward } = data
    const left = (step: SetupStep) => stepsLeft(setupRef.current, data).includes(step)
    try {
      if (left('create')) {
        const timing = await resolveTiming()
        if (!timing) return
        setCreationProgress('Creating the campaign…')
        noteSetup({ campaignId: null, ...timing, done: [], sending: null })
        await createDraftCampaign({ title: data.title, ...timing }, sendFor('create'))
      }
      const campaignId = setupRef.current!.campaignId!

      if (left('tasks')) {
        setCreationProgress('Adding the tasks…')
        await addDraftTasks(campaignId, campaignTasks(data), sendFor('tasks'))
      }

      // Saved now, not only at the end: the reward takes a few more wallet confirmations, and the host
      // may not come back to finish them. What doesn't go through is sent again as the last step.
      const details = campaignSaves({ campaignId, data, cover })
      setCreationProgress('Saving campaign details…')
      await save(details)

      // The token as it's locked: checkProgress may have corrected it.
      const tokenAddress = form.getValues('reward.tokenAddress') || ''
      let decimals: number | undefined
      if (reward.type === 'ERC20' && left('fund')) {
        setCreationProgress('Configuring and funding the reward pool…')
        ;({ decimals } = await configureAndFundERC20Reward(campaignId, tokenAddress, reward.amount, sendFor('fund')))
      }

      if (reward.type === 'ERC20' && left('tiers')) {
        const isRanked = reward.settlementMode === 'RANK_TIERED'
        setCreationProgress(isRanked ? 'Configuring rank tiers…' : 'Configuring score tiers and task points…')
        // Decimals scale every tier amount, so they're never guessed: read from this exact token, or stop.
        decimals ??= (await getERC20TokenInfo(tokenAddress))?.decimals
        if (decimals === undefined) {
          toast({
            variant: 'destructive',
            title: 'Couldn’t read the token’s decimals',
            description:
              'Your campaign is created and funded, but its reward tiers weren’t set. Check your connection and click “Finish setup”. The steps already done are skipped.',
          })
          return
        }
        if (isRanked) {
          await configureRankTiers(campaignId, sortRankTiers(reward.rankTiers || []), decimals, sendFor('tiers'))
        } else {
          // Every task the host added, 0 included: a value sent by an earlier try is replaced. Not the
          // verified-human task that's added after them: a check that lets people in earns no points.
          const points = data.tasks.map((_, taskIndex) => ({ taskIndex, points: Number(reward.taskPoints?.[taskIndex]) || 0 }))
          await configureTaskPoints(campaignId, points, sendFor('tiers'))
          await configureScoreTiers(campaignId, sortScoreTiers(reward.scoreTiers || []), decimals, sendFor('tiers'))
        }
      }

      if (reward.type === 'ERC721') {
        const batches = nftBatches(reward)
        for (const [i, { step, ids, amounts }] of batches.entries()) {
          if (!left(step)) continue
          setCreationProgress(batches.length > 1 ? `Depositing NFTs (part ${i + 1} of ${batches.length})…` : 'Depositing NFTs…')
          if (reward.nftStandard === 'ERC1155') await depositERC1155Rewards(campaignId, reward.tokenAddress, ids, amounts, sendFor(step))
          else await depositERC721Rewards(campaignId, reward.tokenAddress, ids, sendFor(step))
        }
        details.push(nftDepositSave(campaignId, reward))
        await save(details)
      }

      if (left('cap')) {
        setCreationProgress('Setting participant cap…')
        await setCampaignMaxParticipantsOnChain(campaignId, Number(data.maxParticipants), sendFor('cap'))
      }

      setCreationProgress('Saving campaign details…')
      const notSaved = await save(details)
      setUnsaved(notSaved)
      setWizardPhase('created')
      if (notSaved.length === 0) finished()
    } catch (e) {
      // Why it failed is already shown by the underlying web3-service call. An uploaded image stays:
      // the form still shows it, and clicking Create again uses it.
      if (e instanceof SetupStopped) {
        toast({ title: 'The setup is paused', description: 'You left the page, so nothing more was sent. Open “New campaign” to finish it.' })
      } else if (setupRef.current?.sending) {
        await checkProgress()
      }
    }
  }

  /** The start and end to create the campaign with (unix seconds), or null when they don't work. */
  const resolveTiming = async (): Promise<{ startTime: number; endTime: number } | null> => {
    // The contract checks startTime against the block the tx is MINED in. Resolve against
    // the latest block's timestamp (not Date.now() — a skewed local clock is exactly how a
    // "future" start ends up in the chain's past), moving any start closer than
    // START_BUFFER_SEC out. Then re-check the duration with that effective start: moving the
    // start later can push a campaign under 1 hour, and that must stop here, before any tx,
    // rather than revert on-chain.
    let chainNow: number
    try {
      chainNow = await getLatestBlockTimestamp()
    } catch {
      toast({
        variant: 'destructive',
        title: 'Could not check the network time',
        description: 'We couldn’t read the current block time, so nothing was submitted. Check your connection and try again.',
      })
      return null
    }
    // Re-derive from the Schedule input against CHAIN time: "as soon as it's created" and
    // preset durations are relative to now, and the form's `dates` were derived from the local
    // clock whenever they last refreshed.
    const submittedDates = scheduleToDates(schedule, new Date(chainNow * 1000))
    form.setValue('dates', submittedDates)
    const timing = resolveCampaignTiming({
      pickedStart: Math.floor(submittedDates.from.getTime() / 1000),
      end: Math.floor(submittedDates.to.getTime() / 1000),
      chainNow,
    })
    const timingError = campaignTimingMessage(timing)
    if (timingError) {
      toast({ variant: 'destructive', title: 'Adjust the campaign dates', description: timingError })
      // Send the host back to where the dates live and surface the same message inline.
      setStep(1)
      form.setError('dates', { type: 'custom', message: timingError })
      return null
    }
    return { startTime: timing.startTime, endTime: timing.endTime }
  }

  useEffect(() => {
    uploadedImageRef.current = uploadedImage
  }, [uploadedImage])

  // FR-H5: read live whether a protocol fee module is registered, so the funding
  // itemization on the review step is honest rather than hardcoded.
  useEffect(() => {
    if (wizardPhase === 'form') {
      getProtocolFeeBps().then((bps) => {
        setFeeBps(bps)
        // null = a module is set but unreadable: still a fee, so Review says it couldn't read it.
        setFeeEnabled(bps !== 0)
      })
    }
  }, [step, wizardPhase])

  // Another wallet's form may only take this one's place when this one can be found again.
  useEffect(() => onCreating(isLoading || (campaignCreated && !draft.isKept)), [onCreating, isLoading, campaignCreated, draft.isKept])

  // Leaving without creating the campaign, in a browser that doesn't keep the draft: delete the
  // image that was uploaded for it. Refs, because this has to see the latest values, not the ones
  // from the first render.
  const { kept: draftKept } = draft
  useEffect(() => {
    return () => {
      if (!setupRef.current && !draftKept.current && uploadedImageRef.current) deleteUpload(uploadedImageRef.current)
    }
  }, [draftKept])

  const startOver = () => {
    // Once there's a campaign, the image may be its cover.
    if (cover && !setup) deleteUpload(cover)
    uploadedImageRef.current = null
    draft.discard()
    onReload()
  }

  const nextStep = async () => {
    let fieldsToValidate:
      | (keyof CampaignFormValues)[]
      | `tasks.${number}.${'description' | 'type'}`[]
      | `reward.${'type' | 'tokenAddress' | 'amount' | 'name'}`[] = []
    if (step === 1 && !campaignCreated) {
      form.setValue('dates', scheduleToDates(schedule, new Date()))
    }
    if (step === 1)
      fieldsToValidate = [
        'title',
        'shortDescription',
        'description',
        'dates',
        'imageUrl',
      ]
    if (step === 2) fieldsToValidate = ['tasks']
    if (step === 3) fieldsToValidate = ['reward', 'maxParticipants']

    const isValid = await form.trigger(fieldsToValidate as any)
    if (!isValid) {
      // 08-site: errors show inline; with 2 or more, a summary at the top links to each field.
      const errs = collectErrors(form.formState.errors as Record<string, unknown>, STEP_FIELDS[step] ?? [])
      if (step === 2) {
        const taskErrors = (form.formState.errors.tasks ?? []) as unknown[]
        setCollapsedTasks((c) => {
          const next = { ...c }
          fields.forEach((f, i) => {
            if (taskErrors[i]) delete next[f.id]
          })
          return next
        })
      }
      setSummaryFor(step)
      setTimeout(() => {
        if (errs.length > 1) summaryRef.current?.focus()
        else if (errs[0]) document.getElementById(errs[0].id)?.focus()
      }, 50)
      return
    }
    // The token pre-flight lives outside the schema (it's async, on-chain).
    const problem = step === 3 ? rewardProblem() : null
    if (problem) {
      toast({ variant: 'destructive', ...problem })
      return
    }
    setStep((s) => s + 1)
  }

  // Something stopped being valid after its step, like a start time that has passed since.
  const onInvalid = (errs: Record<string, unknown>) => {
    const broken = [1, 2, 3].find((n) => collectErrors(errs, STEP_FIELDS[n]).length > 0)
    if (!broken) return
    toast({ variant: 'destructive', title: 'Check this before you create the campaign', description: collectErrors(errs, STEP_FIELDS[broken])[0].message })
    if (broken < minStep) return
    setStep(broken)
    setSummaryFor(broken)
  }

  // Back never returns to a step whose values are already on-chain: Details/Schedule/Tasks once
  // the campaign exists, and Rewards once it's funded — unless tier rows are still unset there.
  const prevStep = () => setStep((s) => Math.max(minStep, s - 1))

  const handleGenerate = async () => {
    if (!aiPrompt) {
      toast({
        variant: 'destructive',
        title: 'Describe your project first',
        description: 'Write a short description of your project.',
      })
      return
    }
    if (aiPrompt.trim().length < 20) {
      toast({
        variant: 'destructive',
        title: 'That description is too short',
        description:
          'Please provide at least 20 characters so the AI has enough context to work with.',
      })
      return
    }
    const myId = ++generationIdRef.current
    const isCurrent = () => generationIdRef.current === myId
    const failed = (category: GenerationErrorCategory, message: string, retryable: boolean) => {
      setGenerationError({ message, retryable, category })
      toast({
        variant: 'destructive',
        title: GENERATION_ERROR_TITLES[category] ?? 'The draft didn’t work',
        description: message,
        duration: 8000,
      })
    }
    setIsGenerating(true)
    setGenerationError(null)
    setGenerationStartedAt(null)

    // Drafting needs a sign-in. The clock starts after it: reading a wallet message takes time.
    try {
      await ensureSession(getWalletBrowserProvider(), address)
    } catch (e) {
      if (!isCurrent()) return
      setIsGenerating(false)
      failed('sign_in', (e as Error).message, true)
      return
    }
    if (!isCurrent()) return
    setGenerationStartedAt(Date.now())
    setGenerationNow(Date.now())

    // Client-side give-up. The server budget (AI_PIPELINE_BUDGET_MS, ~70s worst case) should
    // always answer first; this only fires if the request itself is stuck or was dropped.
    const giveUp = setTimeout(() => {
      if (!isCurrent()) return
      generationIdRef.current++ // ignore whatever arrives later
      setIsGenerating(false)
      setGenerationStartedAt(null)
      setGenerationError({
        message: 'This is taking longer than usual. Try again, or create the campaign manually.',
        retryable: true,
        category: 'timeout',
      })
    }, CLIENT_GENERATION_GIVE_UP_MS)

    try {
      const result = await generateCampaign(aiPrompt)
      if (!isCurrent()) return // cancelled, skipped or given up — don't touch the form
      if (!result.ok) {
        failed(result.error.category, result.error.userMessage, result.error.retryable)
        return
      }
      const { draft: written } = result

      const currentValues = form.getValues()
      form.reset({
        ...currentValues,
        title: written.title,
        shortDescription: written.shortDescription,
        description: written.description,
        // AI tasks get the same default as hand-added ones: self-reported → optional.
        tasks: written.tasks.map((t) => {
          // Prefill X fields from the AI's wording when it names a handle / post (#45; the host
          // can edit them).
          const target = parseXTarget(t.description)
          return {
            ...t,
            isOptional: isSelfReportedTask(t.type),
            xHandle: target.handle ? `@${target.handle}` : undefined,
            xPostUrl: target.handle && target.tweetId ? `https://x.com/${target.handle}/status/${target.tweetId}` : undefined,
          }
        }),
      })
      draft.saveNow()
      toast({
        title: 'Draft ready',
        description: 'Check the name, descriptions and tasks, and change anything you like.',
      })
      setStep(1)
      setAiOpen(false)
    } catch (e) {
      // The action returns its own failures; this is a request that never got an answer.
      if (!isCurrent()) return
      console.error('Error generating campaign:', e)
      failed('network', 'We couldn’t reach DappDrop. Check your connection, then try again.', true)
    } finally {
      clearTimeout(giveUp)
      if (isCurrent()) {
        setIsGenerating(false)
        setGenerationStartedAt(null)
      }
    }
  }

  /** Stop waiting. The server call can't be aborted mid-flight, but its result is ignored. */
  const cancelGeneration = () => {
    generationIdRef.current++
    setIsGenerating(false)
    setGenerationStartedAt(null)
  }

  useEffect(() => {
    if (!isGenerating) return
    const t = setInterval(() => setGenerationNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [isGenerating])
  const generationSeconds =
    generationStartedAt === null ? null : Math.max(0, Math.floor((generationNow - generationStartedAt) / 1000))

  // ---------------------------------------------------------------------------------------------
  // View state (08-site phase 2). Declared before the gate's early return, like every hook above.
  // ---------------------------------------------------------------------------------------------
  const [collapsedTasks, setCollapsedTasks] = useState<Record<string, true>>({})
  const [summaryFor, setSummaryFor] = useState<number | null>(null)
  const summaryRef = useRef<HTMLDivElement>(null)
  const firstStepRender = useRef(true)
  useEffect(() => {
    // A new step starts at the top of the page (the stepper and the step's question).
    if (firstStepRender.current) {
      firstStepRender.current = false
      return
    }
    window.scrollTo({ top: 0 })
  }, [step, wizardPhase])
  useEffect(() => {
    if (!fixture) return
    if (fixture.collapseFirst) {
      setCollapsedTasks(Object.fromEntries(fields.slice(0, fixture.collapseFirst).map((f) => [f.id, true as const])))
    }
    if (fixture.continueOnMount) nextStep()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (fixture?.gate || role !== 'host') {
    return (
      <HostGate
        isConnected={isConnected}
        address={address}
        checking={isConnected && role === null}
        onGranted={() => (address ? checkRoles(address) : undefined)}
        preview={fixture?.gate}
      />
    )
  }

  const created = step === 4 && wizardPhase === 'created' && campaignCreated
  const notSaved = created && unsaved.length > 0
  const meta = notSaved
    ? { title: 'Your campaign isn’t fully saved.', lead: 'It’s created and funded as a draft. Save the rest before you open it.' }
    : created
      ? { title: 'Your campaign is a draft.', lead: 'Open it now, or later from your dashboard.' }
      : STEPS[step - 1]
  const summaryErrors = summaryFor === step ? collectErrors(form.formState.errors as Record<string, unknown>, STEP_FIELDS[step] ?? []) : []
  const errors = form.formState.errors
  const rewardErrors = (errors.reward ?? {}) as Record<string, { message?: string } | undefined>

  // --- The rail -------------------------------------------------------------------------------
  const title = form.watch('title')
  const selfReportedCount = tasks.filter((t) => isSelfReportedTask(t.type)).length
  const nftCount = Number(nftPrizeCount(nftRowsFromStrings(form.watch('reward.tokenIds') || '', form.watch('reward.tokenAmounts')), nftStandard))
  const rewardSoFar =
    step < 3
      ? 'Next step'
      : rewardType === 'ERC20'
        ? rewardAmount
          ? `${rewardAmount} ${rewardToken ? tokenSymbol : ''}`.trim()
          : 'Not set yet'
        : rewardType === 'ERC721'
          ? `${plural(nftCount, 'NFT')}`
          : 'Not set yet'
  const soFar: KeyValueItem[] = [
    { label: 'Name', value: <span className="font-sans text-[0.875rem]">{title?.trim() || '—'}</span> },
    {
      label: 'Runs',
      value: `${schedule.startMode === 'now' ? 'From creation' : 'Scheduled'} · ${schedule.preset === 'custom' ? 'custom end' : plural(schedule.preset, 'day')}`,
    },
    { label: 'Tasks', value: `${tasks.length}${selfReportedCount ? ` · ${selfReportedCount} self-reported` : ''}` },
    { label: 'Reward', value: <span className={step < 3 ? 'text-ink-3' : undefined}>{rewardSoFar}</span> },
  ]
  if (step >= 3 && rewardType !== 'None') soFar.push({ label: 'Payout', value: rewardType === 'ERC721' ? 'One NFT each' : payoutLabel })
  const gas = { label: 'Network gas', value: `Yours, in ${DEPLOYMENT_CHAIN.gasSymbol}` }
  // app-design §3.3: "{x}% · the contract caps it at 10%" with a fee module set, else "None during beta".
  const feeWords = (f: string) => {
    if (f === 'None') return feeEnabled ? 'None' : 'None during beta'
    // An amount ("25 EXAMPLE") gets its rate; "Calculating…", "Couldn’t read" and "—" stay as they are.
    return typeof feeBps === 'number' && feeBps > 0 && /\d/.test(f) ? `${f} · ${formatFeeBps(feeBps)}` : f
  }
  const payNow: KeyValueItem[] = [{ label: 'Platform fee', value: platformFeeLine(feeBps, FEE_CAP_SHIPPED) }, gas]
  const payReview: KeyValueItem[] =
    rewardType === 'ERC20'
      ? [
          { label: 'Taken from your wallet', value: funding.gross },
          { label: 'Platform fee', value: feeWords(funding.fee) },
          { label: <span className="font-semibold text-ink">Escrowed for rewards</span>, value: <span className="font-semibold">{funding.net}</span> },
          gas,
        ]
      : [{ label: 'NFTs to deposit', value: `${nftCount} × ${nftStandard}` }, gas]
  const rail = step === 4 ? { pay: payReview, payNote: rewardType === 'ERC20' ? funding.note : null } : { soFar, pay: payNow }
  const feeCapNote = FEE_CAP_SHIPPED || !!fixture?.feeCapNote

  const goTo = (s: number) => setStep(s)
  const addsTask = addsHumanityTask({ humanityGated: humanityGatedWatched, tasks })
  const maxOwnTasks = MAX_TASKS - (addsTask ? 1 : 0)
  // Zod reports an error on the list itself as `message`; React Hook Form moves it to `root` for a field array.
  const tasksError = form.formState.errors.tasks as { message?: string; root?: { message?: string } } | undefined
  const tasksRootError = tasksError?.root?.message ?? tasksError?.message
  const addTask = () => {
    // Finished tasks fold into one line each (mockup wizard.html); incomplete ones stay open.
    setCollapsedTasks((c) => {
      const next = { ...c }
      fields.forEach((f, i) => {
        if (taskSchema.safeParse(tasks[i]).success) next[f.id] = true
      })
      return next
    })
    append(newTask())
  }

  return (
    <PageContainer>
      <PageHeader
        size="md"
        eyebrow={
          <>
            New campaign · <b className="font-normal text-signal">{created ? 'Created' : stepEyebrow(step - 1, STEPS.length)}</b>
          </>
        }
        title={meta.title}
        lead={meta.lead}
      />

      {notSaved ? (
        <div className="mt-10">
          <NotSaved campaignId={campaignId!} unsaved={unsaved} isSaving={isLoading} onRetry={retrySave} />
        </div>
      ) : created ? (
        <div className="mt-10">
          <GoLiveChecklist
            campaignId={campaignId!}
            endDate={new Date(setup!.endTime * 1000)}
            isOpening={isOpening}
            onOpen={async () => {
              if (fixture) return
              setIsOpening(true)
              try {
                await openCampaign(campaignId!, toast)
                router.push(`/campaign/${campaignId}`)
              } catch {
                // Error toast already shown by openCampaign.
              } finally {
                setIsOpening(false)
              }
            }}
            onLater={() => (fixture ? undefined : router.push(`/campaign/${campaignId}`))}
          />
        </div>
      ) : (
        <>
          <WizardStepper
            className="mt-10"
            current={step - 1}
            steps={STEPS.map((s, i) => ({
              name: s.name,
              hint: s.hint,
              // Done steps link back, except those already fixed on-chain (see minStep).
              onSelect: i + 1 >= minStep && i + 1 < step ? () => goTo(i + 1) : undefined,
            }))}
          />
          {setup && !draft.changedElsewhere ? (
            (!isLoading || restored?.setup) && (
              <SetupNotice setup={setup} state={setupState} next={stepsLeft(setup, form.getValues())[0]} onCheckAgain={checkAgain} onNotSent={notSent} onStartOver={startOver} />
            )
          ) : (
            <DraftNotice
              restoredFrom={restored?.savedAt ?? null}
              hasCover={!!cover}
              changedElsewhere={draft.changedElsewhere}
              onLoadLatest={onReload}
              onKeepThisOne={draft.saveOver}
              onStartOver={startOver}
            />
          )}
          <FormProvider {...form}>
            <div className="mt-10 grid grid-cols-1 items-start gap-10 lg:grid-cols-[minmax(0,1fr)_21rem]">
              <form onSubmit={fixture ? (e) => e.preventDefault() : form.handleSubmit(onSubmit, onInvalid)} noValidate className="grid min-w-0 grid-cols-1 gap-8" aria-label={`Step ${step}: ${STEPS[step - 1].name}`}>
                <ErrorSummary ref={summaryRef} errors={summaryErrors} focusOnMount={false} />

                {step === 1 && (
                  <>
                    {!campaignCreated && (
                      <AiDraftPanel
                        open={aiOpen}
                        onOpen={() => setAiOpen(true)}
                        prompt={aiPrompt}
                        onPromptChange={(v) => {
                          setAiPrompt(v)
                          if (generationError) setGenerationError(null)
                        }}
                        isGenerating={isGenerating}
                        seconds={generationSeconds}
                        error={generationError}
                        onGenerate={handleGenerate}
                        onCancel={cancelGeneration}
                        onSkip={() => {
                          // Skipping mid-generation stops waiting, so a late result can't overwrite what they type.
                          if (isGenerating) cancelGeneration()
                          setAiOpen(false)
                        }}
                      />
                    )}
                    <Controller
                      control={form.control}
                      name="title"
                      render={({ field, fieldState }) => (
                        <Field id={fieldId('title')} label="Campaign name" error={fieldState.error?.message} count={<CharCount value={field.value ?? ''} min={5} />}>
                          {(p) => <Input {...p} placeholder="e.g. Testnet launch quest" {...field} />}
                        </Field>
                      )}
                    />
                    <Controller
                      control={form.control}
                      name="shortDescription"
                      render={({ field, fieldState }) => (
                        <Field id={fieldId('shortDescription')} label="Short description" help="Shown on the campaign card in the list." error={fieldState.error?.message} count={<CharCount value={field.value ?? ''} min={10} />}>
                          {(p) => <Textarea {...p} placeholder="One or two sentences that make people want to join." rows={2} className="min-h-0 resize-none" {...field} />}
                        </Field>
                      )}
                    />
                    <Controller
                      control={form.control}
                      name="description"
                      render={({ field, fieldState }) => (
                        <Field id={fieldId('description')} label="Detailed description" help="Shown on the campaign page." error={fieldState.error?.message} count={<CharCount value={field.value ?? ''} min={50} />}>
                          {(p) => <Textarea {...p} placeholder="Explain the project, why people should take part, and what they get for it." rows={6} {...field} />}
                        </Field>
                      )}
                    />
                    <div id={fieldId('dates')} tabIndex={-1} role="group" aria-labelledby="schedule-h" className="grid gap-[0.45rem] outline-none">
                      <p id="schedule-h" className="text-[0.9375rem] font-semibold text-ink">
                        Schedule
                      </p>
                      <p className="-mt-0.5 mb-1 text-[0.8125rem] leading-snug text-ink-2">
                        Times are in your local time zone. Campaigns run between 1 hour and 365 days, and the start and end can’t be changed after creation.
                      </p>
                      <ScheduleField value={schedule} onChange={applySchedule} />
                      {/* The schema's issue sits on `dates` itself (no path). */}
                      {(errors.dates as { message?: string } | undefined)?.message && <InlineError>{(errors.dates as { message?: string }).message}</InlineError>}
                    </div>
                    <Controller
                      control={form.control}
                      name="imageUrl"
                      render={({ field, fieldState }) => (
                        <Field
                          id={fieldId('imageUrl')}
                          label="Cover image"
                          optional
                          help="Shown on the campaign card and page. Upload one, or paste a link to an image. You can change it after the campaign is created."
                          error={fieldState.error?.message}
                        >
                          {(p) => (
                            <div className="grid gap-3">
                              {/* The placeholder is the form's "no image" value, so it renders as the empty dropzone. */}
                              <CampaignImageUpload
                                address={address}
                                value={cover?.url ?? (field.value !== PLACEHOLDER_IMAGE_URL && isHttpUrl(field.value) ? field.value : null)}
                                onUploadComplete={(image) => {
                                  changeCover(image)
                                  form.setValue('imageUrl', PLACEHOLDER_IMAGE_URL, { shouldValidate: true })
                                }}
                                onRemove={() => {
                                  changeCover(null)
                                  form.setValue('imageUrl', PLACEHOLDER_IMAGE_URL, { shouldValidate: true })
                                }}
                              />
                              <Input
                                {...p}
                                placeholder="Or paste an image URL"
                                {...field}
                                value={cover?.url ?? (field.value === PLACEHOLDER_IMAGE_URL ? '' : field.value)}
                                onChange={(e) => {
                                  // Clearing the input means "no image", not an invalid URL.
                                  field.onChange(e.target.value.trim() || PLACEHOLDER_IMAGE_URL)
                                  changeCover(null)
                                }}
                              />
                            </div>
                          )}
                        </Field>
                      )}
                    />
                    <Controller
                      control={form.control}
                      name="humanityGated"
                      render={({ field }) => (
                        <CheckRow
                          id={fieldId('humanityGated')}
                          checked={!!field.value}
                          onCheckedChange={field.onChange}
                          label={
                            <>
                              Verified humans only <span className="ml-1.5 text-[0.8125rem] text-ink-3">Optional; off by default</span>
                            </>
                          }
                          description="Only wallets verified with Humanity Protocol can get a reward. Participants see it as a required task, so they know before they join."
                        />
                      )}
                    />
                  </>
                )}

                {step === 2 && (
                  <>
                    {addsTask && (
                      <Notice title="A required verified-human task will be added">
                        “Verified humans only” is on, so participants see this task with yours and have to finish it to get a reward. You don’t need to add it yourself.
                      </Notice>
                    )}
                    {tasks.length > 0 && tasks.every((t) => isSelfReportedTask(t.type)) && (
                      <Notice>Every task is self-reported. Add a checked task (Discord, Telegram or a verified-human check) to keep bots out.</Notice>
                    )}
                    <div className="grid gap-5">
                      {(() => {
                        // Consecutive collapsed tasks share one panel (mockup wizard.html).
                        const out: React.ReactNode[] = []
                        let run: React.ReactNode[] = []
                        const flush = (key: string) => {
                          if (run.length) out.push(<Panel key={`run-${key}`} pad={false}>{run}</Panel>)
                          run = []
                        }
                        fields.forEach((f, i) => {
                          if (collapsedTasks[f.id]) {
                            run.push(<TaskSummaryRow key={f.id} index={i} onEdit={() => setCollapsedTasks(({ [f.id]: _, ...rest }) => rest)} />)
                          } else {
                            flush(f.id)
                            out.push(
                              <TaskEditor
                                key={f.id}
                                index={i}
                                bots={fixture?.bots}
                                canRemove={fields.length > 1}
                                onRemove={() => remove(i)}
                                onDone={
                                  fields.length > 1
                                    ? async () => {
                                        if (await form.trigger(`tasks.${i}`)) setCollapsedTasks((c) => ({ ...c, [f.id]: true }))
                                      }
                                    : undefined
                                }
                              />,
                            )
                          }
                        })
                        flush('end')
                        return out
                      })()}
                    </div>
                    <Button
                      variant="secondary"
                      className="justify-self-start"
                      onClick={addTask}
                      disabled={fields.length >= maxOwnTasks}
                      disabledReason={fields.length >= maxOwnTasks ? `A campaign can have up to ${MAX_TASKS} tasks${addsTask ? ', including the verified-human task' : ''}.` : undefined}
                    >
                      + Add a task <span className="font-mono text-[0.8125rem] text-ink-3">· {fields.length} so far</span>
                    </Button>
                    {tasksRootError && <InlineError>{tasksRootError}</InlineError>}
                  </>
                )}

                {step === 3 && (
                  <>
                    {rewardLocked ? (
                      <Panel tone="outline" eyebrow="Funded on-chain · locked">
                        <p className="text-[0.875rem] text-ink-2">
                          The reward can’t be changed now.
                          {tiersEditable ? ' You can still fix the tiers below, then finish setup on the Review step.' : ' Finish setup on the Review step.'}
                        </p>
                        <KeyValueList
                          className="mt-3"
                          items={[
                            {
                              label: rewardType === 'ERC20' ? 'Pool' : 'Items',
                              value:
                                rewardType === 'ERC20'
                                  ? `${Number.isFinite(Number(rewardAmount)) ? Number(rewardAmount).toLocaleString(undefined, { maximumFractionDigits: 18 }) : rewardAmount} ${tokenSymbol}`
                                  : `${nftCount} × ${nftStandard}`,
                            },
                            { label: rewardType === 'ERC20' ? 'Token' : 'Collection', value: <CopyableAddress address={rewardTokenAddress ?? ''} /> },
                            ...(rewardType === 'ERC20' ? [{ label: 'Payout', value: payoutLabel }] : []),
                          ]}
                        />
                      </Panel>
                    ) : (
                      <>
                        <Controller
                          control={form.control}
                          name="reward.type"
                          render={({ field }) => (
                            <StepSection id="reward-type-h" title="What kind of reward?" help="Rewards are escrowed when the campaign is created and paid out after it ends.">
                              <OptionCards
                                ariaLabel="Reward type"
                                value={field.value}
                                onChange={field.onChange}
                                columns={3}
                                options={[
                                  { value: 'ERC20', title: 'Token pool', description: 'An ERC20 token, escrowed now and paid out after the campaign ends.' },
                                  { value: 'ERC721', title: 'NFTs', description: 'ERC721 or ERC1155 items, one per qualifying wallet.' },
                                  { value: 'None', title: 'Something else', description: 'A text reward, like a Discord role.', hint: 'Coming in a later phase', disabled: true },
                                ]}
                              />
                            </StepSection>
                          )}
                        />
                        {rewardType === 'ERC721' && (
                          <Controller
                            control={form.control}
                            name="reward.nftStandard"
                            render={({ field }) => (
                              <StepSection id="nft-std-h" title="NFT standard">
                                <OptionCards
                                  ariaLabel="NFT standard"
                                  value={field.value ?? 'ERC721'}
                                  onChange={field.onChange}
                                  columns={2}
                                  options={[
                                    { value: 'ERC721', title: 'ERC721', description: 'Each token ID is one unique item.' },
                                    { value: 'ERC1155', title: 'ERC1155', description: 'Each token ID can have a quantity.' },
                                  ]}
                                />
                              </StepSection>
                            )}
                          />
                        )}
                        {rewardType !== 'None' && (
                          <Controller
                            control={form.control}
                            name="reward.tokenAddress"
                            render={({ field, fieldState }) => (
                              <div className="grid gap-2">
                                <Field id={fieldId('reward.tokenAddress')} label={rewardType === 'ERC20' ? 'Token contract address' : 'NFT contract address'} error={fieldState.error?.message}>
                                  {(p) => <Input {...p} placeholder="0x…" className="font-mono text-[0.875rem]" autoComplete="off" spellCheck={false} {...field} value={field.value === '0x' ? '' : field.value} />}
                                </Field>
                                {/* Pre-flight: is it a contract on this network, the right kind, and do you hold enough, before any transaction. */}
                                <RewardTokenStatus verdict={tokenStatus} />
                              </div>
                            )}
                          />
                        )}
                        {rewardType === 'ERC20' && (
                          <Controller
                            control={form.control}
                            name="reward.amount"
                            render={({ field, fieldState }) => (
                              <Field
                                id={fieldId('reward.amount')}
                                label="Total reward pool"
                                help={`The total escrowed on-chain when you create the campaign.${settlementMode === 'MERKLE' ? ' After it ends, it’s split equally among every wallet that finished every task.' : ' Paid out by the tiers below.'}`}
                                error={fieldState.error?.message}
                              >
                                {(p) => (
                                  <div className="relative">
                                    {/* Text + inputMode, not type="number": a number box changes value when the page scrolls over it and accepts "1e5". */}
                                    <Input {...p} inputMode="decimal" autoComplete="off" placeholder="10000" className={rewardToken ? 'pr-20 font-mono' : 'font-mono'} {...field} />
                                    {rewardToken && <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center font-mono text-[0.8125rem] text-ink-2">{rewardToken.symbol}</span>}
                                  </div>
                                )}
                              </Field>
                            )}
                          />
                        )}
                      </>
                    )}

                    {!rewardLocked && settlementLocked && rewardType === 'ERC20' && (
                      <Notice>
                        <span className="font-semibold text-ink">Payout: {payoutLabel}.</span> Set when the campaign was created on-chain, so it can’t be changed now.
                      </Notice>
                    )}
                    {rewardType === 'ERC20' && !settlementLocked && (
                      <Controller
                        control={form.control}
                        name="reward.settlementMode"
                        render={({ field }) => (
                          <StepSection id="payout-h" title="How the pool is paid out">
                            <OptionCards
                              ariaLabel="How the pool is paid out"
                              value={field.value ?? 'MERKLE'}
                              onChange={field.onChange}
                              options={[
                                {
                                  value: 'MERKLE',
                                  title: 'Equal split',
                                  description: 'Every wallet that finishes every task gets the same share. You publish the reward list after the end; claims open 24 hours later.',
                                  hint: 'Best for simple, fair drops',
                                },
                                {
                                  value: 'RANK_TIERED',
                                  title: 'Ranked',
                                  description: 'Paid by finishing order, e.g. the first 10 wallets get 100 each. Worked out on-chain; claims open as soon as the campaign ends.',
                                  hint: 'Best for races and early-bird rewards',
                                },
                                {
                                  value: 'SCORE_TIERED',
                                  title: 'By points',
                                  description: 'Each task is worth points; a wallet is paid by the tier its score reaches. Worked out on-chain; claims open as soon as the campaign ends.',
                                  hint: 'Best for rewarding deeper engagement',
                                },
                              ]}
                            />
                          </StepSection>
                        )}
                      />
                    )}

                    {rewardType === 'ERC20' && settlementMode === 'RANK_TIERED' && tiersEditable && (
                      <div id={fieldId('reward.rankTiers')} tabIndex={-1} className="grid gap-4 rounded-[10px] border border-rule-strong p-5 outline-none">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <h2 className="text-[1.0625rem] font-semibold text-ink">Rank tiers</h2>
                            <p className="mt-1 text-[0.8125rem] text-ink-2">Rank 1 is the first wallet to finish every task. Up to {MAX_TIERS} tiers.</p>
                          </div>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={(rankTiersWatched?.length ?? 0) >= MAX_TIERS}
                            disabledReason={`Up to ${MAX_TIERS} tiers.`}
                            // Continues right after the highest rank already covered, so tiers never overlap by default.
                            onClick={() => appendRankTier(nextRankTier(rankTiersWatched || []))}
                          >
                            + Add a tier
                          </Button>
                        </div>
                        {rankTierFields.length > 0 && (
                          <div aria-hidden="true" className="hidden grid-cols-[1fr_1fr_1.4fr_5rem] gap-3 font-mono text-[0.75rem] uppercase tracking-[0.08em] text-ink-3 sm:grid">
                            <span>From rank</span>
                            <span>To rank</span>
                            <span>{rewardToken ? `${rewardToken.symbol} each` : 'Amount each'}</span>
                          </div>
                        )}
                        {rankTierFields.map((f, i) => (
                          <div key={f.id} className="grid grid-cols-2 items-end gap-3 border-b border-rule pb-4 last:border-b-0 sm:grid-cols-[1fr_1fr_1.4fr_5rem] sm:border-b-0 sm:pb-0">
                            {(
                              [
                                ['startRank', 'From rank', 'numeric', undefined],
                                ['endRank', 'To rank', 'numeric', undefined],
                                ['amount', rewardToken ? `${rewardToken.symbol} each` : 'Amount each', 'decimal', '100'],
                              ] as const
                            ).map(([key, label, mode, ph]) => (
                              <Controller
                                key={key}
                                control={form.control}
                                name={`reward.rankTiers.${i}.${key}`}
                                render={({ field, fieldState }) => (
                                  <label className="grid gap-1.5">
                                    <span className="text-[0.8125rem] text-ink-2 sm:sr-only">
                                      {label}
                                      <span className="sr-only">, tier {i + 1}</span>
                                    </span>
                                    <Input id={fieldId(`reward.rankTiers.${i}.${key}`)} inputMode={mode} placeholder={ph} aria-invalid={fieldState.error ? true : undefined} className="font-mono" {...field} />
                                  </label>
                                )}
                              />
                            ))}
                            <button type="button" className="dd-link min-h-12 justify-self-start text-small text-ink sm:justify-self-end" aria-label={`Remove tier ${i + 1}`} onClick={() => removeRankTier(i)}>
                              Remove
                            </button>
                          </div>
                        ))}
                        <TierSummary
                          problem={rankTiersWatched?.length ? rankTierProblem(rankTiersWatched) : null}
                          schemaMessage={rewardErrors.rankTiers?.message}
                          rows={sortRankTiers(rankTiersWatched || []).map((t) => ({
                            label: Number(t.startRank) === Number(t.endRank) ? `Rank ${t.startRank}` : `Ranks ${t.startRank}–${t.endRank}`,
                            value: `${t.amount || '0'} ${tokenSymbol} each`,
                          }))}
                          footer={rankPayoutFooter}
                        />
                      </div>
                    )}

                    {rewardType === 'ERC20' && settlementMode === 'SCORE_TIERED' && tiersEditable && (
                      <>
                        <div id={fieldId('reward.scoreTiers')} tabIndex={-1} className="grid gap-4 rounded-[10px] border border-rule-strong p-5 outline-none">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <h2 className="text-[1.0625rem] font-semibold text-ink">Score tiers</h2>
                              <p className="mt-1 text-[0.8125rem] text-ink-2">A wallet is paid by the highest tier its score reaches. Any order is fine.</p>
                            </div>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={(scoreTiersWatched?.length ?? 0) >= MAX_TIERS}
                              disabledReason={`Up to ${MAX_TIERS} tiers.`}
                              onClick={() =>
                                appendScoreTier({
                                  // A fresh minimum above every existing one, so two tiers never start with the same threshold.
                                  minScore: (scoreTiersWatched || []).reduce((m, t) => Math.max(m, Number(t.minScore) + 1 || 0), 0),
                                  amount: '',
                                })
                              }
                            >
                              + Add a tier
                            </Button>
                          </div>
                          {scoreTierFields.length > 0 && (
                            <div aria-hidden="true" className="hidden grid-cols-[1fr_1.4fr_5rem] gap-3 font-mono text-[0.75rem] uppercase tracking-[0.08em] text-ink-3 sm:grid">
                              <span>Minimum score</span>
                              <span>{rewardToken ? `${rewardToken.symbol} per wallet` : 'Amount per wallet'}</span>
                            </div>
                          )}
                          {scoreTierFields.map((f, i) => (
                            <div key={f.id} className="grid grid-cols-2 items-end gap-3 border-b border-rule pb-4 last:border-b-0 sm:grid-cols-[1fr_1.4fr_5rem] sm:border-b-0 sm:pb-0">
                              {(
                                [
                                  ['minScore', 'Minimum score', 'numeric', undefined],
                                  ['amount', rewardToken ? `${rewardToken.symbol} per wallet` : 'Amount per wallet', 'decimal', '100'],
                                ] as const
                              ).map(([key, label, mode, ph]) => (
                                <Controller
                                  key={key}
                                  control={form.control}
                                  name={`reward.scoreTiers.${i}.${key}`}
                                  render={({ field, fieldState }) => (
                                    <label className="grid gap-1.5">
                                      <span className="text-[0.8125rem] text-ink-2 sm:sr-only">
                                        {label}
                                        <span className="sr-only">, tier {i + 1}</span>
                                      </span>
                                      <Input id={fieldId(`reward.scoreTiers.${i}.${key}`)} inputMode={mode} placeholder={ph} aria-invalid={fieldState.error ? true : undefined} className="font-mono" {...field} />
                                    </label>
                                  )}
                                />
                              ))}
                              <button type="button" className="dd-link col-span-2 min-h-12 justify-self-start text-small text-ink sm:col-span-1 sm:justify-self-end" aria-label={`Remove tier ${i + 1}`} onClick={() => removeScoreTier(i)}>
                                Remove
                              </button>
                            </div>
                          ))}
                          <TierSummary
                            problem={scoreTiersWatched?.length ? scoreTierProblem(scoreTiersWatched) : null}
                            schemaMessage={rewardErrors.scoreTiers?.message}
                            rows={sortScoreTiers(scoreTiersWatched || []).map((t) => ({ label: `Score ${t.minScore}+`, value: `${t.amount || '0'} ${tokenSymbol}` }))}
                            footer={scorePayoutFooter}
                          />
                        </div>
                        <div id={fieldId('reward.taskPoints')} tabIndex={-1} className="grid gap-3 rounded-[10px] border border-rule-strong p-5 outline-none">
                          <div>
                            <h2 className="text-[1.0625rem] font-semibold text-ink">Points per task</h2>
                            <p className="mt-1 text-[0.8125rem] text-ink-2">How many points each task adds to a wallet’s score. A task with 0 points doesn’t affect scoring.</p>
                          </div>
                          {tasks.map((t, i) => (
                            <div key={i} className="grid gap-1.5 border-t border-rule pt-3">
                              <div className="flex items-center justify-between gap-3">
                                <label htmlFor={fieldId(`reward.taskPoints.${i}`)} className="min-w-0 text-[0.875rem] text-ink">
                                  <span className="font-mono text-[0.75rem] text-ink-3">{String(i + 1).padStart(2, '0')}</span> {t.description || '(no description yet)'}
                                  <span className="block text-[0.8125rem] text-ink-2">{taskTypeLabel(t.type)}</span>
                                </label>
                                <Controller
                                  control={form.control}
                                  name={`reward.taskPoints.${i}`}
                                  render={({ field }) => <Input id={fieldId(`reward.taskPoints.${i}`)} inputMode="numeric" className="w-24 shrink-0 font-mono" {...field} />}
                                />
                              </div>
                              {isSelfReportedTask(t.type) && Number(taskPointsWatched?.[i] ?? 0) > 0 && (
                                <p className="flex items-baseline gap-2 text-[0.8125rem] text-ink-2">
                                  <span aria-hidden="true" className="font-mono font-semibold text-signal">
                                    !
                                  </span>
                                  This task is self-reported, so its points can be earned without doing anything.
                                </p>
                              )}
                            </div>
                          ))}
                          {rewardErrors.taskPoints?.message && <InlineError>{rewardErrors.taskPoints.message}</InlineError>}
                        </div>
                      </>
                    )}

                    {rewardType === 'ERC721' && !rewardLocked && (
                      <div id={fieldId('reward.tokenIds')} tabIndex={-1} className="grid gap-2 outline-none">
                        <p className="text-[0.9375rem] font-semibold text-ink">Tokens to deposit</p>
                        <p className="-mt-1 text-[0.8125rem] text-ink-2">{nftStandard === 'ERC1155' ? 'Each copy is one prize: a token with 10 copies goes to 10 wallets.' : 'Each token is one prize for one qualifying wallet.'} More than 100 rows are deposited in automatic batches.</p>
                        <NftTokenTable rows={nftRows} onChange={applyNftRows} standard={nftStandard} />
                        {rewardErrors.tokenIds?.message && <InlineError>{rewardErrors.tokenIds.message}</InlineError>}
                      </div>
                    )}

                    {rewardType === 'None' && (
                      <Controller
                        control={form.control}
                        name="reward.name"
                        render={({ field, fieldState }) => (
                          <Field id={fieldId('reward.name')} label="Reward description" error={fieldState.error?.message}>
                            {(p) => <Input {...p} placeholder="e.g. A special role in our Discord" {...field} />}
                          </Field>
                        )}
                      />
                    )}

                    <Controller
                      control={form.control}
                      name="maxParticipants"
                      render={({ field, fieldState }) => (
                        <Field
                          id={fieldId('maxParticipants')}
                          label="Participant cap"
                          optional
                          help="Once this many wallets have qualified, joining closes (up to 100,000). Leave it blank for no cap."
                          error={fieldState.error?.message}
                        >
                          {(p) => <Input {...p} inputMode="numeric" placeholder="No cap" className="font-mono" {...field} />}
                        </Field>
                      )}
                    />
                  </>
                )}

                {step === 4 &&
                  (() => {
                    const v = form.getValues()
                    const coverUrl = cover?.url ?? (v.imageUrl && v.imageUrl !== PLACEHOLDER_IMAGE_URL ? v.imageUrl : null)
                    // reward is a union by type; path reads keep each field typed regardless.
                    const amount = form.getValues('reward.amount')
                    const tokenAddress = form.getValues('reward.tokenAddress') || ''
                    const nftStd = form.getValues('reward.nftStandard') ?? 'ERC721'
                    // The start and end that were sent, once they were.
                    const summary = setup
                      ? scheduleSummary({ ...schedule, startMode: 'scheduled', scheduledStart: new Date(setup.startTime * 1000), preset: 'custom', customEnd: new Date(setup.endTime * 1000) }, new Date(0))
                      : scheduleSummary(schedule, new Date())
                    // Once the campaign exists on-chain its details and tasks are fixed, so only the
                    // reward (configured in later transactions) can still be edited.
                    const editable = minStep === 1
                    const payout =
                      rewardType === 'ERC721'
                        ? 'One NFT each'
                        : settlementMode === 'RANK_TIERED'
                          ? `Ranked · ${plural((rankTiersWatched || []).length, 'tier')}`
                          : settlementMode === 'SCORE_TIERED'
                            ? `By points · ${plural((scoreTiersWatched || []).length, 'tier')}`
                            : 'Equal split · reward list'
                    const humanityNote = humanityGatedWatched ? `Verified humans only${addsTask ? ' (a required task is added)' : ''}` : null
                    // `done`: what runSetup skips.
                    const left = stepsLeft(setup, v)
                    const txSteps = [
                      { label: 'Create the campaign', done: !left.includes('create') },
                      { label: 'Add its tasks', done: !left.includes('tasks') },
                      {
                        label:
                          rewardType === 'ERC20'
                            ? `Set the reward token, approve ${tokenSymbol} if needed, and fund the pool`
                            : `Deposit ${plural(nftCount, `${nftStd} item`)}, approving the collection first if needed`,
                        done: !left.some((l) => l === 'fund' || l.startsWith('nfts:')),
                      },
                      rewardType === 'ERC20' && settlementMode === 'RANK_TIERED' ? { label: 'Set the rank tiers', done: !left.includes('tiers') } : null,
                      rewardType === 'ERC20' && settlementMode === 'SCORE_TIERED' ? { label: 'Set the score tiers and task points', done: !left.includes('tiers') } : null,
                      v.maxParticipants ? { label: 'Set the participant cap', done: !left.includes('cap') } : null,
                      { label: 'Save the image, descriptions and task settings (no transaction)', done: false },
                    ].filter((x): x is { label: string; done: boolean } => !!x)

                    return (
                      <>
                        <Panel>
                          <ReviewSection title="The campaign" onEdit={editable ? () => setStep(1) : undefined} editLabel="Edit the campaign details">
                            {coverUrl && (
                              // eslint-disable-next-line @next/next/no-img-element -- host-supplied cover from any host
                              <img src={coverUrl} alt="" className="mb-2 aspect-[16/7] w-full rounded-md border border-rule bg-sunk object-cover" />
                            )}
                            <p className="dd-display text-[1.625rem] leading-[1.15] text-ink [overflow-wrap:anywhere]">{v.title}</p>
                            <p className="text-[0.9375rem] text-ink-2 [overflow-wrap:anywhere]">{v.shortDescription}</p>
                            <KeyValueList
                              className="mt-2"
                              items={[
                                { label: 'Cover image', value: coverUrl ? 'Added' : 'None' },
                                { label: 'Eligibility', value: humanityNote ?? 'Any wallet' },
                              ]}
                            />
                          </ReviewSection>
                          <ReviewSection title="Schedule" onEdit={editable ? () => setStep(1) : undefined} editLabel="Edit the schedule">
                            <p className="text-[0.9375rem] text-ink">{summary.primary}</p>
                            <p className="font-mono text-[0.8125rem] text-ink-2">{summary.utc}</p>
                            <p className="text-[0.8125rem] text-ink-3">The start and end can’t be changed after the campaign is created.</p>
                          </ReviewSection>
                          <ReviewSection title={`Tasks · ${v.tasks.length}`} onEdit={editable ? () => setStep(2) : undefined} editLabel="Edit the tasks">
                            <ol className="grid">
                              {v.tasks.map((task, i) => (
                                <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5 border-t border-rule py-3 first:border-t-0 first:pt-0">
                                  <span className="font-mono text-[0.8125rem] text-ink-3">{String(i + 1).padStart(2, '0')}</span>
                                  <span className="min-w-0 flex-1 text-[0.9375rem] text-ink [overflow-wrap:anywhere]">
                                    {task.description}
                                    {task.isOptional && <span className="ml-1.5 text-[0.8125rem] text-ink-3">(optional)</span>}
                                  </span>
                                  <VerificationChip method={TASK_VERIFICATION_METHOD[task.type as TaskType]} />
                                </li>
                              ))}
                            </ol>
                          </ReviewSection>
                          <ReviewSection title="Reward" onEdit={minStep <= 3 ? () => setStep(3) : undefined} editLabel="Edit the reward">
                            <KeyValueList
                              items={[
                                {
                                  label: rewardType === 'ERC20' ? 'Pool' : 'Items',
                                  value:
                                    rewardType === 'ERC20'
                                      ? `${Number.isFinite(Number(amount)) ? Number(amount).toLocaleString(undefined, { maximumFractionDigits: 18 }) : amount} ${tokenSymbol}`
                                      : `${nftCount} × ${nftStd}`,
                                },
                                { label: rewardType === 'ERC20' ? 'Token' : 'Collection', value: <CopyableAddress address={tokenAddress} /> },
                                { label: 'Payout', value: payout },
                                ...(v.maxParticipants ? [{ label: 'Participant cap', value: plural(Number(v.maxParticipants), 'wallet') }] : []),
                              ]}
                            />
                          </ReviewSection>
                        </Panel>

                        {/* FR-H5: itemise the funding transaction before the host signs it. Shown in
                            the rail on desktop and here below it. */}
                        <div className="grid gap-4 lg:hidden">
                          <RailPanels {...rail} feeCapNote={feeCapNote} />
                        </div>

                        <section aria-labelledby="create-steps-h" className="grid gap-3">
                          <h2 id="create-steps-h" className="text-[1.0625rem] font-semibold text-ink">
                            What happens when you click Create
                          </h2>
                          <ol className="border-y border-rule">
                            {txSteps.map((t, i) => (
                              <li key={i} className="flex items-baseline gap-3 border-t border-rule py-3 first:border-t-0">
                                <span className="w-6 shrink-0 font-mono text-[0.8125rem] text-ink-3">{String(i + 1).padStart(2, '0')}</span>
                                <span className={t.done ? 'text-ink-2' : 'text-ink'}>{t.label}</span>
                                {t.done && (
                                  <span className="ml-auto shrink-0 font-mono text-[0.8125rem] text-ink">
                                    <span aria-hidden="true" className="text-signal">
                                      ✓
                                    </span>{' '}
                                    Done
                                  </span>
                                )}
                              </li>
                            ))}
                          </ol>
                          <p className="text-[0.8125rem] leading-relaxed text-ink-2">
                            Your wallet asks you to confirm each transaction. If one fails, or you close this page, click “Finish setup” later and the finished steps are skipped. The campaign is created as a draft; you open it to participants in a separate, final step.
                          </p>
                        </section>
                      </>
                    )
                  })()}

                {step < 4 && <WizardRailDisclosure {...rail} feeCapNote={feeCapNote} />}

                {draft.isKept && !restored && !draft.changedElsewhere && <p className="text-[0.8125rem] text-ink-3">Your draft is saved in this browser as you go.</p>}

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-6">
                  {step > minStep ? (
                    <Button variant="secondary" size="sm" onClick={prevStep}>
                      <span aria-hidden="true">←</span> {STEPS[step - 2].name}
                    </Button>
                  ) : (
                    <span />
                  )}
                  {/* Two buttons, not one that changes type: otherwise the click on Continue lands on
                      the submit button and creates the campaign before the host has seen the review. */}
                  {step < 4 ? (
                    <Button key="continue" onClick={nextStep}>
                      Continue to {STEPS[step].name.toLowerCase()} <span aria-hidden="true">→</span>
                    </Button>
                  ) : (
                    <Button key="create" type="submit" loading={isLoading} disabled={setupState !== 'ok'} disabledReason={setupState !== 'ok' && !isLoading ? SETUP_WAIT[setupState] : undefined}>
                      {creationProgress || (setup ? 'Finish setup' : 'Create campaign')}
                    </Button>
                  )}
                </div>
              </form>
              <WizardRail {...rail} feeCapNote={feeCapNote} />
            </div>
          </FormProvider>
        </>
      )}
    </PageContainer>
  )
}
