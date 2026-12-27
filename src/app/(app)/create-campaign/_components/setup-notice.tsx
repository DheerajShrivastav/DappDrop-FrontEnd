'use client'

import Link from 'next/link'
import { Button } from '@/components/app'
import { network } from '@/config/landing'
import { StartOver, when } from './draft-notice'
import { stepName, type Setup, type SetupStep } from './setup-progress'
import { Notice } from './wizard-ui'

/** `ok`: the setup can go on. Otherwise nothing may be sent yet. */
export type SetupState = 'ok' | 'checking' | 'unreadable' | 'confirming' | 'unsure' | 'ended'

/** Why “Finish setup” can't be clicked. */
export const SETUP_WAIT: Record<Exclude<SetupState, 'ok'>, string> = {
  checking: 'Checking what’s done…',
  unreadable: 'Check the campaign again first.',
  confirming: 'Your last transaction isn’t confirmed yet.',
  unsure: 'Answer the question at the top first.',
  ended: 'The campaign’s end time has passed.',
}

/** The step that may or may not have been sent, and what sending it twice does. */
const unsure = (step: SetupStep | undefined): { what: string; twice: string } => {
  if (step === 'create') return { what: 'your campaign was created', twice: 'creates a second campaign' }
  if (step === 'tasks') return { what: 'the tasks were added', twice: 'adds them twice' }
  if (step === 'fund') return { what: 'your payment went through', twice: 'pays twice' }
  return { what: 'your NFTs were deposited', twice: 'may deposit more of them' }
}

/** Above the form, while a campaign that was started isn't fully set up: how far it is, and what the host can do. */
export function SetupNotice({
  setup,
  state,
  next,
  onCheckAgain,
  onNotSent,
  onStartOver,
}: {
  setup: Setup
  state: SetupState
  next: SetupStep | undefined
  onCheckAgain: () => void
  onNotSent: () => void
  onStartOver: () => void
}) {
  const { campaignId, sending } = setup
  const campaign = campaignId ? `Campaign #${campaignId}` : 'Your campaign'
  const checkAgain = (
    <Button size="sm" onClick={onCheckAgain}>
      Check again
    </Button>
  )
  const startOver = (
    <StartOver
      body={`The form is deleted from this browser.${campaignId ? ` ${campaign} stays on the blockchain as a draft; you can cancel it on its page.` : ''} You can’t undo this.`}
      onStartOver={onStartOver}
    />
  )
  switch (state) {
    case 'checking':
      return (
        <Notice live title={`Checking how far ${campaignId ? `campaign #${campaignId}` : 'your campaign'} is…`} className="mt-8">
          <p>We’re asking the blockchain, so nothing is sent twice.</p>
        </Notice>
      )
    case 'unreadable':
      return (
        <Notice tone="attention" live title="We couldn’t check your campaign on the blockchain" className="mt-8">
          <p>Nothing was sent. Check your connection, then try again.</p>
          <div className="mt-3">{checkAgain}</div>
        </Notice>
      )
    case 'confirming':
      return (
        <Notice tone="attention" live title="Your last transaction is still being confirmed" className="mt-8">
          <p>
            Don’t send it again. This page checks every few seconds.{' '}
            {sending?.hash && (
              <a className="dd-link" href={`${network.explorer}/tx/${sending.hash}`} target="_blank" rel="noopener noreferrer">
                See the transaction
              </a>
            )}
          </p>
        </Notice>
      )
    case 'unsure': {
      const { what, twice } = unsure(sending?.step)
      return (
        <Notice tone="attention" live title={`We can’t tell if ${what}`} className="mt-8">
          <p>
            Look at the activity in your wallet. If the request is still open there, reject it first. Sending it again when it did go through {twice}.
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            {checkAgain}
            <Button size="sm" variant="secondary" onClick={onNotSent}>
              I didn’t confirm it
            </Button>
          </div>
        </Notice>
      )
    }
    case 'ended':
      return (
        <Notice tone="attention" live title={`${campaign}’s end time has passed`} className="mt-8">
          <p>It ended {when(new Date(setup.endTime * 1000))}, before it was opened. Cancel it on its page, then come back here: what you filled in is kept for a new one.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Button asChild size="sm">
              <Link href={`/campaign/${campaignId}`} prefetch={false}>
                Go to campaign #{campaignId}
              </Link>
            </Button>
            {startOver}
          </div>
        </Notice>
      )
    default:
      return (
        <Notice live title={`${campaign} isn’t finished`} className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>Next: {stepName(next)}. “Finish setup” carries on from there; what’s done isn’t sent again.</p>
            {startOver}
          </div>
        </Notice>
      )
  }
}
