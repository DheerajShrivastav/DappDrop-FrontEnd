// src/app/api/verify-humanity/route.ts
import { after, NextResponse } from 'next/server'
import { attestAndRespond, recordingDeadline } from '@/lib/attest-response'
import { DEFAULT_PRESET, extraPresets, getPresetConfig, isValidPreset } from '@/lib/humanity-presets'
import { checkHumanity, isUserVerified, type HumanityRefusal } from '@/lib/humanity-service'
import { autoAttestHumanityTasksForWallet } from '@/lib/humanity-tiered-attest'
import { prisma } from '@/lib/prisma'
import { requireSessionWallet, resolveCanonicalTask, walletMismatchResponse } from '@/lib/task-verification-auth'
import { validateWalletAddress } from '@/lib/validation-utils'
import { hasCompletedTaskOnChain } from '@/lib/web3-service'

/** Seconds. The answer waits for the transaction that records the named task. */
export const maxDuration = 60

/** What the person reads when a check doesn't count. The 409s never say which other wallet. */
const REFUSALS: Record<HumanityRefusal, { status: number; message: string }> = {
  rate_limited: {
    status: 429,
    message: 'This wallet has run the Humanity check too many times. Try again in an hour.',
  },
  sign_in: { status: 403, message: 'Humanity didn’t accept your sign-in. Connect to Humanity again.' },
  not_human: {
    status: 403,
    message: 'Humanity hasn’t confirmed you as human yet. Finish your check with Humanity, then try again here.',
  },
  no_person_id: {
    status: 502,
    message: 'Humanity didn’t say which person this check belongs to, so it doesn’t count yet. Try again later.',
  },
  other_wallet: {
    status: 409,
    message:
      'This Humanity account is already verified with another wallet. Each person can verify one wallet, so sign in with that wallet instead.',
  },
  other_person: {
    status: 409,
    message: 'This wallet is already verified with a different Humanity account. Connect that account to continue.',
  },
  unavailable: { status: 503, message: 'We couldn’t reach Humanity. Try again in a few minutes.' },
}

function refuse(status: number, message: string, more: Record<string, unknown> = {}) {
  return NextResponse.json({ success: false, message, ...more }, { status })
}

function refuseCheck(reason: HumanityRefusal) {
  const { status, message } = REFUSALS[reason]
  // Not a 401: that means "sign in with your wallet". This one is about the Humanity account.
  return refuse(status, message, reason === 'sign_in' ? { needsHumanitySignIn: true } : {})
}

/** Ids arrive as numbers or numeric strings. Anything else is NaN. */
function parseId(value: unknown): number {
  const id = typeof value === 'number' ? value : parseInt(String(value), 10)
  return Number.isInteger(id) && id >= 0 ? id : NaN
}

/**
 * POST /api/verify-humanity  { accessToken, walletAddress?, campaignId?, taskIndex? }
 *
 * Runs the Humanity check for the SIGNED-IN wallet, after the browser finished Humanity's own
 * sign-in. The server decides what is checked: always `is_human`, plus whatever the named task's
 * stored settings ask for. The body can't choose the presets, and its walletAddress is only
 * compared with the session.
 *
 * On success the wallet counts as human, and the named task is recorded (`task` holds that
 * result, in the same shape as POST /api/verify-task).
 */
export async function POST(request: Request) {
  const until = recordingDeadline()
  const session = await requireSessionWallet()
  if ('response' in session) return session.response
  const { wallet } = session

  try {
    const body = (await request.json().catch(() => null)) ?? {}

    const mismatch = walletMismatchResponse(body.walletAddress, wallet)
    if (mismatch) return mismatch

    const accessToken = typeof body.accessToken === 'string' ? body.accessToken.trim() : ''
    if (!accessToken) {
      return refuse(400, 'Connect to Humanity first, then run the check.', { needsHumanitySignIn: true })
    }

    let task: { campaignId: number; taskIndex: number } | null = null
    let extras: string[] = []
    if (body.campaignId != null || body.taskIndex != null) {
      task = { campaignId: parseId(body.campaignId), taskIndex: parseId(body.taskIndex) }
      if (isNaN(task.campaignId) || isNaN(task.taskIndex)) return refuse(400, 'Invalid campaignId or taskIndex')

      const canonical = await resolveCanonicalTask(task.campaignId, task.taskIndex)
      if (!canonical.ok) return refuse(canonical.status, canonical.message)
      if (canonical.type !== 'HUMANITY_VERIFICATION') return refuse(400, 'This task isn’t a Humanity check.')

      const settings = await prisma.campaignTaskMetadata.findUnique({
        where: { campaignId_taskIndex: task },
        select: { metadata: true },
      })
      extras = extraPresets((settings?.metadata as { humanityPreset?: unknown } | null)?.humanityPreset)
      if (!extras.every(isValidPreset)) {
        return refuse(400, 'This task asks for a check we can’t run. Let the campaign’s host know.')
      }
    }

    const check = await checkHumanity({ walletAddress: wallet, accessToken, extras })
    if (!check.ok) return refuseCheck(check.reason)
    if (check.extra) {
      const { preset, reason } = check.extra
      if (reason !== 'not_passed') return refuseCheck(reason)
      const label = getPresetConfig(preset)?.label ?? preset
      return refuse(
        403,
        `You’re verified as human, but this task also needs “${label}”. Finish that with Humanity, then try again here.`,
        { isHuman: true },
      )
    }

    const recorded = task && (await recordTask(task, wallet, extras, until))
    // Campaigns joined earlier don't hold up the answer.
    after(async () => {
      const others = await autoAttestHumanityTasksForWallet(wallet, task)
      if (others.errors.length > 0) console.warn('Auto-attest partial failures:', others.errors)
    })

    return NextResponse.json({
      success: true,
      isHuman: true,
      walletAddress: wallet,
      verifiedAt: check.verifiedAt,
      task: recorded,
    })
  } catch (error) {
    console.error('Humanity verification API error:', { wallet, error: (error as Error)?.message })
    return refuse(500, 'Something went wrong on our side, so your check may not be saved. Try again.')
  }
}

/** Record the named task for this wallet, unless the chain already has it. */
async function recordTask(
  task: { campaignId: number; taskIndex: number },
  wallet: string,
  extras: string[],
  until: number,
) {
  if (await hasCompletedTaskOnChain(task.campaignId, wallet, task.taskIndex)) {
    return { success: true, verified: true, message: 'This task is already recorded.' }
  }
  const evidence = {
    taskType: 'HUMANITY_VERIFICATION',
    platform: 'humanity',
    isHuman: true,
    presets: [DEFAULT_PRESET, ...extras],
    checkedAt: new Date().toISOString(),
  }
  const response = await attestAndRespond(task.campaignId, task.taskIndex, wallet, evidence, until)
  return response.json()
}

/**
 * GET /api/verify-humanity?walletAddress=0x...
 * Check cached verification status (unchanged from v1)
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const walletAddress = searchParams.get('walletAddress')

    const validAddress = validateWalletAddress(walletAddress || '')

    const isVerified = await isUserVerified(validAddress)

    return NextResponse.json({
      success: true,
      isHuman: isVerified,
      walletAddress: validAddress,
    })
  } catch (error: any) {
    console.error('Humanity verification check error:', error)

    if (
      error.message?.includes('required') ||
      error.message?.includes('Invalid')
    ) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    return NextResponse.json(
      { success: false, error: error.message },
      { status: 400 },
    )
  }
}
