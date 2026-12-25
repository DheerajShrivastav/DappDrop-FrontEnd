'use client'

import { useState, type ReactNode } from 'react'
import { shortDateTime, ROOT_DISPUTE_WINDOW_MS } from '@/lib/campaign-status'
import { Button } from '@/components/app/button'
import { ConfirmDialog } from '@/components/app/confirm-dialog'
import { Skeleton } from '@/components/app/states'
import { plural, shortAddress } from '@/components/app/format'

export type ListReviewRow = { key: string; wallet: string; cells: ReactNode[] }

/** Why no list was made, from the propose routes: the participants couldn't all be read, or nobody
 * qualified (then the host can choose an empty list, in a separate step). */
export type ListProblem = { kind: 'incomplete' | 'nobody_finished' | 'nobody_verified'; message: string; unverified: string[] }

export function listProblem(data: { error?: string; code?: string; reason?: string; unverified?: string[] }): ListProblem | null {
  if (!data.error) return null
  if (data.code === 'INCOMPLETE') return { kind: 'incomplete', message: data.error, unverified: [] }
  if (data.code === 'NOBODY_QUALIFIED')
    return { kind: data.reason === 'nobody_verified' ? 'nobody_verified' : 'nobody_finished', message: data.error, unverified: data.unverified ?? [] }
  return null
}

const Bang = () => (
  <span aria-hidden="true" className="mr-1.5 font-mono font-semibold text-signal">
    !
  </span>
)

function WalletList({ wallets }: { wallets: string[] }) {
  return (
    <ul className="grid max-h-40 gap-1 overflow-auto font-mono text-[0.8125rem] text-ink-2" tabIndex={0} aria-label="Wallets not verified as human">
      {wallets.map((w) => (
        <li key={w} title={w}>
          {shortAddress(w)}
        </li>
      ))}
    </ul>
  )
}

/**
 * The host's propose → check → publish flow for a reward list (FR-M3), shared by the ERC20 and
 * NFT settlement panels (each keeps its own data and transactions). Shown inline in "Your next
 * steps": the list's state in words, a summary, the table, wallets left off by the humanity
 * check, then [Propose the list] / [Publish the list]. Publishing a different list than the live
 * one asks first: the 24 hours restart for everyone. When nobody qualified, the host is told why
 * and can confirm a list nobody is on, which they then publish like any other.
 */
export function ListReview({
  isLoading,
  allocation,
  summary,
  columns,
  rows,
  excluded,
  alreadyPaid = 0,
  outdated = false,
  problem,
  isClosed,
  isProposing,
  isPublishing,
  onPropose,
  onProposeEmpty,
  onPublish,
  republishOpen,
  onRepublishOpenChange,
  onConfirmRepublish,
}: {
  isLoading: boolean
  allocation: { version: number; status: 'PROPOSED' | 'PUBLISHED' | 'SUPERSEDED'; publishedAt: string | null } | null
  summary?: string
  columns: string[]
  rows: ListReviewRow[]
  excluded?: string[]
  /** Wallets that claimed from an earlier list and are left alone by this one. */
  alreadyPaid?: number
  /** Someone claimed from the live list after this one was proposed: it must be proposed again. */
  outdated?: boolean
  problem?: ListProblem | null
  isClosed: boolean
  isProposing: boolean
  isPublishing: boolean
  onPropose: () => void
  onProposeEmpty: () => void
  onPublish: () => void
  republishOpen: boolean
  onRepublishOpenChange: (open: boolean) => void
  onConfirmRepublish: () => void
}) {
  const [emptyOpen, setEmptyOpen] = useState(false)

  if (isLoading) {
    return (
      <div className="grid gap-3" aria-busy="true">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-11 w-40 rounded-full" />
      </div>
    )
  }

  const claimsOpen = allocation?.publishedAt ? new Date(new Date(allocation.publishedAt).getTime() + ROOT_DISPUTE_WINDOW_MS) : null

  const isEmpty = !!allocation && rows.length === 0
  const nobody = problem?.kind === 'nobody_finished' || problem?.kind === 'nobody_verified'
  const canPublish = allocation?.status === 'PROPOSED' && !outdated && !nobody

  return (
    <div className="grid gap-4" data-list-review>
      {problem && !isClosed && (
        <div className="grid gap-2 rounded-[10px] border border-rule bg-sunk p-4" role="status" data-list-problem={problem.kind}>
          <p className="text-small text-ink">
            <Bang />
            {problem.message}
          </p>
          {problem.kind === 'nobody_verified' && (
            <>
              <p className="text-small text-ink-2">Ask them to finish the human check, then propose the list again. That way the people who did the work get paid.</p>
              <WalletList wallets={problem.unverified} />
            </>
          )}
          {nobody && (
            <p className="text-small text-ink-2">
              {problem.kind === 'nobody_verified' ? 'If you don’t want to wait, you' : 'You'} can publish an empty list instead. Nobody is paid. You then close the
              campaign, and 30 days later you can take back what’s left of the reward.
            </p>
          )}
        </div>
      )}
      {allocation?.status === 'PUBLISHED' && (
        <p className="text-small text-ink">
          <span aria-hidden="true" className="mr-1.5 font-mono text-signal">
            ✓
          </span>
          Version {allocation.version} is published.{' '}
          {isEmpty
            ? isClosed
              ? 'Nobody is on it, so there’s nothing to claim.'
              : 'Nobody is on it, so there’s nothing to claim. Close the campaign next. 30 days after that, you can take back what’s left of the reward.'
            : claimsOpen ? `Claims open ${shortDateTime(claimsOpen)}.` : 'Claims open once the 24-hour review is over.'}
        </p>
      )}
      {allocation?.status === 'PROPOSED' && (
        <p className="text-small text-ink">
          <Bang />
          Version {allocation.version} is proposed, not published.{' '}
          {isEmpty ? 'Nobody is on it: once you publish it, nobody is paid.' : 'Nothing on it is claimable until you publish it.'}
        </p>
      )}
      {allocation?.status === 'PROPOSED' && outdated && !isClosed && (
        <p className="text-small text-ink" role="status">
          <Bang />
          Someone claimed from the earlier list after you proposed this one. Propose it again so it only shares what’s left.
        </p>
      )}
      {alreadyPaid > 0 && (
        <p className="text-small text-ink-2">
          {plural(alreadyPaid, 'wallet')} already claimed from an earlier list. {alreadyPaid === 1 ? 'It keeps what it got and isn’t' : 'They keep what they got and aren’t'} on this
          one.
        </p>
      )}

      {allocation ? (
        <>
          {summary && !isEmpty && <p className="text-[0.8125rem] text-ink-2">{summary}</p>}
          {!isEmpty && (
            <div className="cp-scroll" tabIndex={0} role="region" aria-label="The proposed reward list">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-rule">
                    {columns.map((c, i) => (
                      <th key={c} scope="col" className={i === columns.length - 1 ? 'px-4 py-2 text-right' : 'px-4 py-2'}>
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className="border-b border-rule font-mono text-[0.8125rem] last:border-0">
                      <td className="px-4 py-2" title={r.wallet}>
                        {shortAddress(r.wallet)}
                      </td>
                      {r.cells.map((c, i) => (
                        <td key={i} className={i === r.cells.length - 1 ? 'px-4 py-2 text-right' : 'px-4 py-2'}>
                          {c}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {excluded && excluded.length > 0 && (
            <div className="grid gap-2 rounded-[10px] border border-rule bg-sunk p-4">
              <p className="text-small text-ink">
                <Bang />
                {plural(excluded.length, 'wallet')} left off by the humanity check: they finished every required task but aren’t verified as human, and this campaign
                requires it. Check that’s what you want before publishing.
              </p>
              <WalletList wallets={excluded} />
            </div>
          )}
        </>
      ) : (
        !problem && <p className="text-small text-ink-2">No list proposed yet.</p>
      )}

      {isClosed ? (
        <p className="text-small text-ink-2">
          The campaign is closed, so the list is frozen.{!isEmpty && ' Participants can still claim until the 30 days are over.'}
        </p>
      ) : (
        <div className="flex flex-wrap gap-3">
          <Button variant={problem ? (problem.kind === 'nobody_finished' ? 'secondary' : 'primary') : allocation && !outdated ? 'secondary' : 'primary'} size="sm" onClick={onPropose} loading={isProposing}>
            {isProposing ? 'Proposing…' : problem?.kind === 'incomplete' ? 'Try again' : allocation || problem ? 'Propose it again' : 'Propose the list'}
          </Button>
          {nobody && (
            <Button variant={problem.kind === 'nobody_finished' ? 'primary' : 'secondary'} size="sm" onClick={() => setEmptyOpen(true)} disabled={isProposing}>
              Use an empty list
            </Button>
          )}
          {canPublish && (
            <Button size="sm" onClick={onPublish} loading={isPublishing}>
              {isPublishing ? 'Publishing…' : isEmpty ? 'Publish the empty list' : 'Publish the list'}
            </Button>
          )}
        </div>
      )}

      <ConfirmDialog
        open={emptyOpen}
        onOpenChange={setEmptyOpen}
        title="Pay nobody?"
        body="This makes a list with nobody on it, so nobody can claim this reward. You still have to publish it. After that you can close the campaign, and take back what’s left of the reward 30 days later."
        confirmLabel="Make the empty list"
        onConfirm={onProposeEmpty}
      />
      <ConfirmDialog
        open={republishOpen}
        onOpenChange={onRepublishOpenChange}
        title="Publish a corrected list?"
        body="Publishing a different list restarts the 24-hour review for everyone. All claims wait another 24 hours, including wallets whose reward didn’t change."
        confirmLabel="Publish the corrected list"
        onConfirm={onConfirmRepublish}
      />
    </div>
  )
}
