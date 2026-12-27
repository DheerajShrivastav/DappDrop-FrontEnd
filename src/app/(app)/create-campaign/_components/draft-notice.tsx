'use client'

import { Button, ConfirmDialog } from '@/components/app'
import { Notice } from './wizard-ui'

export const when = (d: Date) => d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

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
  changedElsewhere: false | 'edited' | 'setup'
  onLoadLatest: () => void
  onKeepThisOne: () => void
  onStartOver: () => void
}) {
  if (changedElsewhere) {
    const isSetup = changedElsewhere === 'setup'
    return (
      <Notice tone="attention" live title={isSetup ? 'This campaign is being created in another tab' : 'This draft was changed in another tab'} className="mt-8">
        <p>{isSetup ? 'Finish it there, or load it here once that tab is closed.' : 'Saving is paused here, so the two don’t overwrite each other.'}</p>
        <div className="mt-3 flex flex-wrap gap-3">
          <Button size="sm" onClick={onLoadLatest}>
            Load the latest
          </Button>
          {!isSetup && (
            <Button size="sm" variant="secondary" onClick={onKeepThisOne}>
              Keep this one
            </Button>
          )}
        </div>
      </Notice>
    )
  }
  if (!restoredFrom) return null
  return (
    <Notice live title={`We restored your draft from ${when(restoredFrom)}`} className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>It’s saved in this browser only.</p>
        <StartOver body={`Everything you filled in${hasCover ? ', and the image you uploaded,' : ''} is deleted. You can’t undo this.`} onStartOver={onStartOver} />
      </div>
    </Notice>
  )
}

export function StartOver({ body, onStartOver }: { body: string; onStartOver: () => void }) {
  return (
    <ConfirmDialog
      trigger={
        <Button size="sm" variant="secondary">
          Start over
        </Button>
      }
      title="Delete this draft?"
      body={body}
      confirmLabel="Delete the draft"
      cancelLabel="Keep it"
      destructive
      onConfirm={onStartOver}
    />
  )
}
