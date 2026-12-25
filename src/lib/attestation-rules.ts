/**
 * The decisions behind recording a finished task, with no chain, database or `server-only`
 * import so they can be unit-tested (attestation-rules.test.ts). signer.ts and
 * attestation-queue.ts do the work.
 */
import { contractErrorName } from './contract-errors'

/** On-chain `CampaignStorage.CampaignStatus`. */
enum CampaignStatus {
  Draft = 0,
  Open = 1,
  Ended = 2,
  Closed = 3,
  Cancelled = 4,
}

/**
 * Why a campaign's tasks can't be completed right now, or null while it is running: Open
 * on-chain, started, and not past its end time (the same boundaries as campaign-status.ts).
 * Times are unix seconds.
 */
export function campaignNotRunningReason(
  campaign: { status: number; startTime: number; endTime: number },
  now: number,
): string | null {
  if (campaign.status === CampaignStatus.Draft) return 'The host hasn’t opened this campaign yet.'
  if (campaign.status === CampaignStatus.Cancelled) return 'This campaign was cancelled, so its tasks are closed.'
  if (campaign.status !== CampaignStatus.Open || now >= campaign.endTime) {
    return 'This campaign has ended, so its tasks can no longer be completed.'
  }
  if (now < campaign.startTime) return 'This campaign hasn’t started yet, so its tasks aren’t open.'
  return null
}

// ---------------------------------------------------------------------------
// Storing a request
// ---------------------------------------------------------------------------

/** The same task isn't asked for again within this time (BR-V5). */
const REPEAT_GUARD_MS = 5_000

/**
 * What a request does with the record already stored for the same task, wallet and version:
 *   create    nothing is stored yet
 *   too-soon  it was asked for moments ago
 *   join      it is waiting to be sent, so wait for that one
 *   reopen    it wasn't recorded, or it is from an older deployment: use the row again
 */
export function planRequest(
  existing: {
    status: string | null
    contractAddress: string | null
    requestedAt: Date | null
    createdAt: Date
  } | null,
  contractAddress: string,
  now: number,
): 'create' | 'too-soon' | 'join' | 'reopen' {
  if (!existing) return 'create'
  if (now - (existing.requestedAt ?? existing.createdAt).getTime() < REPEAT_GUARD_MS) return 'too-soon'
  return existing.status === 'WAITING' && existing.contractAddress === contractAddress ? 'join' : 'reopen'
}

// ---------------------------------------------------------------------------
// Daily limits
// ---------------------------------------------------------------------------

/** Records we send in any 24 hours: in total, for one campaign, for one wallet. */
export type SendLimits = { total: number; campaign: number; wallet: number }

/** The limits from the environment. An unset or unreadable value means the default; 0 sends nothing. */
export function sendLimitsFromEnv(env: Record<string, string | undefined>): SendLimits {
  const read = (name: string, fallback: number) => {
    const value = env[name]?.trim() ?? ''
    return /^\d+$/.test(value) ? Number(value) : fallback
  }
  return {
    total: read('SUBMITTER_DAILY_LIMIT', 1000),
    campaign: read('SUBMITTER_DAILY_LIMIT_PER_CAMPAIGN', 500),
    wallet: read('SUBMITTER_DAILY_LIMIT_PER_WALLET', 50),
  }
}

export type Usage = {
  total: number
  campaigns: Map<number, number>
  wallets: Map<string, number>
}

type Counted = { campaignId: number; participant: string }

const addUsage = (usage: Usage, { campaignId, participant }: Counted, count: number) => {
  usage.total += count
  usage.campaigns.set(campaignId, (usage.campaigns.get(campaignId) ?? 0) + count)
  usage.wallets.set(participant, (usage.wallets.get(participant) ?? 0) + count)
}

export function tallyUsage(rows: (Counted & { count: number })[]): Usage {
  const usage: Usage = { total: 0, campaigns: new Map(), wallets: new Map() }
  for (const row of rows) addUsage(usage, row, row.count)
  return usage
}

export type LimitReason = 'limit-total' | 'limit-campaign' | 'limit-wallet'

/** The limit that stops one more record for this campaign and wallet, or null. */
export function limitReached(usage: Usage, limits: SendLimits, record: Counted): LimitReason | null {
  if (usage.total >= limits.total) return 'limit-total'
  if ((usage.campaigns.get(record.campaignId) ?? 0) >= limits.campaign) return 'limit-campaign'
  if ((usage.wallets.get(record.participant) ?? 0) >= limits.wallet) return 'limit-wallet'
  return null
}

// ---------------------------------------------------------------------------
// One transaction
// ---------------------------------------------------------------------------

/**
 * The records for the next transaction, from the waiting ones (oldest first). A transaction
 * carries one campaign, so the oldest record that is within the limits decides which.
 */
export function chooseBatch<T extends Counted>(
  waiting: T[],
  sent: Usage,
  limits: SendLimits,
  max: number,
): { batch: T[]; overLimit: { record: T; reason: LimitReason }[] } {
  const usage: Usage = { total: sent.total, campaigns: new Map(sent.campaigns), wallets: new Map(sent.wallets) }
  const batch: T[] = []
  const overLimit: { record: T; reason: LimitReason }[] = []
  for (const record of waiting) {
    const reason = limitReached(usage, limits, record)
    if (reason) {
      overLimit.push({ record, reason })
    } else if (batch.length < max && (batch.length === 0 || record.campaignId === batch[0].campaignId)) {
      batch.push(record)
      addUsage(usage, record, 1)
    }
  }
  return { batch, overLimit }
}

/** The contract refuses signatures from our key altogether: a setup problem, not the record's. */
const SIGNER_ERRORS = new Set([
  'Web3Campaigns__InvalidSigner',
  'ECDSAInvalidSignature',
  'ECDSAInvalidSignatureLength',
  'ECDSAInvalidSignatureS',
])

/**
 * Why the contract wouldn't take a call, read from its error:
 *   refused  it won't take this record (`reason` is the error's name)
 *   paused, signer  it won't take any record right now
 *   unknown  it didn't say
 */
export type SendFailure = { kind: 'refused'; reason: string } | { kind: 'paused' | 'signer' | 'unknown' }

export function readSendFailure(error: unknown): SendFailure {
  const name = contractErrorName(error)
  if (!name) return { kind: 'unknown' }
  if (name === 'EnforcedPause') return { kind: 'paused' }
  if (SIGNER_ERRORS.has(name)) return { kind: 'signer' }
  return { kind: 'refused', reason: name }
}

/**
 * The longest run from the front of `items` that passes together, when each passes alone (a
 * campaign with fewer places left than people, a wallet that can pay for some of them).
 */
export async function longestPassing<T>(items: T[], passes: (part: T[]) => Promise<boolean>): Promise<T[]> {
  let good = 1
  let bad = items.length + 1
  while (bad - good > 1) {
    const middle = Math.floor((good + bad) / 2)
    if (await passes(items.slice(0, middle))) good = middle
    else bad = middle
  }
  return items.slice(0, good)
}

// ---------------------------------------------------------------------------
// What the participant is told when a task isn't recorded yet (self-reported ones aren't checked,
// so the words don't say they were)
// ---------------------------------------------------------------------------

/** We can't pay for it, so the participant may choose to. */
const PARTICIPANT_CAN_SEND: Record<string, string> = {
  'no-funds':
    'DappDrop pays to record tasks, but its wallet is out of funds right now. You can record this one from your own wallet and pay the network fee, or check again later.',
  'limit-total':
    'DappDrop pays to record tasks, and today’s limit is reached. You can record this one from your own wallet and pay the network fee, or check again tomorrow.',
  'limit-campaign':
    'DappDrop pays to record tasks, and today’s limit for this campaign is reached. You can record this one from your own wallet and pay the network fee, or check again tomorrow.',
  'limit-wallet':
    'DappDrop pays to record tasks, and today’s limit for your wallet is reached. You can record this one from your own wallet and pay the network fee, or check again tomorrow.',
}

/** The contract wouldn't take it from anyone's wallet right now. */
const NOBODY_CAN_SEND: Record<string, string> = {
  paused:
    'Your task is saved, but DappDrop is paused for maintenance, so it can’t be recorded yet. Check again later. It’s free.',
  signer: 'DappDrop can’t record this task right now. Check again later. It’s free.',
}

export const participantCanSend = (reason: string | null | undefined): boolean =>
  !!reason && reason in PARTICIPANT_CAN_SEND

/** One plain line for a record that isn't on-chain: why, and what to do next. */
export function notRecordedMessage(reason: string | null | undefined): string {
  return (
    PARTICIPANT_CAN_SEND[reason ?? ''] ??
    NOBODY_CAN_SEND[reason ?? ''] ??
    'This task is still being recorded. Check again in a minute. It’s free.'
  )
}
