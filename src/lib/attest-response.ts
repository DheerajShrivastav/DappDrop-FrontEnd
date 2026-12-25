import 'server-only'

import { NextResponse } from 'next/server'
import {
  attestTaskCompletion,
  SignerConcurrentRequestError,
  SignerNotConfiguredError,
  SignerRateLimitedError,
  SignerRejectedError,
  type AttestationEvidence,
} from './signer'
import { notRecordedMessage } from './attestation-rules'

/**
 * How long a verifier route waits for its task to be recorded, from the start of the request.
 * Routes that attest set `maxDuration = 60`; this leaves room for the last calls to finish.
 */
export const recordingDeadline = () => Date.now() + 45_000

/**
 * Shared bridge from a verifier PASS to a completion recorded on-chain (BR-V2/V3), shaped as an
 * HTTP response. Used by every verifier route so the outcome is identical everywhere:
 *   200 submitted            recorded, and we paid
 *   200 + `attestation`      we can't pay (`message` says why): the participant may send it
 *   202 pending              stored, not recorded yet: asking again picks it up
 *
 * A caller that doesn't pass `until` gets the default, counted from this call instead of the request's start.
 * `attestation.signature` is never logged server-side.
 */
export async function attestAndRespond(
  campaignId: number,
  taskIndex: number,
  participant: string | undefined,
  evidence: AttestationEvidence,
  until: number = recordingDeadline(),
): Promise<NextResponse> {
  if (!participant) {
    return NextResponse.json(
      { success: false, verified: false, message: 'Wallet address is required' },
      { status: 400 },
    )
  }
  try {
    const att = await attestTaskCompletion({
      campaignId,
      taskIndex,
      participant,
      completed: true,
      evidence,
      until,
    })
    return NextResponse.json(
      {
        success: true,
        verified: true,
        attested: true,
        submitted: att.submitted,
        pending: att.pending,
        txHash: att.txHash,
        attestation: att.signature
          ? {
              campaignId: att.campaignId,
              taskIndex: att.taskIndex,
              participant: att.participant,
              completed: att.completed,
              deadline: att.deadline,
              signature: att.signature,
            }
          : undefined,
        message: att.submitted ? 'Task verified and recorded on-chain.' : notRecordedMessage(att.reason),
      },
      { status: att.pending ? 202 : 200 },
    )
  } catch (e) {
    if (e instanceof SignerRejectedError) {
      return NextResponse.json(
        { success: false, verified: false, message: e.message },
        { status: 400 },
      )
    }
    if (e instanceof SignerRateLimitedError) {
      return NextResponse.json(
        { success: false, verified: false, message: e.message },
        { status: 429 },
      )
    }
    if (e instanceof SignerConcurrentRequestError) {
      return NextResponse.json(
        { success: false, verified: false, message: e.message },
        { status: 409 },
      )
    }
    if (e instanceof SignerNotConfiguredError) {
      return NextResponse.json(
        {
          success: false,
          verified: true, // the CHECK passed; only the signing service is unavailable
          message: notRecordedMessage('signer'),
        },
        { status: 503 },
      )
    }
    console.error('[attest] error:', (e as Error)?.message)
    return NextResponse.json(
      { success: false, verified: false, message: 'We couldn’t record this task just now. Try again in a minute.' },
      { status: 500 },
    )
  }
}
