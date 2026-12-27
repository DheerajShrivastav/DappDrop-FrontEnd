'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Campaign, UserTask, Task as TaskType } from '@/lib/types'
import { getCampaignStatus } from '@/lib/campaign-status'
import { NO_REWARD_LOCKED, rewardLock } from '@/lib/reward-lock'
import { Button } from '@/components/app/button'
import { Panel } from '@/components/app/panel'
import { PageContainer } from '@/components/app/page-header'
import { CampaignHeader } from './campaign-header'
import { LifecycleRibbon } from './lifecycle-ribbon'
import { ClaimSection } from './claim-section'
import { TaskList } from './task-list'
import { RewardListSection } from './reward-list-section'
import { TieredLeaderboard } from './tiered-leaderboard'
import { ReportConcernDialog } from './report-concern-dialog'
import { CampaignFacts, HostRail } from './campaign-rail'
import { useUnfinishedCampaign } from '@/lib/unfinished-campaign'
import { HostBar, HostSteps } from './host-steps'
import { hostPlan, isTieredMode } from './campaign-model'
import { factsOf, useTakeBack, type TakeBackLoad } from './take-back'
import { leftovers } from '@/lib/take-back'

export type CampaignViewProps = {
  campaign: Campaign
  /** Pin the clock (dev fixtures); live pages tick every 30 s so the 24 h / 30 d windows roll over. */
  now?: Date
  address: string | null
  isConnected: boolean
  /** The connected wallet hosts THIS campaign. */
  isHost: boolean
  userTasks: UserTask[]
  taskErrors: Record<string, string>
  taskNotes?: Record<string, string>
  isJoined: boolean
  onConnect: () => void
  onStartTask: (taskId: string, type: TaskType['type']) => void
  onCheckAgain: (taskId: string, type: TaskType['type']) => void
  onRecordEnd: () => void
  isRecordingEnd: boolean
  onCopyLink: () => void
  onRefresh: () => void
  isRefreshing: boolean
  onStatusChange: () => void
  /** Host analytics behind "More numbers". */
  moreNumbers?: ReactNode
  /** Fixture pages: an "Example" chip, and a pre-built claim panel for wallet-only states. */
  extraChips?: ReactNode
  claimOverride?: ReactNode
  /** Fixture pages: what the contract still holds, instead of asking the chain. */
  takeBackOverride?: TakeBackLoad
}

/** In place of the claim panel when the campaign opened with nothing in the contract. */
function NoRewardPanel() {
  return (
    <Panel tone="sunk" eyebrow="The reward" data-no-reward="">
      <p className="text-body font-semibold text-ink">{NO_REWARD_LOCKED}</p>
      <p className="mt-1 max-w-[60ch] text-small text-ink-2">The host hasn’t locked a reward in the contract for this campaign, so there’s nothing to claim.</p>
    </Panel>
  )
}

/**
 * The campaign page body (app-design §2.2 participant, §2.3 host), shared by the live page and the
 * dev fixtures. Participant order: header → ribbon → claim panel (when relevant) → tasks → the
 * reward list; the rail holds the facts. Host order: header → ribbon → host bar → "Your next
 * steps"; the rail holds participation. A host can switch to the participant view and back.
 */
export function CampaignView(p: CampaignViewProps) {
  const { campaign } = p
  const [tick, setTick] = useState(() => p.now ?? new Date())
  const [asParticipant, setAsParticipant] = useState(false)

  useEffect(() => {
    if (p.now) return
    const t = setInterval(() => setTick(new Date()), 30_000)
    return () => clearInterval(t)
  }, [p.now])

  const now = p.now ?? tick
  const status = getCampaignStatus(campaign, now)
  const hostView = p.isHost && !asParticipant
  const tiered = isTieredMode(campaign.settlement?.mode)
  // Opened with nothing in the contract: there is no list and no claim to show.
  const nothingLocked = rewardLock(campaign.settlement) === 'none' && status.state !== 'draft' && status.state !== 'cancelled'
  const takeBack = useTakeBack(campaign, hostView, p.onStatusChange, p.takeBackOverride)
  const unfinished = useUnfinishedCampaign(p.isHost ? p.address : null) === campaign.id
  const plan = hostPlan(campaign, status, { left: leftovers(factsOf(takeBack.load)), unfinished, now })
  const report = <ReportConcernDialog campaignId={campaign.id} isConnected={p.isConnected} />

  // The dashboard links to #take-back; the host view only exists once the wallet has connected.
  const scrolled = useRef(false)
  useEffect(() => {
    if (!hostView || scrolled.current || window.location.hash !== '#take-back') return
    scrolled.current = true
    document.getElementById('take-back')?.scrollIntoView({ block: 'center' })
  }, [hostView])

  const hostToggle = p.isHost ? (
    <button type="button" className="dd-link inline-flex min-h-11 cursor-pointer items-center bg-transparent p-0 font-sans text-small" onClick={() => setAsParticipant((v) => !v)}>
      {hostView ? 'View as a participant' : 'Back to your host view'}
    </button>
  ) : undefined

  // "Record the end": any connected wallet, once the end time has passed (permissionless).
  const recordEnd =
    status.state === 'ended_unrecorded' && p.isConnected && !hostView ? (
      <Button size="sm" variant="secondary" onClick={p.onRecordEnd} loading={p.isRecordingEnd}>
        {p.isRecordingEnd ? 'Recording…' : 'Record the end'}
      </Button>
    ) : undefined

  return (
    <PageContainer className="cp pt-4 md:pt-6">
      <CampaignHeader campaign={campaign} status={status} hostView={hostView} extraChips={p.extraChips} hostToggle={hostToggle} />
      <LifecycleRibbon campaign={campaign} status={status} action={recordEnd} />

      {hostView ? (
        <>
          <HostBar needsYou={plan.needsYou} />
          <div className="cp-grid">
            <div className="cp-main">
              <HostSteps
                campaign={campaign}
                status={status}
                plan={plan}
                takeBack={takeBack}
                unfinished={unfinished}
                now={now}
                onRecordEnd={p.onRecordEnd}
                isRecordingEnd={p.isRecordingEnd}
                onStatusChange={p.onStatusChange}
                moreNumbers={p.moreNumbers}
              />
            </div>
            <aside className="cp-rail" aria-label="Campaign numbers">
              <HostRail campaign={campaign} status={status} />
              <Button variant="secondary" size="sm" block onClick={p.onCopyLink}>
                Copy campaign link
              </Button>
            </aside>
          </div>
        </>
      ) : (
        <div className="cp-grid">
          <div className="cp-main">
            {p.claimOverride ??
              (nothingLocked ? (
                <NoRewardPanel />
              ) : (
                <ClaimSection
                  campaign={campaign}
                  status={status}
                  address={p.address}
                  isConnected={p.isConnected}
                  isJoined={p.isJoined}
                  userTasks={p.userTasks}
                  onConnect={p.onConnect}
                  report={report}
                />
              ))}
            <TaskList
              campaign={campaign}
              status={status}
              userTasks={p.userTasks}
              taskErrors={p.taskErrors}
              taskNotes={p.taskNotes}
              isConnected={p.isConnected}
              isJoined={p.isJoined}
              onConnect={p.onConnect}
              onStart={p.onStartTask}
              onCheckAgain={p.onCheckAgain}
            />
            {nothingLocked ? null : tiered ? <TieredLeaderboard campaign={campaign} /> : <RewardListSection campaign={campaign} status={status} report={report} />}
          </div>
          <aside className="cp-rail" aria-label="Campaign facts">
            <CampaignFacts campaign={campaign} status={status} onCopyLink={p.onCopyLink} onRefresh={p.onRefresh} isRefreshing={p.isRefreshing} />
          </aside>
        </div>
      )}
    </PageContainer>
  )
}
