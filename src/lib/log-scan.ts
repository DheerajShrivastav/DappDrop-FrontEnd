/**
 * Reading contract events newest first, in block ranges the RPC accepts, until the caller has
 * everything it is looking for. Pure (the RPC call is passed in) so the rules are unit-tested.
 *
 * The result says whether the caller got everything; running out of time or blocks is `false`.
 */

/** First range tried. Public nodes commonly accept 10,000 or more; smaller limits shrink it. */
const FIRST_RANGE = 10_000
const RANGES_AT_ONCE = 4
/** Nodes that only allow tiny ranges can cover a recent gap, not months of blocks. */
const MAX_SCAN_MS = 20_000
const MAX_BUSY_RETRIES = 5

export const rpcErrorText = (error: any): string =>
  [error?.error?.message, error?.info?.error?.message, error?.shortMessage, error?.message].filter(Boolean).join(' · ')

/** The largest range the node says it accepts, or null when the message doesn't say. */
export function parseLogRangeLimit(message: string): number | null {
  const range = message.match(/up to a (\d+) block range/i)
  if (range) return Math.max(1, Number(range[1]))
  const suggested = message.match(/\[(0x[0-9a-fA-F]+),\s*(0x[0-9a-fA-F]+)\]/)
  if (suggested) {
    const from = Number.parseInt(suggested[1], 16)
    const to = Number.parseInt(suggested[2], 16)
    if (to >= from) return to - from + 1
  }
  return null
}

const isBusy = (m: string) => /compute units per second|rate limit|too many requests|\b429\b/i.test(m)
const isRangeTooLarge = (m: string) => /range|limit|exceed|too (many|large)|more than|response size|timed? ?out/i.test(m)

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Calls `query(from, to)` over [firstBlock, lastBlock], newest blocks first, handing each batch of
 * logs to `onLogs`. Stops as soon as `onLogs` returns true. Resolves true when it was stopped that
 * way, false when it reached `firstBlock` or ran out of time (`maxMs`).
 */
export async function scanLogsNewestFirst<L>({
  firstBlock,
  lastBlock,
  query,
  onLogs,
  retryDelayMs = 400,
  maxMs = MAX_SCAN_MS,
}: {
  firstBlock: number
  lastBlock: number
  query: (from: number, to: number) => Promise<L[]>
  onLogs: (logs: L[]) => boolean
  retryDelayMs?: number
  maxMs?: number
}): Promise<boolean> {
  let range = FIRST_RANGE
  let to = lastBlock
  const deadline = Date.now() + maxMs
  let busyRetries = 0

  while (to >= firstBlock) {
    if (Date.now() > deadline) return false
    const ranges: { from: number; to: number }[] = []
    for (let end = to; end >= firstBlock && ranges.length < RANGES_AT_ONCE; end -= range) {
      ranges.push({ from: Math.max(firstBlock, end - range + 1), to: end })
    }

    let logs: L[]
    try {
      logs = (await Promise.all(ranges.map((r) => query(r.from, r.to)))).flat()
    } catch (error) {
      const message = rpcErrorText(error)
      const limit = parseLogRangeLimit(message)
      if (limit !== null && limit < range) {
        range = limit
        continue
      }
      if (isBusy(message)) {
        busyRetries += 1
        if (busyRetries > MAX_BUSY_RETRIES) throw error
        await wait(retryDelayMs * busyRetries)
        continue
      }
      if (isRangeTooLarge(message) && range > 1) {
        range = Math.floor(range / 2)
        continue
      }
      throw error
    }

    busyRetries = 0
    if (onLogs(logs)) return true
    to = ranges[ranges.length - 1].from - 1
  }
  return false
}
