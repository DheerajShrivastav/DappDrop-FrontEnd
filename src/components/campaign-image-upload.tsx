'use client'

import { useEffect, useRef, useState } from 'react'
import { useUploadThing } from '@/lib/uploadthing'
import { useToast } from '@/hooks/use-toast'
import { ensureSession } from '@/lib/wallet-auth'
import { getWalletBrowserProvider } from '@/lib/web3-service'
import { Button, Spinner } from '@/components/app'
import { cn } from '@/lib/utils'

// Mirrors the `campaignImage` route config in src/app/api/uploadthing/core.ts. Checked on the
// client too so an oversized or non-image file is rejected before anything is sent.
const MAX_FILE_SIZE = 4 * 1024 * 1024

/** An uploaded file, with the token that shows the server this wallet uploaded it. */
export type UploadedImage = { url: string; token: string }

interface CampaignImageUploadProps {
  /** The connected wallet. Uploading needs its sign-in session. */
  address: string | null
  /** The current image URL, shown as a preview. Pass null/undefined for the empty dropzone. */
  value?: string | null
  onUploadComplete?: (image: UploadedImage) => void
  /** When provided, the preview gets a Remove action that calls this. */
  onRemove?: () => void
  className?: string
}

type Phase = 'idle' | 'signing' | 'uploading'

export function CampaignImageUpload({
  address,
  value,
  onUploadComplete,
  onRemove,
  className,
}: CampaignImageUploadProps) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [progress, setProgress] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const { toast } = useToast()

  // A new URL gets a fresh chance to load (e.g. after fixing a mistyped pasted URL).
  useEffect(() => setPreviewFailed(false), [value])

  const { startUpload } = useUploadThing('campaignImage', {
    uploadProgressGranularity: 'fine',
    onBeforeUploadBegin: async (files) => {
      setPhase('signing')
      try {
        await ensureSession(getWalletBrowserProvider(), address)
      } catch (error) {
        toast({
          title: 'Sign in to upload',
          description: error instanceof Error ? error.message : undefined,
          variant: 'destructive',
        })
        throw error // Prevent upload from starting
      }
      setPhase('uploading')
      return files
    },
    onUploadProgress: setProgress,
    onClientUploadComplete: (res) => {
      // What onUploadComplete in api/uploadthing/core.ts returned.
      const image = res?.[0]?.serverData
      if (!image?.url || !image.token) {
        toast({
          title: 'Upload failed',
          description: 'The image didn’t reach us. Choose it again.',
          variant: 'destructive',
        })
        return
      }
      toast({
        title: 'Image uploaded',
        description: 'Image ready to be saved with campaign',
      })
      onUploadComplete?.(image)
    },
    onUploadError: (error) => {
      toast({
        title: 'Upload failed',
        description: error.message,
        variant: 'destructive',
      })
    },
  })

  const busy = phase !== 'idle'

  const handleFile = async (file: File | undefined) => {
    if (!file || busy) return
    if (!file.type.startsWith('image/')) {
      toast({
        title: 'Unsupported file',
        description: 'Please choose an image file (PNG, JPG, GIF or WebP).',
        variant: 'destructive',
      })
      return
    }
    if (file.size > MAX_FILE_SIZE) {
      toast({
        title: 'Image too large',
        description: `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 4 MB.`,
        variant: 'destructive',
      })
      return
    }

    setProgress(0)
    try {
      await startUpload([file])
    } catch {
      // Sign-in and upload errors are already surfaced as toasts above.
    } finally {
      setPhase('idle')
      setProgress(0)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const openPicker = () => {
    if (!busy) inputRef.current?.click()
  }

  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault()
      if (!busy) setIsDragging(true)
    },
    onDragLeave: (e: React.DragEvent) => {
      // Ignore dragleave events fired when moving over child elements.
      if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDragging(false)
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      setIsDragging(false)
      handleFile(e.dataTransfer.files?.[0])
    },
  }

  const statusLabel =
    phase === 'signing'
      ? 'Checking your sign-in… Approve it in your wallet if asked.'
      : `Uploading… ${Math.round(progress)}%`

  const progressBar = (
    <div className="w-full max-w-xs space-y-2" aria-live="polite">
      <p className="text-[0.875rem] font-medium text-ink">{statusLabel}</p>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-rule">
        <div
          className="h-full rounded-full bg-ink transition-[width] duration-300"
          style={{ width: phase === 'signing' ? '100%' : `${progress}%` }}
        />
      </div>
    </div>
  )

  return (
    <div className={cn('w-full', className)}>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        aria-label="Cover image file"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => handleFile(e.target.files?.[0])}
      />

      {value ? (
        <div
          className={cn(
            'group relative min-h-[9.5rem] w-full sm:aspect-[16/7] overflow-hidden rounded-md border border-rule-strong bg-sunk',
            // 16:9 gets very short on a phone, and the broken-image message shares the card with the
            // Replace/Remove row — keep it tall enough that they can't land on top of the text.
            previewFailed && 'min-h-[12rem]',
          )}
          {...dropHandlers}
        >
          {previewFailed ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 pb-16 pt-6 text-center text-ink-2">
              <p className="text-[0.875rem] font-medium text-ink">
                This image couldn&apos;t be loaded
              </p>
              <p className="text-[0.8125rem]">
                Check that the URL points directly to an image file, or upload one instead.
              </p>
            </div>
          ) : (
            // Arbitrary pasted URLs can come from any host, so next/image's allow-list doesn't fit here.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={value}
              alt="Campaign cover preview"
              className="h-full w-full object-cover"
              // The error event can fire before React attaches onError (e.g. during hydration),
              // so also check a load that already finished with no pixels.
              ref={(img) => {
                if (img?.complete && img.naturalWidth === 0) setPreviewFailed(true)
              }}
              onError={() => setPreviewFailed(true)}
            />
          )}

          {(busy || isDragging) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-paper/90 p-6 text-center">
              {busy ? (
                progressBar
              ) : (
                <>
                  <p className="text-[0.875rem] font-medium text-ink">Drop to replace the image</p>
                </>
              )}
            </div>
          )}

          {!busy && !isDragging && (
            // Solid surface buttons keep their contrast over any photo (no gradient scrim).
            <div className="absolute inset-x-0 bottom-0 flex justify-end gap-2 p-3">
              <Button size="sm" variant="secondary" className="bg-surface" onClick={openPicker}>
                Replace
              </Button>
              {onRemove && (
                <Button size="sm" variant="secondary" className="bg-surface" onClick={onRemove}>
                  Remove
                </Button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div
          role="button"
          tabIndex={busy ? -1 : 0}
          aria-disabled={busy}
          onClick={openPicker}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              openPicker()
            }
          }}
          {...dropHandlers}
          className={cn(
            'flex min-h-[9.5rem] w-full flex-col sm:aspect-[16/7] items-center justify-center gap-3 rounded-md border border-dashed border-rule-strong bg-sunk p-6 text-center transition-colors [transition-duration:var(--dur-micro)]',
            'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal',
            busy ? 'cursor-default' : 'cursor-pointer can-hover:hover:border-ink-2',
            isDragging && 'border-ink',
          )}
        >
          {busy ? (
            <>
              <Spinner className="text-ink-2" />
              {progressBar}
            </>
          ) : (
            <>
              <div className="grid gap-1">
                <p className="text-[0.9375rem] text-ink">
                  <span className="underline decoration-rule-strong underline-offset-4">Choose an image</span> or drop one here
                </p>
                <p className="font-mono text-[0.75rem] text-ink-2">
                  PNG, JPG, GIF or WebP · up to 4 MB · 1200 × 675 recommended
                </p>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
