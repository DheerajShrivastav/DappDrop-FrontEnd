import * as z from 'zod'
import type { UploadedImage } from '@/components/campaign-image-upload'
import type { ScheduleState } from '@/lib/campaign-schedule'
import type { NftRow } from '@/lib/reward-plan'
import { taskSchema, type CampaignFormValues } from './campaign-form'
import type { Setup } from './setup-progress'

/**
 * The unfinished campaign form, kept in this browser so a refresh or a closed tab doesn't lose it,
 * and once the campaign is being created, how far its setup is.
 * One per wallet and contract. Apart from the component, and given its storage, so it can be tested.
 */

const VERSION = 1
/** How long an unfinished form is kept. One whose campaign exists stays until it's set up. */
export const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

export type DraftContent = {
  step: number
  aiPrompt: string
  schedule: ScheduleState
  /** `dates` is worked out again from the schedule: "now" and "7 days" depend on when it's read. */
  values: Omit<CampaignFormValues, 'dates'>
  nftRows: NftRow[]
  cover: UploadedImage | null
  /** Null until the host clicks Create. */
  setup: Setup | null
}
export type SavedDraft = DraftContent & { savedAt: Date }

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const date = z.coerce.date()
// Loose on purpose: a half-filled form is not valid yet. It only has to be something the form can show.
const savedSchema = z.object({
  version: z.literal(VERSION),
  savedAt: date,
  step: z.number().int().min(1).max(4),
  aiPrompt: z.string(),
  schedule: z.object({
    startMode: z.enum(['now', 'scheduled']),
    scheduledStart: date,
    preset: z.union([z.literal(1), z.literal(3), z.literal(7), z.literal(14), z.literal(30), z.literal('custom')]),
    customEnd: date,
  }),
  values: z
    .object({
      title: z.string(),
      shortDescription: z.string(),
      description: z.string(),
      imageUrl: z.string(),
      humanityGated: z.boolean(),
      tasks: z.array(z.object({ type: taskSchema.innerType().shape.type, description: z.string() }).passthrough()).min(1),
      reward: z.object({ type: z.enum(['ERC20', 'ERC721', 'None']) }).passthrough(),
    })
    .passthrough(),
  nftRows: z.array(z.object({ id: z.string(), qty: z.string() })),
  cover: z.object({ url: z.string(), token: z.string() }).nullable(),
  setup: z
    .object({
      campaignId: z.string().nullable(),
      startTime: z.number(),
      endTime: z.number(),
      done: z.array(z.string()),
      sending: z.object({ step: z.string(), hash: z.string().optional() }).nullable(),
    })
    .nullable()
    .default(null),
})

/** False when the browser wouldn't keep it (storage switched off or full). */
export function saveDraft(storage: DraftStorage | null, key: string, draft: DraftContent, now = new Date()): boolean {
  if (!storage) return false
  try {
    storage.setItem(key, JSON.stringify({ ...draft, version: VERSION, savedAt: now }))
    return true
  } catch {
    return false
  }
}

export function deleteDraft(storage: DraftStorage | null, key: string): void {
  try {
    storage?.removeItem(key)
  } catch {
    // Nothing was kept there either.
  }
}

/** The saved form. `expired` is one that's too old: its cover can be deleted. Anything unreadable counts as none. */
export function readDraft(storage: DraftStorage | null, key: string, now = new Date()): { draft: SavedDraft | null; expired: SavedDraft | null } {
  try {
    const parsed = savedSchema.safeParse(JSON.parse(storage?.getItem(key) ?? 'null'))
    if (!parsed.success) return { draft: null, expired: null }
    const { version: _, ...draft } = parsed.data
    const saved = draft as unknown as SavedDraft
    return !saved.setup && now.getTime() - saved.savedAt.getTime() > DRAFT_MAX_AGE_MS ? { draft: null, expired: saved } : { draft: saved, expired: null }
  } catch {
    return { draft: null, expired: null }
  }
}

/** Whether the host has written anything: what they'd miss, not which step is open. */
export function hasContent(draft: DraftContent, untouched: DraftContent): boolean {
  const what = ({ step: _, schedule, ...rest }: DraftContent) =>
    JSON.stringify([rest, schedule.startMode, schedule.preset, schedule.startMode === 'scheduled' && schedule.scheduledStart, schedule.preset === 'custom' && schedule.customEnd])
  return what(draft) !== what(untouched)
}
