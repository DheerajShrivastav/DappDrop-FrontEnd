'use client'

import { Button, ConfirmDialog } from '@/components/app'
import { Notice } from './wizard-ui'

const when = (d: Date) => d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Above the form: this draft was restored, or another tab changed it. */
export function DraftNotice({
  restoredFrom,
  hasCover,
  changedElsewhere,
  onLoadLatest,
  onKeepThisOne,
  onStartOver,
}: {
  restoredFrom: Date | null
  hasCover: boolean
  changedElsewhere: boolean
  onLoadLatest: () => void
  onKeepThisOne: () => void
  onStartOver: () => void
}) {
  if (changedElsewhere) {
    return (
      <Notice tone="attention" live title="This draft was changed in another tab" className="mt-8">
        <p>Saving is paused here, so the two don’t overwrite each other.</p>
        <div className="mt-3 flex flex-wrap gap-3">
          <Button size="sm" onClick={onLoadLatest}>
            Load the latest
          </Button>
          <Button size="sm" variant="secondary" onClick={onKeepThisOne}>
            Keep this one
          </Button>
        </div>
      </Notice>
    )
  }
  if (!restoredFrom) return null
  return (
    <Notice live title={`We restored your draft from ${when(restoredFrom)}`} className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>It’s saved in this browser only.</p>
        <ConfirmDialog
          trigger={
            <Button size="sm" variant="secondary">
              Start over
            </Button>
          }
          title="Delete this draft?"
          body={`Everything you filled in${hasCover ? ', and the image you uploaded,' : ''} is deleted. You can’t undo this.`}
          confirmLabel="Delete the draft"
          cancelLabel="Keep it"
          destructive
          onConfirm={onStartOver}
        />
      </div>
    </Notice>
  )
}
