import { useCallback, useEffect, useRef, useState } from 'react'
import { browserStorage, setupIn } from '@/lib/unfinished-campaign'
import { deleteDraft, hasContent, saveDraft, type DraftContent } from './draft-store'

const SAVE_DELAY_MS = 500

/**
 * Keeps the campaign form in this browser while the host fills it in. `key` null: nothing is kept
 * (no wallet, or the dev fixture). `content` is what's on the page now; `untouched` an empty form.
 */
export function useDraftAutosave(key: string | null, content: () => DraftContent, untouched: DraftContent, wasRestored: boolean) {
  const latest = useRef(content)
  latest.current = content
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lastWritten = useRef<string | null>(null)
  const stopped = useRef(false)
  /** The browser has this form (so what belongs to it, like the uploaded cover, has to stay). */
  const kept = useRef(wasRestored)
  const [isKept, setIsKept] = useState(wasRestored)
  const [changedElsewhere, setChangedElsewhere] = useState<false | 'edited' | 'setup'>(false)

  const write = useCallback(
    (force = false) => {
      clearTimeout(timer.current)
      timer.current = undefined
      if (!key || stopped.current) return
      const now = latest.current()
      const text = JSON.stringify(now)
      if (text === lastWritten.current && !force) return
      const storage = browserStorage()
      if (hasContent(now, untouched)) kept.current = saveDraft(storage, key, now)
      else {
        deleteDraft(storage, key)
        kept.current = false
      }
      lastWritten.current = text
      setIsKept(kept.current)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  )

  /** Something changed: save it in a moment, together with what's typed next. */
  const queue = useCallback(() => {
    timer.current ??= setTimeout(write, SAVE_DELAY_MS)
  }, [write])

  useEffect(() => {
    if (!key) return
    // Opening the page isn't a change, so it doesn't write (and another tab isn't told there's one).
    lastWritten.current ??= JSON.stringify(latest.current())
    const flush = () => timer.current && write()
    const onStorage = (e: StorageEvent) => {
      if (stopped.current || (e.key !== key && e.key !== null)) return
      clearTimeout(timer.current)
      timer.current = undefined
      stopped.current = true
      setChangedElsewhere(setupIn(e.newValue) ? 'setup' : 'edited')
    }
    window.addEventListener('pagehide', flush)
    window.addEventListener('storage', onStorage)
    return () => {
      flush()
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('storage', onStorage)
    }
  }, [key, write])

  return {
    queue,
    /** Save right now. */
    saveNow: () => write(),
    kept,
    isKept,
    /** Another tab saved or deleted this draft, so saving is paused here. `setup`: it's creating the campaign. */
    changedElsewhere,
    /** Save this tab's form, over another tab's too. */
    saveOver: () => {
      stopped.current = false
      setChangedElsewhere(false)
      write(true)
    },
    /** Delete the draft and stop saving. */
    discard: () => {
      stopped.current = true
      clearTimeout(timer.current)
      timer.current = undefined
      if (key) deleteDraft(browserStorage(), key)
      kept.current = false
      setIsKept(false)
    },
  }
}
