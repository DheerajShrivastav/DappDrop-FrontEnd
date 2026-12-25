import 'server-only'

import { ethers } from 'ethers'
import type { Prisma } from '@prisma/client'
import config from '@/app/config'
import { enqueue, findRecord, handOver, waitForRecord, type Attestation } from './attestation-queue'
import { campaignNotRunningReason, participantCanSend, planRequest } from './attestation-rules'
import { contractErrorMessage, contractErrorName } from './contract-errors'
import { OnChainTaskType } from './task-types'
import { getEntrypointContract } from './web3-service'

/**
 * EIP-712 attestation signer service (PRD BR-V*). The single, server-only place that holds
 * the SIGNER_ROLE key and produces `TaskAttestation` signatures consumed by
 * `verifyTaskCompletionWithSignature`. Verifier routes call `attestTaskCompletion` on a PASS
 * outcome; they NEVER touch the key themselves.
 *
 * Trust posture (this is the highest-trust code in the app):
 * - Key access is a SINGLE chokepoint (`loadSigningWallet`). Swapping the env private key
 *   for a KMS signing call is a change to that one function, not a rewrite (Decision 1).
 * - The key, the raw signature bytes, and the message digest are NEVER logged or persisted.
 *   The audit log (AttestationRecord) stores who/what/when/evidence + signer ADDRESS only.
 * - Tasks are recorded by us, in batches (attestation-queue.ts). The signature is returned to
 *   the caller only when we can't pay for the transaction (no funds, daily limit), so the
 *   participant can record the task from their own wallet instead (BR-V3).
 * - HOLD tasks (ONCHAIN_HOLD_ERC20/721) are rejected fast: the contract would revert
 *   TaskNotVerifiableByHost, but we never let that call reach the chain.
 *
 * FLAG (submitter/signer conflation): with only SIGNER_PRIVATE_KEY set, the same key both
 * signs and submits. A real deployment MUST set a separate SUBMITTER_PRIVATE_KEY so a
 * compromised submitter (hot, funded, exposed) cannot also forge attestations. See the
 * key-load functions.
 */

// ---------------------------------------------------------------------------
// EIP-712 domain + type (must match docs/TASK_VERIFICATION.md exactly)
// ---------------------------------------------------------------------------

const ATTESTATION_TYPES: Record<string, ethers.TypedDataField[]> = {
  TaskAttestation: [
    { name: 'campaignId', type: 'uint256' },
    { name: 'participant', type: 'address' },
    { name: 'taskIndex', type: 'uint256' },
    { name: 'completed', type: 'bool' },
    { name: 'version', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
}

// The canonical typehash string, for cross-checking against the on-chain
// TASK_ATTESTATION_TYPEHASH() in the test script.
export const ATTESTATION_TYPEHASH_STRING =
  'TaskAttestation(uint256 campaignId,address participant,uint256 taskIndex,bool completed,uint256 version,uint256 deadline)'

const DEADLINE_SECONDS = 60 * 60 // <= 1h shelf life for a stolen attestation (BR-V2)
const RPC_TIMEOUT_MS = 6_000 // so one slow answer can't use up a request's time
const DEFAULT_WAIT_MS = 30_000 // for callers that don't say how long they can wait

export function attestationDomain(): ethers.TypedDataDomain {
  return {
    name: 'Web3Campaigns',
    version: '1',
    chainId: config.chainId,
    verifyingContract: config.addresses.entrypoint,
  }
}

// ---------------------------------------------------------------------------
// Errors — routes map these to HTTP statuses
// ---------------------------------------------------------------------------

export class SignerNotConfiguredError extends Error {
  constructor() {
    super('Attestation signing is not configured (SIGNER_PRIVATE_KEY unset)')
    this.name = 'SignerNotConfiguredError'
  }
}
export class SignerRejectedError extends Error {
  constructor(msg: string) {
    super(msg)
    this.name = 'SignerRejectedError'
  }
}
export class SignerRateLimitedError extends Error {
  constructor() {
    super('You just checked this task. Wait a few seconds, then try again.')
    this.name = 'SignerRateLimitedError'
  }
}
export class SignerConcurrentRequestError extends Error {
  constructor() {
    super('This task changed while it was being recorded. Check it again.')
    this.name = 'SignerConcurrentRequestError'
  }
}

// ---------------------------------------------------------------------------
// Key access — the ONLY place key material is read. Swap to KMS here (Decision 1).
// ---------------------------------------------------------------------------

/** The SIGNER_ROLE signing wallet (no provider — signing is offline). */
function loadSigningWallet(): ethers.Wallet {
  const pk = process.env.SIGNER_PRIVATE_KEY
  if (!pk) throw new SignerNotConfiguredError()
  return new ethers.Wallet(pk)
  // KMS swap point: return a Wallet-compatible signer backed by a KMS signing API here,
  // keeping the rest of this module unchanged.
}

/**
 * The submitter wallet (funded, sends the tx). Falls back to the signing key when
 * SUBMITTER_PRIVATE_KEY is unset — that conflation is acceptable ONLY on this throwaway test
 * deployment (see the module FLAG above).
 */
function loadSubmitterWallet(provider: ethers.Provider): ethers.Wallet {
  const pk = process.env.SUBMITTER_PRIVATE_KEY || process.env.SIGNER_PRIVATE_KEY
  if (!pk) throw new SignerNotConfiguredError()
  return new ethers.Wallet(pk, provider)
}

let provider: ethers.JsonRpcProvider | undefined

function chainProvider(): ethers.JsonRpcProvider {
  if (!provider) {
    const request = new ethers.FetchRequest(config.rpcUrl)
    request.timeout = RPC_TIMEOUT_MS
    const network = ethers.Network.from(config.chainId)
    // Small batches: a full transaction's worth of reads in one request is more than some nodes take.
    provider = new ethers.JsonRpcProvider(request, network, { staticNetwork: network, batchMaxCount: 20 })
  }
  return provider
}

/** The signer's public address (safe to expose/log — it is NOT the key). */
export function signerAddress(): string {
  return loadSigningWallet().address
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export type AttestationEvidence = Record<string, unknown>

export type AttestationResult = {
  attested: true
  campaignId: number
  taskIndex: number
  participant: string
  completed: boolean
  version: number
  /** Recorded on-chain, by us or already. */
  submitted: boolean
  txHash?: string
  /** Stored, and still waiting to be recorded. Calling again picks it up where it is. */
  pending?: boolean
  /** Why it isn't recorded, when there is a reason (attestation-queue.ts). */
  reason?: string
  /** Set only when the participant has to send it themselves; never logged or persisted. */
  signature?: string
  deadline?: number // unix seconds; goes with `signature`
}

/**
 * Verify-passed → recorded on-chain. A task the chain already has as done is answered as
 * recorded, with nothing signed or sent. Otherwise the campaign must be running; then the
 * request joins the sending queue and waits, until `until` at the latest, for a transaction we
 * pay for. A request that was accepted in time is still sent after the campaign's end.
 *
 * @throws SignerRejectedError when it can't be recorded (hold tasks, campaign not running,
 *         refused by the contract), SignerRateLimitedError, SignerConcurrentRequestError,
 *         SignerNotConfiguredError
 */
export async function attestTaskCompletion(params: {
  campaignId: number
  participant: string
  taskIndex: number
  completed?: boolean
  evidence: AttestationEvidence
  /** When to stop waiting, epoch ms. */
  until?: number
}): Promise<AttestationResult> {
  const { campaignId, taskIndex, completed = true } = params
  const until = params.until ?? Date.now() + DEFAULT_WAIT_MS

  // Validate + checksum the participant address up front.
  let participant: string
  try {
    participant = ethers.getAddress(params.participant)
  } catch {
    throw new SignerRejectedError('Invalid participant address')
  }

  const entrypoint = getEntrypointContract(chainProvider())

  // 1. Read the campaign and this wallet's state from the chain (never from the caller), before
  //    anything is signed or paid for.
  let campaign: {
    status: bigint
    startTime: bigint
    endTime: bigint
    tasks: { taskType: bigint }[]
  }
  let alreadyRecorded: boolean
  let currentVersion: bigint
  try {
    ;[campaign, alreadyRecorded, currentVersion] = await Promise.all([
      entrypoint.getCampaign(campaignId),
      entrypoint.hasCompletedTask(campaignId, participant, taskIndex),
      entrypoint.getTaskAttestationVersion(campaignId, participant, taskIndex),
    ])
  } catch (e) {
    if (contractErrorName(e)) throw new SignerRejectedError(contractErrorMessage(e))
    throw e
  }
  const task = campaign.tasks[taskIndex]
  if (!task) throw new SignerRejectedError('This task doesn’t exist in this campaign.')

  // HOLD tasks: the contract self-verifies these via completeTask and rejects the signature
  // path (TaskNotVerifiableByHost).
  const onChainType = Number(task.taskType)
  if (
    onChainType === OnChainTaskType.ONCHAIN_HOLD_ERC20 ||
    onChainType === OnChainTaskType.ONCHAIN_HOLD_ERC721
  ) {
    throw new SignerRejectedError(
      'Hold tasks are self-verified via completeTask and cannot be attested by the signer',
    )
  }

  // 2. Target the current on-chain version + 1 (the replay/update guard, BR-V2).
  const request = { campaignId, taskIndex, participant, completed, version: Number(currentVersion) + 1 }
  if (alreadyRecorded === completed) {
    return { attested: true, ...request, version: Number(currentVersion), submitted: true }
  }

  // 3. Store it, or pick up the record that is already there for this task and wallet.
  const wallet = loadSigningWallet()
  const existing = await findRecord(request)
  const plan = planRequest(existing, config.addresses.entrypoint.toLowerCase(), Date.now())
  if (plan === 'too-soon') throw new SignerRateLimitedError()
  if (plan !== 'join') {
    const notRunning = campaignNotRunningReason(
      {
        status: Number(campaign.status),
        startTime: Number(campaign.startTime),
        endTime: Number(campaign.endTime),
      },
      Math.floor(Date.now() / 1000),
    )
    if (notRunning) throw new SignerRejectedError(notRunning)
  }
  const id = await enqueue(plan, existing, {
    ...request,
    evidence: params.evidence as Prisma.InputJsonObject,
    signerAddress: wallet.address,
  })

  // 4. Wait for it, sending the queue's next batch when nobody else is.
  const queueSigner = {
    provider: chainProvider(),
    submitter: loadSubmitterWallet(chainProvider()),
    signerAddress: wallet.address,
    sign: (attestation: Attestation) => signAttestation(wallet, attestation),
    deadline: freshDeadline,
  }
  for (;;) {
    const record = await waitForRecord(id, until, queueSigner)
    const result = {
      attested: true as const,
      ...request,
      completed: record.completed,
      reason: record.reason ?? undefined,
    }
    switch (record.status) {
      case 'RECORDED':
        return { ...result, submitted: true, txHash: record.txHash ?? undefined }
      case 'REFUSED':
        if (record.reason === 'superseded') throw new SignerConcurrentRequestError()
        throw new SignerRejectedError(contractErrorMessage({ revert: { name: record.reason } }))
      case 'HANDED_OVER': {
        const deadline = record.deadline.getTime() / 1000
        const signature = await signAttestation(wallet, { ...result, deadline })
        return { ...result, submitted: false, signature, deadline }
      }
      default:
        if (!participantCanSend(record.reason)) return { ...result, submitted: false, pending: true }
        // We can't pay for it, so it is theirs to send, unless it was sent after all.
        await handOver(id, freshDeadline())
    }
  }
}

const freshDeadline = () => Math.floor(Date.now() / 1000) + DEADLINE_SECONDS

/** Signs offline. The digest and the signature are never logged. */
function signAttestation(wallet: ethers.Wallet, a: Attestation): Promise<string> {
  return wallet.signTypedData(attestationDomain(), ATTESTATION_TYPES, {
    campaignId: a.campaignId,
    participant: a.participant,
    taskIndex: a.taskIndex,
    completed: a.completed,
    version: a.version,
    deadline: a.deadline,
  })
}
