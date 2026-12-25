'use client'

import { Button } from '@/components/app'
import type { UnsavedPart } from './campaign-save'
import { Notice } from './wizard-ui'

/**
 * The created phase while part of the campaign isn't saved: what's missing, why, and [Try again].
 * It takes the place of the go-live checklist, so the campaign can't be opened half-saved.
 */
export function NotSaved({
  campaignId,
  unsaved,
  isSaving,
  onRetry,
}: {
  campaignId: string
  unsaved: UnsavedPart[]
  isSaving: boolean
  onRetry: () => void
}) {
  const reasons = [...new Set(unsaved.map((u) => u.reason))]
  return (
    <section className="grid max-w-[44rem] gap-6" aria-label="Finish saving the campaign" data-not-saved>
      <p className="text-body text-ink-2">
        Campaign <span className="font-mono text-ink">#{campaignId}</span> is created and funded, but this part of it wasn’t saved. You can open it once everything is saved.
      </p>
      <ul className="border-y border-rule">
        {unsaved
          .flatMap((u) => u.parts)
          .map((part) => (
            <li key={part} className="flex items-baseline gap-3 border-t border-rule py-3 first:border-t-0">
              <span aria-hidden="true" className="w-4 shrink-0 font-mono font-semibold text-signal">
                !
              </span>
              <span className="min-w-0 text-ink [overflow-wrap:anywhere]">{part}</span>
              <span className="ml-auto shrink-0 font-mono text-[0.8125rem] text-ink-2">Not saved</span>
            </li>
          ))}
      </ul>
      <Notice tone="error" title="Why it wasn’t saved" live>
        {reasons.map((reason) => (
          <p key={reason}>{reason}</p>
        ))}
      </Notice>
      <div className="grid justify-items-start gap-3">
        <Button onClick={onRetry} loading={isSaving}>
          {isSaving ? 'Saving…' : 'Try again'}
        </Button>
        <p className="text-[0.8125rem] leading-relaxed text-ink-2">
          This only repeats the saving. It sends no transaction and costs no gas. Keep this page open until it’s done.
        </p>
      </div>
    </section>
  )
}
