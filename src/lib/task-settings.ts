import { isDeepStrictEqual } from 'node:util'

/** What a finished task is checked against. The invite links aren't here: they only help people join. */
export type TaskSettings = {
  taskType: string
  discordServerId: string | null
  /** Undefined when the request leaves it out, which keeps the saved one. */
  telegramChatId?: string | null
  requiresHumanityVerification: boolean
  metadata: unknown
}

/** Would saving `next` change what people are checked against? */
export const changesTaskSettings = (saved: TaskSettings, next: TaskSettings): boolean =>
  !isDeepStrictEqual(pick(saved), pick({ ...next, telegramChatId: next.telegramChatId ?? saved.telegramChatId }))

const pick = (s: TaskSettings) => [
  s.taskType,
  s.discordServerId ?? null,
  s.telegramChatId ?? null,
  s.requiresHumanityVerification,
  s.metadata ?? null,
]
