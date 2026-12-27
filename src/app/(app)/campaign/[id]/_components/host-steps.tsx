'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import type { Campaign } from '@/lib/types'
import type { CampaignStatusInfo } from '@/lib/campaign-status'
import { cancelOutcome, rewardLock } from '@/lib/reward-lock'
import { leftovers } from '@/lib/take-back'
import { hasEndTimePassed, EXPIRED_OPEN_WARNING } from '@/lib/campaign-timing'
import { claims } from '@/config/claims'
import { cancelCampaignOnChain, getCloseOptions, mapContractRevertToMessage, openCampaign } from '@/lib/web3-service'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import { Button } from '@/components/app/button'
import { ConfirmDialog } from '@/components/app/confirm-dialog'
import { Panel } from '@/components/app/panel'
import { SectionHeader } from '@/components/app/page-header'
import { CANCEL_DONE, CANCEL_OFFER, CLOSE_GUARD_REASON, isTieredMode, type HostPlan, type HostStep } from './campaign-model'
import { TakeBackPanel, factsOf, type TakeBack } from './take-back'
import { MerkleSettlementPanel } from './merkle-settlement-panel'
import { NFTSettlementPanel } from './nft-settlement-panel'
import { CloseCampaignAction, ReportsList, useHostReports } from './dispute-reports-panel'

/** The host bar (§2.3): "You host this campaign." + the one thing that needs them, in words. */
export function HostBar({ needsYou }: { needsYou: string }) {
  return (
    <Panel tone="sunk" pad={false} className="mt-8 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-[0.9rem]" data-host-bar="">
      <p className="text-small text-ink">
        <strong className="font-semibold">You host this campaign.</strong> <span className="text-ink-2">{needsYou}</span>
      </p>
      <span className="font-mono text-[0.8125rem] text-ink-2">Only you see this panel</span>
    </Panel>
  )
}

function StepRow({ step, n, action, body }: { step: HostStep; n: number; action?: ReactNode; body?: ReactNode }) {
  return (
    <li id={step.key === 'reclaim' ? 'take-back' : undefined} className={cn('cp-row cp-step', `is-${step.state}`)} aria-current={step.state === 'now' ? 'step' : undefined} data-step={step.key}>
      <span className="cp-n" aria-hidden="true">
        {String(n).padStart(2, '0')}
      </span>
      <span className="cp-what">
        {step.title}
        {step.state === 'now' && <span className="sr-only"> (the current step)</span>}
      </span>
      <span className="cp-how">{step.detail}</span>
      <span className="cp-state">
        {step.state === 'past' ? (
          <span className="cp-done">
            {step.date ? (
              <>
                <span className="sr-only">Done </span>
                {step.date}
              </>
            ) : (
              'Done'
            )}
          </span>
        ) : (
          action
        )}
      </span>
      {body && <div className="cp-body">{body}</div>}
    </li>
  )
}

/** A done step's tool, folded away (the list or the reports stay reachable after their step). */
function Fold({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="cp-details">
      <summary>
        <span className="dd-link text-small">{summary}</span>
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  )
}

/** After a cancel: only say a reward went back once it did (NFTs wait for the host). */
function cancelledLine(campaign: Campaign, takeBack: TakeBack): string {
  const left = leftovers(factsOf(takeBack.load))
  switch (cancelOutcome(campaign.settlement)) {
    case 'tokens_refunded':
      return 'Nothing left to do: the campaign was cancelled and its reward went back to you.'
    case 'nothing_locked':
      return 'Nothing left to do: the campaign was cancelled. No reward was locked.'
    case 'nfts_to_take_back':
      return left === 'none'
        ? 'Nothing left to do: the campaign was cancelled and its NFTs went back to you.'
        : left === 'some'
          ? 'The campaign was cancelled. Its NFTs are still in the contract until you take them back.'
          : 'The campaign was cancelled. Cancelling doesn’t return NFTs by itself.'
    default:
      return 'The campaign was cancelled.'
  }
}

/**
 * "Your next steps" (§2.3): the host's 7-step checklist (5 for ranked / by points) wrapping the
 * existing host panels: open · record the end · propose → check → publish the list · the 24-hour
 * review with the reports · close · take back what's left. There's no "End" button before the
 * end time (APP-08): an open campaign ends on schedule.
 */
export function HostSteps({
  campaign,
  status,
  plan,
  takeBack,
  unfinished,
  now,
  onRecordEnd,
  isRecordingEnd,
  onStatusChange,
  moreNumbers,
}: {
  campaign: Campaign
  status: CampaignStatusInfo
  plan: HostPlan & { closeBlocked: boolean }
  takeBack: TakeBack
  /** This browser has the form that is still setting it up. */
  unfinished: boolean
  now: Date
  onRecordEnd: () => void
  isRecordingEnd: boolean
  onStatusChange: () => void
  /** The deeper analytics, behind "More numbers". */
  moreNumbers?: ReactNode
}) {
  const { toast } = useToast()
  const tiered = isTieredMode(campaign.settlement?.mode)
  const nothingLocked = rewardLock(campaign.settlement) === 'none'
  const ended = campaign.status === 'Ended'
  const listPublished = ['allocations_published', 'claims_open', 'closed_claimable', 'swept'].includes(status.state)
  const reports = useHostReports(campaign.id, !tiered && ended)
  const [opening, setOpening] = useState(false)
  const [openConfirm, setOpenConfirm] = useState(false)
  const [canCancelEarly, setCanCancelEarly] = useState(false)

  // Before anyone joins, a host can cancel for an immediate refund. Ask the chain (a staticCall of
  // cancelCampaign from the host's signer), so the button only shows when it would go through.
  const cancellable = (campaign.status === 'Draft' || campaign.status === 'Open') && campaign.participants === 0
  useEffect(() => {
    if (!cancellable) return
    let cancelled = false
    getCloseOptions(campaign.id)
      .then((o) => !cancelled && setCanCancelEarly(o.canCancel))
      .catch(() => !cancelled && setCanCancelEarly(false))
    return () => {
      cancelled = true
    }
  }, [cancellable, campaign.id])

  const handleOpen = async () => {
    setOpening(true)
    try {
      if (campaign.status !== 'Draft') {
        toast({ variant: 'destructive', title: 'Already open', description: 'This campaign is already open.' })
        return
      }
      // openCampaign reports its own success / failure toasts.
      const resultId = await openCampaign(campaign.id, toast)
      if (resultId !== campaign.id) {
        window.location.href = `/campaign/${resultId}`
        return
      }
      onStatusChange()
    } catch {
      // The error toast is shown by the service.
    } finally {
      setOpening(false)
    }
  }

  const handleCancel = async () => {
    try {
      const txHash = await cancelCampaignOnChain(campaign.id)
      toast({ title: 'Campaign cancelled', description: `${CANCEL_DONE[cancelOutcome(campaign.settlement)]} Tx: ${txHash}` })
      onStatusChange()
    } catch (e) {
      toast({ variant: 'destructive', title: 'The campaign wasn’t cancelled', description: mapContractRevertToMessage(e) })
    }
  }

  if (status.state === 'cancelled') {
    return (
      <section aria-labelledby="cp-steps">
        <SectionHeader id="cp-steps" title="Your next steps" />
        <div id="take-back" className="grid gap-4 border-b border-rule py-5">
          <p className="text-small text-ink-2">{cancelledLine(campaign, takeBack)}</p>
          {takeBack.load !== null && <TakeBackPanel takeBack={takeBack} now={now} />}
        </div>
      </section>
    )
  }

  const settlement = campaign.settlement?.mode === 'NFT' ? <NFTSettlementPanel campaign={campaign} /> : <MerkleSettlementPanel campaign={campaign} />
  // The chain itself rejects this close (OUT-C03, `SettlementNotPublished`, contracts PR #26);
  // hostPlan mirrors that guard from the settlement facts, and `claims.hostCloseGuarded` (true
  // for the redeployed contracts) keeps the UI claim in step with the deployment.
  const closeBlocked = claims.hostCloseGuarded && plan.closeBlocked

  const cancelEarly = (why: string) =>
    cancellable && canCancelEarly ? (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-small text-ink-2">{why}</p>
        <ConfirmDialog
          trigger={
            <Button size="sm" variant="secondary">
              Cancel campaign
            </Button>
          }
          title="Cancel this campaign?"
          body={`${CANCEL_OFFER[cancelOutcome(campaign.settlement)]} You can’t undo this or reopen the campaign.`}
          confirmLabel="Cancel campaign"
          cancelLabel="Not now"
          destructive
          onConfirm={handleCancel}
        />
      </div>
    ) : undefined

  const render = (step: HostStep): { action?: ReactNode; body?: ReactNode } => {
    switch (step.key) {
      case 'opened':
        if (step.state !== 'now') return {}
        if (campaign.status === 'Draft' && unfinished)
          return {
            action: (
              <Button asChild size="sm">
                <Link href="/create-campaign" prefetch={false}>
                  Continue setup
                </Link>
              </Button>
            ),
            body: cancelEarly('Changed your mind? You can cancel until someone joins.'),
          }
        if (nothingLocked)
          return {
            action: (
              <Button asChild size="sm" variant="secondary">
                <Link href="/create-campaign" prefetch={false}>
                  Start a new campaign
                </Link>
              </Button>
            ),
            body: cancelEarly('You can cancel this one, so it no longer waits on your dashboard.'),
          }
        return {
          action: (
            <Button size="sm" onClick={() => setOpenConfirm(true)} loading={opening}>
              {opening ? 'Opening…' : 'Open campaign'}
            </Button>
          ),
          body: cancelEarly('Changed your mind? You can cancel until someone joins.'),
        }
      case 'ended':
        if (status.state === 'ended_unrecorded')
          return {
            action: (
              <Button size="sm" onClick={onRecordEnd} loading={isRecordingEnd}>
                {isRecordingEnd ? 'Recording…' : 'Record the end'}
              </Button>
            ),
          }
        if (campaign.status === 'Open') return { body: cancelEarly('Nobody has joined yet, so you can still cancel.') }
        return {}
      case 'list':
        if (campaign.status !== 'Ended' && campaign.status !== 'Closed') return {}
        return { body: step.state === 'now' ? settlement : <Fold summary="Check or correct the list">{settlement}</Fold> }
      case 'review':
        if (!ended || !listPublished) return {}
        return {
          body:
            step.state === 'now' ? (
              <ReportsList campaignId={campaign.id} data={reports} />
            ) : (
              <Fold summary={reports.openCount > 0 ? `Reports on the list (${reports.openCount} open)` : 'Reports on the list'}>
                <ReportsList campaignId={campaign.id} data={reports} />
              </Fold>
            ),
        }
      case 'close':
        if (!ended) return {}
        return {
          action: (
            <CloseCampaignAction
              campaign={campaign}
              openReports={reports.openCount}
              primary={step.state === 'now'}
              blockedReason={closeBlocked ? CLOSE_GUARD_REASON : undefined}
              onStatusChange={onStatusChange}
            />
          ),
        }
      case 'reclaim':
        // Nothing to show when it's all claimed (the step says so) or before the close.
        if (!takeBack.outcome && (takeBack.load === null || leftovers(factsOf(takeBack.load)) === 'none')) return {}
        return { body: <TakeBackPanel takeBack={takeBack} now={now} /> }
      default:
        return {}
    }
  }

  return (
    <section aria-labelledby="cp-steps">
      <SectionHeader id="cp-steps" title="Your next steps" note={plan.currentIndex ? `Step ${plan.currentIndex} of ${plan.steps.length}` : 'All done'} />
      <ol className="cp-rows">
        {plan.steps.map((step, i) => {
          const { action, body } = render(step)
          return <StepRow key={step.key} step={step} n={i + 1} action={action} body={body} />
        })}
      </ol>

      {moreNumbers && (
        <details className="cp-details mt-6">
          <summary>
            <span className="dd-link text-small">More numbers</span>
          </summary>
          {/* minmax(0,1fr): the analytics table scrolls inside its own wrapper instead of widening
              the page on a phone (#45 added a column to it). */}
          <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-6">{moreNumbers}</div>
        </details>
      )}

      <ConfirmDialog
        open={openConfirm}
        onOpenChange={setOpenConfirm}
        title="Open this campaign?"
        body={
          <>
            <p>Participants can join straight away. You can’t move the end time later.</p>
            {/* openCampaign has no on-chain timing check, so an expired draft opens fine and is
                immediately endable by anyone. Say so before the host signs. */}
            {hasEndTimePassed(campaign.endDate) && (
              <p className="font-semibold text-ink">
                <span aria-hidden="true" className="mr-1.5 font-mono text-signal">
                  !
                </span>
                {EXPIRED_OPEN_WARNING}
              </p>
            )}
          </>
        }
        confirmLabel="Open campaign"
        onConfirm={handleOpen}
      />
    </section>
  )
}
