import 'server-only'

import { randomUUID } from 'crypto'
import { ethers } from 'ethers'
import { Prisma, type AttestationRecord } from '@prisma/client'
import config from '@/app/config'
import { prisma } from './prisma'
import { getEntrypointContract } from './web3-service'
import {
  chooseBatch,
  limitReached,
  longestPassing,
  readSendFailure,
  sendLimitsFromEnv,
  tallyUsage,
  type SendFailure,
  type Usage,
} from './attestation-rules'

/**
 * The queue that records checked tasks on-chain, paid for by the platform's submitting wallet.
 *
 * A request stores its record (enqueue) and waits for it (waitForRecord). Whichever waiting
 * request holds the lease sends for everybody: one transaction at a time, carrying up to
 * MAX_BATCH records of one campaign. The others watch their own record and take the lease when
 * it is free, so there is no worker to run and nothing is kept in memory between servers.
 *
 *  - The lease is a row, taken, renewed and freed by single statements on the database's clock.
 *    There are no session locks, and no database transaction is open while we wait for the chain,
 *    so this works through a transaction-mode pooler. A holder that stops renewing loses it.
 *  - A transaction's hash is stored before it is sent. If its sender stops halfway, the next
 *    holder finds it on-chain, or sends the records again once it is clear it never got there.
 *  - A record isn't paid for twice, even if two holders overlap: the wallet's nonce is read at
 *    the same block as the tasks' state, so once another transaction of ours lands after that
 *    block, the chain drops the one carrying the older nonce.
 */

/** Web3Campaigns MAX_BATCH_SIZE. */
const MAX_BATCH = 50
/** EIP-7825: no transaction may use more gas than this. */
const MAX_TX_GAS = BigInt(2 ** 24)
/** Between looks at the chain or at our own record. */
const POLL_MS = 1_500
/** Before choosing a batch, so people who finish at the same moment share a transaction. */
const GATHER_MS = 1_500
/** A sent transaction the node still doesn't know after this long never arrived. */
const LOST_AFTER_MS = 15_000
/** With less time than this left, a request only watches its record. */
const MIN_ROUND_MS = 8_000
const DAY_MS = 24 * 60 * 60 * 1000

/** What one attestation says; the version is the on-chain one + 1. */
export type Attestation = {
  campaignId: number
  participant: string
  taskIndex: number
  completed: boolean
  version: number
  deadline: number // unix seconds
}

/** What the signer service lends the queue. The signing key itself stays in signer.ts. */
export type QueueSigner = {
  provider: ethers.JsonRpcProvider
  submitter: ethers.Wallet
  signerAddress: string
  sign: (attestation: Attestation) => Promise<string>
  /** A fresh signing deadline, unix seconds. */
  deadline: () => number
}

const contractAddress = config.addresses.entrypoint.toLowerCase()

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

export type RecordRequest = Omit<Attestation, 'deadline'> & {
  evidence: Prisma.InputJsonValue
  signerAddress: string
}

const recordKey = ({ campaignId, taskIndex, participant, version }: Omit<Attestation, 'deadline' | 'completed'>) => ({
  campaignId_taskIndex_participant_version: {
    campaignId,
    taskIndex,
    participant: participant.toLowerCase(),
    version,
  },
})

export function findRecord(key: Omit<Attestation, 'deadline' | 'completed'>): Promise<AttestationRecord | null> {
  return prisma.attestationRecord.findUnique({ where: recordKey(key) })
}

/** Stores a request, or picks up the record `planRequest` said to use. Returns the record's id. */
export async function enqueue(
  plan: 'create' | 'join' | 'reopen',
  existing: AttestationRecord | null,
  request: RecordRequest,
): Promise<string> {
  if (plan === 'join' && existing) {
    // Whatever held it back may be over by now.
    await prisma.attestationRecord.updateMany({
      where: { id: existing.id, status: 'WAITING', txHash: null },
      data: { reason: null },
    })
    return existing.id
  }

  const participant = request.participant.toLowerCase()
  const usage = await countUsage({ withWaiting: true })
  const data = {
    ...request,
    participant,
    contractAddress,
    status: 'WAITING',
    reason: limitReached(usage, sendLimitsFromEnv(process.env), { campaignId: request.campaignId, participant }),
    requestedAt: new Date(),
    submitted: false,
    txHash: null,
    deadline: new Date(), // set for real when it is signed
  }

  if (existing) {
    // The count of what we sent carries over, unless the row belonged to an older deployment.
    const sameContract = existing.contractAddress === contractAddress
    await prisma.attestationRecord.updateMany({
      where: { id: existing.id, requestedAt: existing.requestedAt }, // someone else may have just reopened it
      data: sameContract ? data : { ...data, sends: 0, sentAt: null },
    })
    return existing.id
  }

  try {
    return (await prisma.attestationRecord.create({ data, select: { id: true } })).id
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e
    // The same request arrived twice at once: wait for the one that was stored.
    const twin = await prisma.attestationRecord.findUniqueOrThrow({
      where: recordKey(request),
      select: { id: true },
    })
    return twin.id
  }
}

/** Leaves a record to its participant, who gets the signature, unless it was sent in the meantime. */
export async function handOver(id: string, deadline: number): Promise<void> {
  await settle([{ id }], { status: 'HANDED_OVER', deadline: new Date(deadline * 1000) })
}

/** Records sent in the last 24 hours, optionally with the ones waiting to be sent. */
async function countUsage({ withWaiting }: { withWaiting: boolean }): Promise<Usage> {
  const by: ('campaignId' | 'participant')[] = ['campaignId', 'participant']
  const [sent, waiting] = await Promise.all([
    prisma.attestationRecord.groupBy({
      by,
      where: { contractAddress, sentAt: { gte: new Date(Date.now() - DAY_MS) } },
      _sum: { sends: true },
    }),
    withWaiting
      ? prisma.attestationRecord.groupBy({
          by,
          where: { contractAddress, status: 'WAITING', txHash: null },
          _count: { _all: true },
        })
      : [],
  ])
  return tallyUsage([
    ...sent.map((row) => ({ ...row, count: row._sum.sends ?? 0 })),
    ...waiting.map((row) => ({ ...row, count: row._count._all })),
  ])
}

/** Tells waiting requests why their records can't be sent for now (all of them, or just `ids`). */
async function holdBack(reason: string, ids?: string[]): Promise<void> {
  await prisma.attestationRecord.updateMany({
    where: { contractAddress, status: 'WAITING', txHash: null, ...(ids && { id: { in: ids } }) },
    data: { reason },
  })
}

// ---------------------------------------------------------------------------
// The lease
// ---------------------------------------------------------------------------

type Lease = { id: string; holder: string }

/** Takes the lease if nobody has it or its holder went quiet. One statement, so one winner. */
async function takeLease({ id, holder }: Lease): Promise<boolean> {
  const taken = await prisma.$executeRaw`
    INSERT INTO "SubmitterLease" ("id", "holder", "expiresAt")
    VALUES (${id}, ${holder}, now() + interval '15 seconds')
    ON CONFLICT ("id") DO UPDATE
      SET "holder" = EXCLUDED."holder", "expiresAt" = EXCLUDED."expiresAt"
      WHERE "SubmitterLease"."expiresAt" < now()`
  return taken === 1
}

/** Keeps the lease for another 15 seconds. Throws if another request has taken it over. */
async function renewLease({ id, holder }: Lease): Promise<void> {
  const kept = await prisma.$executeRaw`
    UPDATE "SubmitterLease" SET "expiresAt" = now() + interval '15 seconds'
    WHERE "id" = ${id} AND "holder" = ${holder}`
  if (kept !== 1) throw new Error('another request took over the lease')
}

async function freeLease({ id, holder }: Lease): Promise<void> {
  await prisma.$executeRaw`DELETE FROM "SubmitterLease" WHERE "id" = ${id} AND "holder" = ${holder}`
}

// ---------------------------------------------------------------------------
// Waiting and sending
// ---------------------------------------------------------------------------

/**
 * Waits until a record is settled, or `until` (epoch ms) has passed, and returns it. Meanwhile
 * this request sends the next batch whenever no other request is doing it. A record returned
 * still WAITING is either held back (it has a `reason`) or simply not done yet; it stays queued
 * and the next request to come along sends it.
 */
export async function waitForRecord(id: string, until: number, signer: QueueSigner): Promise<AttestationRecord> {
  const lease: Lease = {
    id: `${config.chainId}:${signer.submitter.address.toLowerCase()}`,
    holder: randomUUID(),
  }
  for (;;) {
    const record = await prisma.attestationRecord.findUniqueOrThrow({ where: { id } })
    const left = until - Date.now()
    if (record.status !== 'WAITING' || record.reason || left <= 0) return record

    if (left >= MIN_ROUND_MS && (await takeLease(lease))) {
      try {
        await sendNextBatch({ ...signer, lease, until })
        continue
      } catch (e) {
        // Short reason only; never the signatures or the raw transaction.
        console.error('[attestation-queue]', (e as { shortMessage?: string }).shortMessage ?? (e as Error).message)
      } finally {
        await freeLease(lease).catch(() => {}) // it runs out by itself
      }
    }
    await sleep(Math.min(POLL_MS, left))
  }
}

type Round = QueueSigner & { lease: Lease; until: number }

/** Called before each step of a round: stops when time is up, and keeps the lease meanwhile. */
async function keepGoing({ lease, until }: Round): Promise<void> {
  if (Date.now() >= until) throw new Error('out of time')
  await renewLease(lease)
}

/** One turn as the holder: finish what was sent before, then send one campaign's waiting records. */
async function sendNextBatch(round: Round): Promise<void> {
  if (!(await settleSent(round))) return
  await sleep(GATHER_MS)

  const waiting = await prisma.attestationRecord.findMany({
    where: { contractAddress, status: 'WAITING', txHash: null },
    orderBy: { requestedAt: 'asc' },
    select: { id: true, campaignId: true, participant: true, taskIndex: true, completed: true, version: true },
  })
  const { batch, overLimit } = chooseBatch(
    waiting,
    await countUsage({ withWaiting: false }),
    sendLimitsFromEnv(process.env),
    MAX_BATCH,
  )
  for (const reason of new Set(overLimit.map((o) => o.reason))) {
    await holdBack(reason, overLimit.filter((o) => o.reason === reason).map((o) => o.record.id))
  }
  if (batch.length === 0) return

  const { provider, submitter } = round
  const contract = getEntrypointContract(provider)
  const { campaignId } = batch[0]

  // Everything about these tasks, and the nonce that goes with it, as of one block (see the top).
  await keepGoing(round)
  const blockTag = await provider.getBlockNumber()
  const [nonce, onChain] = await Promise.all([
    provider.getTransactionCount(submitter.address, blockTag),
    Promise.all(
      batch.map(async (r) => {
        const [done, version] = await Promise.all([
          contract.hasCompletedTask(campaignId, r.participant, r.taskIndex, { blockTag }),
          contract.getTaskAttestationVersion(campaignId, r.participant, r.taskIndex, { blockTag }),
        ])
        return { done: done as boolean, version: Number(version) }
      }),
    ),
  ])
  await settle(batch.filter((r, i) => onChain[i].done === r.completed), { status: 'RECORDED' })
  await settle(
    batch.filter((r, i) => onChain[i].done !== r.completed && onChain[i].version >= r.version),
    { status: 'REFUSED', reason: 'superseded' },
  )
  const due = batch.filter((r, i) => onChain[i].done !== r.completed && onChain[i].version + 1 === r.version)
  if (due.length === 0) return

  const deadline = round.deadline()
  let entries = await Promise.all(due.map(async (r) => ({ ...r, signature: await round.sign({ ...r, deadline }) })))
  type Entry = (typeof entries)[number]

  const args = (part: Entry[]) => [
    campaignId,
    part.map((e) => e.participant),
    part.map((e) => e.taskIndex),
    part.map((e) => e.completed),
    part.map(() => deadline),
    part.map((e) => e.signature),
  ]
  const batchCall = contract.batchVerifyTaskCompletionWithSignatures
  const [fees, balance] = await Promise.all([provider.getFeeData(), provider.getBalance(submitter.address)])
  const maxFeePerGas = fees.maxFeePerGas ?? fees.gasPrice ?? BigInt(0)

  /** Tries the call without sending it: the gas it needs, or why it can't go. */
  const simulate = async (
    part: Entry[],
  ): Promise<{ kind: 'ok'; gasLimit: bigint } | { kind: 'no-funds' } | SendFailure> => {
    let gas: bigint
    try {
      gas = await batchCall.estimateGas(...args(part), { from: submitter.address })
    } catch (e) {
      if (!ethers.isError(e, 'CALL_EXCEPTION')) throw e // no answer from the node
      return readSendFailure(e)
    }
    const roomy = (gas * BigInt(12)) / BigInt(10)
    const gasLimit = roomy < MAX_TX_GAS ? roomy : MAX_TX_GAS
    return gasLimit * maxFeePerGas > balance ? { kind: 'no-funds' } : { kind: 'ok', gasLimit }
  }

  await keepGoing(round)
  let result = await simulate(entries)
  if (result.kind !== 'ok') {
    // One bad record fails the whole call: try each alone, and go on with the good ones.
    await keepGoing(round)
    const alone = entries.length === 1 ? [result] : await Promise.all(entries.map((e) => simulate([e])))
    const everyone = alone.find((r) => r.kind === 'paused' || r.kind === 'signer' || r.kind === 'no-funds')
    if (everyone) {
      console.error(`[attestation-queue] nothing can be sent: ${everyone.kind}`)
      return holdBack(everyone.kind)
    }
    for (const [i, r] of alone.entries()) {
      if (r.kind === 'refused') await settle([entries[i]], { status: 'REFUSED', reason: r.reason })
      // No reason given: to the back of the queue, so it doesn't hold up the others.
      if (r.kind === 'unknown') await settle([entries[i]], { requestedAt: new Date() })
    }
    entries = entries.filter((_, i) => alone[i].kind === 'ok')
    if (entries.length === 0) return
    entries = await longestPassing(entries, async (part) => {
      await keepGoing(round)
      return (await simulate(part)).kind === 'ok'
    })
    result = await simulate(entries)
    if (result.kind !== 'ok') return
  }

  const raw = await submitter.signTransaction({
    ...(await batchCall.populateTransaction(...args(entries))),
    type: 2,
    chainId: config.chainId,
    nonce,
    gasLimit: result.gasLimit,
    maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas ?? BigInt(0),
  })
  const txHash = ethers.keccak256(raw)

  await keepGoing(round)
  const stored = await settle(entries, {
    txHash,
    reason: null,
    sentAt: new Date(),
    sends: { increment: 1 },
    deadline: new Date(deadline * 1000),
    signerAddress: round.signerAddress,
  })
  if (stored !== entries.length) {
    // One of them was handed over or settled a moment ago. Start again without it.
    await unsend(txHash)
    return
  }
  try {
    await provider.broadcastTransaction(raw)
  } catch (e) {
    // A clear no puts them back in the queue. Without an answer it may have arrived all the same,
    // and settleSent finds out.
    const noAnswer = (['TIMEOUT', 'SERVER_ERROR', 'NETWORK_ERROR'] as const).some((code) => ethers.isError(e, code))
    if (!noAnswer && !(await provider.getTransaction(txHash))) {
      await unsend(txHash)
      throw e
    }
  }
  await settleSent(round)
}

/** Updates records that are still waiting and not in a transaction. Returns how many were. */
async function settle(
  records: { id: string }[],
  data: Prisma.AttestationRecordUpdateManyMutationInput,
): Promise<number> {
  if (records.length === 0) return 0
  const { count } = await prisma.attestationRecord.updateMany({
    where: { id: { in: records.map((r) => r.id) }, status: 'WAITING', txHash: null },
    data,
  })
  return count
}

/** Puts records back in the queue whose transaction was never sent. */
async function unsend(txHash: string): Promise<void> {
  await prisma.attestationRecord.updateMany({
    where: { txHash, status: 'WAITING' },
    data: { txHash: null, sends: { decrement: 1 } },
  })
}

/**
 * Waits for the wallet's transactions that are on their way and marks their records: recorded,
 * or waiting again if a transaction failed or never arrived. False if time runs out first.
 */
async function settleSent({ provider, submitter, lease, until }: Round): Promise<boolean> {
  for (;;) {
    await renewLease(lease)
    const sent = await prisma.attestationRecord.groupBy({
      by: ['txHash'],
      where: { contractAddress, status: 'WAITING', txHash: { not: null } },
      _max: { sentAt: true },
    })
    let onItsWay = false
    for (const { txHash, _max } of sent) {
      if (!txHash) continue
      const receipt = await provider.getTransactionReceipt(txHash)
      if (receipt) {
        await prisma.attestationRecord.updateMany({
          where: { txHash, status: 'WAITING' },
          data: receipt.status === 1 ? { status: 'RECORDED', submitted: true } : { txHash: null },
        })
      } else if (
        Date.now() - (_max.sentAt?.getTime() ?? 0) < LOST_AFTER_MS ||
        (await provider.getTransaction(txHash))
      ) {
        onItsWay = true
      } else {
        await unsend(txHash)
      }
    }
    if (!onItsWay) {
      // Nothing of ours; but another service may be sending from the same wallet.
      const [mined, pending] = await Promise.all([
        provider.getTransactionCount(submitter.address, 'latest'),
        provider.getTransactionCount(submitter.address, 'pending'),
      ])
      if (pending <= mined) return true
    }
    if (Date.now() >= until) return false
    await sleep(POLL_MS)
  }
}
