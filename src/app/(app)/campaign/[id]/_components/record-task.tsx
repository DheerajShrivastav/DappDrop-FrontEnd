'use client'

import { useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/app/confirm-dialog'
import type { PaymentVerifyResult } from '@/lib/payment-task-client'
import { mapContractRevertToMessage, submitAttestationFromWallet } from '@/lib/web3-service'

/** The task is checked but not on-chain yet. The message is for the task's row. */
export class NotRecordedYetError extends Error {
  name = 'NotRecordedYetError'
}

/**
 * The last step of a checked task. DappDrop records it and pays the network fee, so this usually
 * has nothing to do. When it isn't recorded, it throws NotRecordedYetError with the reason. Only
 * when DappDrop can't pay does the server return a signature; then the participant is asked
 * first, and their wallet opens only if they say yes.
 */
export function useRecordTask(campaignId: string) {
  const [question, setQuestion] = useState<{ message: string; answer: (yes: boolean) => void } | null>(null)

  const ask = (message: string) =>
    new Promise<boolean>((resolve) =>
      setQuestion({
        message,
        answer: (yes) => {
          setQuestion(null)
          resolve(yes)
        },
      }),
    )

  const recordAttestation = async (
    result: Partial<Pick<PaymentVerifyResult, 'attested' | 'submitted' | 'attestation' | 'message'>>,
  ) => {
    if (!result.attested || result.submitted) return
    const { attestation, message = 'Your task is checked, but not recorded yet. Check again in a minute.' } = result
    if (!attestation?.signature) throw new NotRecordedYetError(message)
    if (!(await ask(message))) throw new NotRecordedYetError('Your task is checked, but not recorded yet.')
    try {
      await submitAttestationFromWallet(
        campaignId,
        attestation.participant,
        attestation.taskIndex,
        attestation.completed,
        attestation.deadline,
        attestation.signature,
      )
    } catch (e) {
      throw new NotRecordedYetError(`Your task is checked, but not recorded yet. ${mapContractRevertToMessage(e)}`)
    }
  }

  return {
    recordAttestation,
    recordDialog: <RecordTaskDialog message={question?.message ?? null} onAnswer={(yes) => question?.answer(yes)} />,
  }
}

/** Open while `message` is set. */
export function RecordTaskDialog({ message, onAnswer }: { message: string | null; onAnswer: (yes: boolean) => void }) {
  // Keeps the words in place while the dialog closes.
  const shown = useRef(message)
  if (message) shown.current = message
  return (
    <ConfirmDialog
      open={message !== null}
      onOpenChange={(open) => !open && onAnswer(false)}
      title="Record this task from your wallet?"
      body={
        <>
          <p>{shown.current}</p>
          <p>Your wallet shows the network fee before anything is sent.</p>
        </>
      }
      confirmLabel="Open my wallet"
      onConfirm={() => onAnswer(true)}
    />
  )
}
