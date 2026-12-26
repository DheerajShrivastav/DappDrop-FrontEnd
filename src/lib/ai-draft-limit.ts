import { limitFromEnv } from './daily-limit'

/** AI drafts in any 24 hours: for one wallet, and for everyone together. */
export type AiDraftLimits = { wallet: number; total: number }

export const aiDraftLimitsFromEnv = (env: Record<string, string | undefined>): AiDraftLimits => ({
  wallet: limitFromEnv(env, 'AI_DRAFT_DAILY_LIMIT_PER_WALLET', 20),
  total: limitFromEnv(env, 'AI_DRAFT_DAILY_LIMIT', 200),
})

/** Where drafts are counted. */
export type AiDraftLog = {
  add: (wallet: string) => Promise<string>
  remove: (id: string) => Promise<unknown>
  /** Drafts since a moment, for one wallet or (without one) for everyone. */
  count: (since: Date, wallet?: string) => Promise<number>
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Take one of today's drafts for a wallet, or say which limit is used up. The draft is written down
 * before it is counted, so requests sent at the same moment can't all slip under the limit. A draft
 * that fails later still counts: the AI service was used.
 */
export async function takeAiDraft(
  log: AiDraftLog,
  wallet: string,
  limits: AiDraftLimits,
  now = Date.now(),
): Promise<'ok' | keyof AiDraftLimits> {
  const id = await log.add(wallet)
  const since = new Date(now - DAY_MS)
  const [mine, all] = await Promise.all([log.count(since, wallet), log.count(since)])
  const reached = mine > limits.wallet ? 'wallet' : all > limits.total ? 'total' : null
  if (!reached) return 'ok'
  await log.remove(id)
  return reached
}
