// src/lib/humanity-service.ts
// Server-side Humanity Protocol verification service (v2 - OAuth SDK based)
import { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import {
  countsAsHuman,
  hashHumanityId,
  humanityFailure,
  presetDenied,
  presetPassed,
  readHumanityId,
  type HumanityFailure,
} from './humanity-person'
import { DEFAULT_PRESET } from './humanity-presets'
import { isValidEthereumAddress } from './validation-utils'
import { HumanitySDK } from '@humanity-org/connect-sdk'

// Cache TTL: 24 hours in milliseconds
const CACHE_TTL_MS = 24 * 60 * 60 * 1000

// Rate limiting: Track verification attempts
const verificationAttempts = new Map<
  string,
  { count: number; resetAt: number }
>()
const MAX_ATTEMPTS_PER_HOUR = 10
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000

/**
 * Check rate limiting for a wallet address
 */
function checkRateLimit(walletAddress: string): boolean {
  const now = Date.now()
  const attempt = verificationAttempts.get(walletAddress)

  if (!attempt || now > attempt.resetAt) {
    verificationAttempts.set(walletAddress, {
      count: 1,
      resetAt: now + RATE_LIMIT_WINDOW_MS,
    })
    return true
  }

  if (attempt.count >= MAX_ATTEMPTS_PER_HOUR) {
    return false
  }

  attempt.count++
  return true
}

// Lazy-initialized singleton HumanitySDK instance for server-side verification
let _humanitySdk: HumanitySDK | null = null

function getHumanitySDK(): HumanitySDK {
  if (!_humanitySdk) {
    const clientId = process.env.NEXT_PUBLIC_HUMANITY_CLIENT_ID
    if (!clientId) {
      throw new Error('NEXT_PUBLIC_HUMANITY_CLIENT_ID is not configured')
    }
    _humanitySdk = new HumanitySDK({
      clientId,
      clientSecret: process.env.HUMANITY_CLIENT_SECRET,
      environment:
        (process.env.NEXT_PUBLIC_HUMANITY_ENVIRONMENT as 'sandbox' | 'production') ?? 'sandbox',
    })
  }
  return _humanitySdk
}

/** Humanity's own id for the person, readable with the same scope as the human check. */
const PERSON_ID_PRESET = 'humanity_uuid'

export type HumanityRefusal =
  /** Too many checks from this wallet in the last hour. */
  | 'rate_limited'
  /** Humanity didn't accept the access token. */
  | 'sign_in'
  /** Humanity didn't confirm the person as human. */
  | 'not_human'
  /** Humanity confirmed a human but didn't give a usable id, so we can't tell which person it is. */
  | 'no_person_id'
  /** This person already verified another wallet. */
  | 'other_wallet'
  /** This wallet is already tied to another person. */
  | 'other_person'
  /** Humanity couldn't be reached or failed. */
  | 'unavailable'

export type HumanityCheck =
  | { ok: false; reason: HumanityRefusal }
  /** The wallet is verified. `extra` is the first extra preset Humanity didn't confirm, if any. */
  | { ok: true; verifiedAt: string; extra: { preset: string; reason: HumanityFailure } | null }

/**
 * Check the person behind an access token with Humanity, and tie them to `walletAddress`.
 *
 * The caller must pass the SESSION wallet and take `extras` from the task's stored settings. Only
 * the human check decides the wallet's status; extras are reported back and never change it.
 * Throws when the database fails, so a check that wasn't stored is never reported as done.
 */
export async function checkHumanity(params: {
  walletAddress: string
  accessToken: string
  extras: string[]
}): Promise<HumanityCheck> {
  const wallet = params.walletAddress.toLowerCase()
  if (!checkRateLimit(wallet)) return { ok: false, reason: 'rate_limited' }

  const sdk = getHumanitySDK()
  const ask = async (preset: string) => {
    try {
      return { answer: await sdk.verifyPreset({ accessToken: params.accessToken, preset }) }
    } catch (e) {
      const failure = humanityFailure(e)
      // Code and status only: the error's text can repeat what was sent, the token included.
      const { code, statusCode, name } = (e ?? {}) as { code?: string; statusCode?: number; name?: string }
      console.error('[humanity] check failed:', { wallet, preset, failure, code: code ?? name, status: statusCode })
      return { failure }
    }
  }
  const [human, person, ...extras] = await Promise.all([DEFAULT_PRESET, PERSON_ID_PRESET, ...params.extras].map(ask))

  if (!human.answer) return { ok: false, reason: human.failure === 'not_passed' ? 'not_human' : human.failure }

  const read = person.answer && readHumanityId(person.answer)
  const humanityIdHash = read && 'id' in read ? hashHumanityId(read.id) : null

  if (!presetPassed(human.answer)) {
    // A definite "no" about the person this wallet is tied to takes the status away again. About
    // anyone else it says nothing about this wallet, so nothing changes.
    if (presetDenied(human.answer) && humanityIdHash) {
      await prisma.user.updateMany({
        where: { walletAddress: wallet, humanityIdHash },
        data: { humanityVerified: false, lastHumanityCheck: new Date() },
      })
    }
    return { ok: false, reason: 'not_human' }
  }

  if (!humanityIdHash) {
    if (read && 'reason' in read) console.error('[humanity] no usable person id:', { wallet, reason: read.reason })
    const { failure } = person
    return { ok: false, reason: !failure || failure === 'not_passed' ? 'no_person_id' : failure }
  }

  const refused = await linkWalletToPerson(wallet, humanityIdHash)
  if (refused) return { ok: false, reason: refused }

  const verifiedAt = human.answer.verifiedAt ?? new Date().toISOString()
  for (const [i, { answer, failure }] of extras.entries()) {
    if (answer && presetPassed(answer)) continue
    return { ok: true, verifiedAt, extra: { preset: params.extras[i], reason: failure ?? 'not_passed' } }
  }
  return { ok: true, verifiedAt, extra: null }
}

/**
 * Store "this wallet belongs to this person, and they are human". One person, one wallet: the
 * update applies only while the wallet is free or already theirs, and the unique index on
 * humanityIdHash refuses a second wallet, so both rules hold for requests that arrive together.
 */
async function linkWalletToPerson(
  wallet: string,
  humanityIdHash: string,
): Promise<'other_wallet' | 'other_person' | null> {
  await prisma.user.createMany({ data: [{ walletAddress: wallet }], skipDuplicates: true })
  try {
    const { count } = await prisma.user.updateMany({
      where: { walletAddress: wallet, OR: [{ humanityIdHash: null }, { humanityIdHash }] },
      data: {
        humanityIdHash,
        humanityVerified: true,
        lastHumanityCheck: new Date(),
        // A fresh successful check un-revokes: the stale marker would misrepresent the wallet's
        // current state (verified but "revoked").
        humanityRevokedAt: null,
      },
    })
    return count === 0 ? 'other_person' : null
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return 'other_wallet'
    throw e
  }
}

/**
 * Get cached verification result from database
 */
async function getCachedVerification(
  walletAddress: string,
): Promise<{ isHuman: boolean; verifiedAt: Date } | null> {
  try {
    const user = await prisma.user.findUnique({
      where: { walletAddress: walletAddress.toLowerCase() },
      select: {
        humanityVerified: true,
        humanityIdHash: true,
        lastHumanityCheck: true,
      },
    })

    if (!user || !user.lastHumanityCheck) {
      return null
    }

    const cacheAge = Date.now() - user.lastHumanityCheck.getTime()
    if (cacheAge > CACHE_TTL_MS) {
      return null
    }

    return {
      isHuman: countsAsHuman(user),
      verifiedAt: user.lastHumanityCheck,
    }
  } catch (error) {
    console.warn(
      'Database error reading cached verification:',
      walletAddress,
      error,
    )
    return null
  }
}

/**
 * TTL-BOUNDED courtesy read (verification is considered valid only if the last check is within
 * CACHE_TTL_MS). Correct for the verify-task path and the sponsored-claim RELAYER gate, where
 * erring toward "not verified" on a stale check is safe — it only withholds a convenience
 * (self-claim / re-verify remain available), never earned funds.
 *
 * Do NOT use this for Merkle tree-build enforcement — use isHumanityVerifiedDurable instead.
 * There, excluding a wallet is permanent (no leaf => mathematically cannot claim), so a stale
 * cache must never be treated as "unverified" or a real human loses rewards they earned.
 */
export async function isUserVerified(walletAddress: string): Promise<boolean> {
  try {
    if (!walletAddress || !isValidEthereumAddress(walletAddress)) {
      return false
    }

    const cached = await getCachedVerification(walletAddress)
    return cached?.isHuman ?? false
  } catch (error) {
    console.warn('Error checking user verification:', walletAddress, error)
    return false
  }
}

/**
 * DURABLE verification read for Merkle tree-build gating (PRIMARY humanity-gating enforcement,
 * docs/HUMANITY_GATING.md point 1). Unlike isUserVerified, this applies NO freshness TTL:
 * verification is a persistent property of a wallet ("one OAuth, once per wallet, ever"), and
 * the ONLY thing that removes it is an explicit revocation (revokeHumanityVerification, which
 * flips humanityVerified=false). Using the TTL-bounded read here would let a merely-aged cache
 * silently exclude a genuinely-verified human from the allocation tree — locking them out of
 * rewards with no recourse, since a missing leaf can never be claimed.
 *
 * Reads the same persisted columns checkHumanity writes, through the same rule as every other
 * reader (countsAsHuman): verified AND tied to a person.
 */
export async function isHumanityVerifiedDurable(walletAddress: string): Promise<boolean> {
  try {
    if (!walletAddress || !isValidEthereumAddress(walletAddress)) {
      return false
    }
    const user = await prisma.user.findUnique({
      where: { walletAddress: walletAddress.toLowerCase() },
      select: { humanityVerified: true, humanityIdHash: true },
    })
    return countsAsHuman(user)
  } catch (error) {
    console.warn('Error reading durable humanity status:', walletAddress, error)
    // Fail CLOSED: on a read error, treat as unverified. For tree-build gating that means the
    // wallet is excluded from THIS proposal (re-runnable once the DB is reachable) rather than
    // risking inclusion of an actually-unverified wallet in a humanity-gated allocation.
    return false
  }
}

/**
 * Revocation handling (docs/HUMANITY_GATING.md): when Humanity Protocol reports a
 * previously-verified wallet revoked, flip humanityVerified=false so FUTURE tree builds exclude
 * it (isHumanityVerifiedDurable returns false). Already-published roots are immutable — a
 * revocation after root publication does NOT claw back an allocation (accepted limitation, same
 * trust window as any off-chain allocation input; the 24h ROOT_DISPUTE_WINDOW is the backstop).
 *
 * NOTE: no automated Humanity revocation feed is wired in this phase — this is the correct
 * entry point, ready to be called from a Humanity webhook or periodic re-check when that trigger
 * is built (flagged as a follow-up, same as the doc frames it).
 */
export async function revokeHumanityVerification(walletAddress: string): Promise<void> {
  try {
    if (!walletAddress || !isValidEthereumAddress(walletAddress)) return
    await prisma.user.updateMany({
      where: { walletAddress: walletAddress.toLowerCase() },
      data: {
        humanityVerified: false,
        humanityRevokedAt: new Date(),
      },
    })
  } catch (error) {
    console.warn('Error revoking humanity verification:', walletAddress, error)
  }
}

/**
 * Clear cached verification for a wallet address
 */
export async function clearVerificationCache(
  walletAddress: string,
): Promise<void> {
  try {
    await prisma.user.updateMany({
      where: { walletAddress: walletAddress.toLowerCase() },
      data: {
        lastHumanityCheck: null,
        humanityVerified: false,
      },
    })
  } catch (error) {
    console.warn('Error clearing verification cache:', walletAddress, error)
  }
}
