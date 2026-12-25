/**
 * The decisions behind recording a finished task, with no chain, database or `server-only`
 * import so they can be unit-tested (attestation-rules.test.ts). signer.ts does the work.
 */

/** On-chain `CampaignStorage.CampaignStatus`. */
enum CampaignStatus {
  Draft = 0,
  Open = 1,
  Ended = 2,
  Closed = 3,
  Cancelled = 4,
}

/**
 * Why a campaign's tasks can't be completed right now, or null while it is running: Open
 * on-chain, started, and not past its end time (the same boundaries as campaign-status.ts).
 * Times are unix seconds.
 */
export function campaignNotRunningReason(
  campaign: { status: number; startTime: number; endTime: number },
  now: number,
): string | null {
  if (campaign.status === CampaignStatus.Draft) return 'The host hasn’t opened this campaign yet.'
  if (campaign.status === CampaignStatus.Cancelled) return 'This campaign was cancelled, so its tasks are closed.'
  if (campaign.status !== CampaignStatus.Open || now >= campaign.endTime) {
    return 'This campaign has ended, so its tasks can no longer be completed.'
  }
  if (now < campaign.startTime) return 'This campaign hasn’t started yet, so its tasks aren’t open.'
  return null
}
