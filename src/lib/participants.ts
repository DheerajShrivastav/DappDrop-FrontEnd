/** Fewer participants were found than the contract counts, so nothing may be built from them. */
export class ParticipantsIncompleteError extends Error {
  constructor(
    readonly found: number,
    readonly total: number,
  ) {
    super(`Found ${found} of ${total} participants.`)
    this.name = 'ParticipantsIncompleteError'
  }
}

/**
 * Every participant of a campaign, or an error. Candidates can come from anywhere (the indexer, our
 * own records): only those the contract confirms are kept, so a wrong one does no harm. When that
 * already makes as many as the contract counts, it is done. Otherwise `scan` reads events, newest
 * first, handing over wallets until `add` says there are enough. Pure, so the rule is unit-tested.
 */
export async function findAllParticipants({
  candidates,
  total,
  confirm,
  scan,
}: {
  candidates: string[]
  /** Participants the contract counts. They are never removed. */
  total: number
  confirm: (wallets: string[]) => Promise<boolean[]>
  scan: (add: (wallets: string[]) => boolean) => Promise<unknown>
}): Promise<string[]> {
  if (total === 0) return []
  const unique = Array.from(new Set(candidates.map((c) => c.toLowerCase())))
  const confirmed = await confirm(unique)
  const found = new Set(unique.filter((_, i) => confirmed[i]))

  if (found.size < total) {
    try {
      await scan((wallets) => {
        wallets.forEach((w) => found.add(w.toLowerCase()))
        return found.size >= total
      })
    } catch (error) {
      // The count below decides; why the events couldn't be read is for the log.
      console.warn('Could not read the remaining participants from events:', error)
    }
  }
  if (found.size !== total) throw new ParticipantsIncompleteError(found.size, total)
  return Array.from(found)
}
