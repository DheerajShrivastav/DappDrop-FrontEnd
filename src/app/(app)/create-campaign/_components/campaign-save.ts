import type { UploadedImage } from '@/components/campaign-image-upload'
import { DEPLOYMENT_CHAIN } from '@/lib/deployment-chain'
import { normalizeDiscordInvite, normalizeTelegramInvite } from '@/lib/invite-links'
import { normalizeRequiredText, normalizeXHandle, parseXPostUrl } from '@/lib/x-task-fields'
import { PLACEHOLDER_IMAGE_URL, parseIdList, type CampaignFormValues } from './campaign-form'

/**
 * The wizard's last step: saving what isn't on-chain (the cover, the descriptions, "Verified humans
 * only" and each task's settings). It's apart from the component so that exactly what failed can be
 * sent again without repeating the transactions, and so it can be tested.
 */

/** One request, and what the campaign would miss without it, in the host's words. */
export type CampaignSave = { parts: string[]; url: string; body: Record<string, unknown> }
export type UnsavedPart = CampaignSave & { reason: string }

export function campaignSaves({
  campaignId,
  data,
  cover,
  autoHumanityTask,
}: {
  campaignId: string
  data: CampaignFormValues
  /** The uploaded cover; null when the host pasted a link or has none. */
  cover: UploadedImage | null
  /** The wizard added a required verified-human task after the host's own tasks. */
  autoHumanityTask: boolean
}): CampaignSave[] {
  const imageUrl = cover?.url ?? data.imageUrl
  const taskSave = (taskIndex: number, taskType: string, part: string, settings: Record<string, unknown>) => ({
    parts: [part],
    url: '/api/campaign-task-metadata',
    body: { campaignId: Number(campaignId), taskIndex, taskType, ...settings },
  })

  const saves: CampaignSave[] = [
    // Image/descriptions/reward name + the allocation policy and humanity-gating flag the pipeline
    // will read at tree-build time (BR-G2).
    {
      parts: [
        imageUrl === PLACEHOLDER_IMAGE_URL ? 'Descriptions' : 'Cover image and descriptions',
        ...(data.humanityGated ? ['“Verified humans only”'] : []),
      ],
      url: `/api/campaigns/${campaignId}/image`,
      body: {
        imageUrl,
        uploadToken: cover?.token,
        shortDescription: data.shortDescription || '',
        longDescription: data.description || '',
        rewardType: data.reward.type,
        rewardName:
          data.reward.type === 'ERC20'
            ? `${data.reward.amount} token pool`
            : data.reward.type === 'ERC721'
              ? `${parseIdList(data.reward.tokenIds).length} ${data.reward.nftStandard} item(s)`
              : data.reward.name,
        humanityGated: data.humanityGated,
        // Descriptive only — the chain is authoritative for which mode a campaign actually
        // committed to. Tiered campaigns never go through the Merkle allocation pipeline
        // (src/lib/allocation.ts), so this label is informational/analytics, not consumed
        // by any settlement logic.
        allocationPolicy:
          data.reward.type === 'ERC20' && data.reward.settlementMode !== 'MERKLE'
            ? `ON_CHAIN_${data.reward.settlementMode}`
            : 'EQUAL_SPLIT',
      },
    },
  ]
  data.tasks.forEach((task, i) => {
    const settings = taskSettings(task)
    if (settings) saves.push(taskSave(i, task.type, `Task ${i + 1}: ${task.description}`, settings))
  })
  // Appended after every form-entered task, so its on-chain index is data.tasks.length. Defaults to
  // the 'is_human' preset since the host never configured one for a task they didn't add.
  if (autoHumanityTask) {
    saves.push(
      taskSave(data.tasks.length, 'HUMANITY_VERIFICATION', 'The required verified-human task', {
        metadata: { humanityPreset: ['is_human'] },
      }),
    )
  }
  return saves
}

/** What a task is checked against (Discord/Telegram/Humanity/payment/X). Null when it has nothing. */
function taskSettings(task: CampaignFormValues['tasks'][number]): Record<string, unknown> | null {
  switch (task.type) {
    case 'JOIN_DISCORD':
      if (!task.discordInviteLink) return null
      return {
        // Canonical https link (validated on Continue; the API checks it again).
        discordInviteLink: normalizeDiscordInvite(task.discordInviteLink) ?? task.discordInviteLink,
        discordServerId: task.verificationData,
      }
    case 'JOIN_TELEGRAM':
      if (!task.telegramInviteLink) return null
      return {
        telegramChatId: task.verificationData,
        telegramInviteLink: normalizeTelegramInvite(task.telegramInviteLink) ?? task.telegramInviteLink,
      }
    case 'HUMANITY_VERIFICATION':
      return { metadata: { humanityPreset: task.humanityPreset?.length ? task.humanityPreset : ['is_human'] } }
    // X task fields (#45). Normalised here; re-validated wherever they're used (intent links,
    // proof-by-post).
    case 'SOCIAL_FOLLOW':
      return { metadata: { xHandle: normalizeXHandle(task.xHandle) } }
    case 'SOCIAL_POST':
      return { metadata: { xRequiredText: normalizeRequiredText(task.xRequiredText) } }
    case 'SOCIAL_LIKE':
    case 'RETWEET': {
      const post = parseXPostUrl(task.xPostUrl)
      return { metadata: { xPostId: post?.id ?? null, xPostUrl: post?.url ?? null } }
    }
    case 'ONCHAIN_TX':
      if (!task.paymentRequired) return null
      return {
        metadata: {
          paymentRequired: true,
          paymentRecipient: task.paymentRecipient,
          // Always the deployment chain (never a form value), so a Sepolia
          // app can't save a mainnet payment task.
          chainId: DEPLOYMENT_CHAIN.id,
          network: DEPLOYMENT_CHAIN.network,
          tokenAddress: task.tokenAddress || null,
          tokenSymbol: task.tokenSymbol,
          amount: task.amount,
          amountDisplay: task.amountDisplay,
        },
      }
    default:
      return null
  }
}

/** Send each save in turn. Resolves to the ones that didn't go through, each with the reason. */
export async function sendSaves(saves: CampaignSave[], fetchImpl: typeof fetch = fetch): Promise<UnsavedPart[]> {
  const unsaved: UnsavedPart[] = []
  for (const save of saves) {
    const reason = await sendSave(save, fetchImpl)
    if (reason) unsaved.push({ ...save, reason })
  }
  return unsaved
}

/** Null once it's saved, otherwise a plain reason to show the host. */
async function sendSave({ url, body }: CampaignSave, fetchImpl: typeof fetch): Promise<string | null> {
  let res: Response
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    })
  } catch {
    return 'We couldn’t reach DappDrop. Check your connection, then try again.'
  }
  if (res.ok) return null
  if (res.status === 401) return 'Your sign-in has expired. Try again to sign in.'
  const error = await res.json().then((b) => b?.error, () => null)
  // A 500 has no reason worth repeating; 503 is ours to explain (the network couldn't be read).
  if (typeof error === 'string' && (res.status < 500 || res.status === 503)) return error
  return 'Something went wrong on our side. Try again in a moment.'
}
