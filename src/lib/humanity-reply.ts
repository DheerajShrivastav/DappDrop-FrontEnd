import type { PaymentVerifyResult } from './payment-task-client'

/**
 * What the browser does with an answer from POST /api/verify-humanity. Pure, so the dialog and
 * the callback page react the same way and the unit tests cover both.
 */

/** The named task's result, in the shape every verify route returns (attest-response.ts). */
export type HumanityTaskResult = Partial<Pick<PaymentVerifyResult, 'attested' | 'submitted' | 'attestation'>> & {
  success: boolean
  message?: string
}

export type HumanityOutcome =
  /** The wallet counts as human. `task` is the named task's result, null when none was named. */
  | { kind: 'verified'; task: HumanityTaskResult | null }
  /** Sign in to DappDrop with the connected wallet, then run the check again. */
  | { kind: 'wallet-sign-in'; message: string }
  /** Connect to Humanity again, then run the check again. */
  | { kind: 'humanity-sign-in'; message: string }
  /** The check didn't count. The message says why, and what to do. */
  | { kind: 'refused'; message: string }

export function readHumanityReply(status: number, body: unknown): HumanityOutcome {
  const reply = (body ?? {}) as {
    success?: unknown
    isHuman?: unknown
    task?: HumanityTaskResult | null
    message?: unknown
    error?: unknown
    needsHumanitySignIn?: unknown
  }
  if (status === 200 && reply.success === true && reply.isHuman === true) {
    return { kind: 'verified', task: reply.task ?? null }
  }
  if (status === 401) {
    return { kind: 'wallet-sign-in', message: 'Sign in to DappDrop with your wallet, so we know which wallet to verify.' }
  }
  if (reply.error === 'Wallet mismatch') {
    return {
      kind: 'wallet-sign-in',
      message: 'You’re signed in to DappDrop with a different wallet. Sign in with the connected one to verify it.',
    }
  }
  const message =
    typeof reply.message === 'string' && reply.message
      ? reply.message
      : 'The check didn’t go through. Try again in a few minutes.'
  return { kind: reply.needsHumanitySignIn === true ? 'humanity-sign-in' : 'refused', message }
}
