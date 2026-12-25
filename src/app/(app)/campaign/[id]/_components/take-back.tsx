'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Campaign } from '@/lib/types'
import { formatAllocationAmount } from '@/lib/allocation-format'
import { shortDateTime } from '@/lib/campaign-status'
import { describeContractError } from '@/lib/contract-errors'
import { cancelOutcome, rewardLock } from '@/lib/reward-lock'
import { leftovers, nftsLabel, nftsOutcome, takeBackBatches, takeBackGate, type TakeBackFacts } from '@/lib/take-back'
import { getTakeBackFacts, mapContractRevertToMessage, takeBackERC20, takeBackNFTs } from '@/lib/web3-service'
import { network } from '@/config/landing'
import { useToast } from '@/hooks/use-toast'
import { Button } from '@/components/app/button'
import { amountText, splitAmount } from './reward-panel'

/** The chain's answer about what's left; null when there is nothing to ask (not closed, or refunded). */
export type TakeBackLoad = TakeBackFacts | 'loading' | 'error' | null

export type TakeBack = {
  load: TakeBackLoad
  /** What came back in this visit, with its transactions. */
  outcome: { text: string; txHashes: string[] } | null
  busy: 'tokens' | 'nfts' | null
  reload: () => void
  takeTokens: () => void
  takeNFTs: () => void
}

export const factsOf = (load: TakeBackLoad): TakeBackFacts | null => (load && typeof load === 'object' ? load : null)

function tokenLabel(raw: bigint, t: NonNullable<TakeBackFacts['tokens']>): string {
  if (t.decimals === null) return 'the tokens'
  return amountText(splitAmount(formatAllocationAmount(raw.toString(), t.decimals, t.symbol ?? 'tokens')))
}

/**
 * What the contract still holds for a closed or cancelled campaign, and the two ways to take it
 * back. Loaded only for the host. `fixed` replaces the chain read on the dev fixture pages.
 */
export function useTakeBack(campaign: Campaign, enabled: boolean, onDone: () => void, fixed?: TakeBackLoad): TakeBack {
  const { toast } = useToast()
  const s = campaign.settlement
  // Tokens are refunded by the cancel itself and swept once: only ask when something can be left.
  const applies =
    enabled &&
    rewardLock(s) !== 'none' &&
    ((campaign.status === 'Closed' && !(s?.erc20Swept && !s.nftModule)) || (campaign.status === 'Cancelled' && cancelOutcome(s) !== 'tokens_refunded'))
  const [load, setLoad] = useState<TakeBackLoad>(null)
  const [outcome, setOutcome] = useState<TakeBack['outcome']>(null)
  const [busy, setBusy] = useState<TakeBack['busy']>(null)
  const latest = useRef(0)

  const reload = useCallback(() => {
    const run = ++latest.current
    setLoad('loading')
    getTakeBackFacts(campaign.id)
      .then((f) => run === latest.current && setLoad(f))
      .catch((e) => {
        console.warn(`Could not read what's left of campaign ${campaign.id}:`, e)
        if (run === latest.current) setLoad('error')
      })
  }, [campaign.id])

  useEffect(() => {
    if (fixed !== undefined) return
    if (applies) reload()
    else {
      latest.current++
      setLoad(null)
    }
  }, [applies, campaign.status, fixed, reload])

  const failed = (e: unknown) => toast({ variant: 'destructive', title: 'Nothing came back', description: mapContractRevertToMessage(e) })

  const takeTokens = async () => {
    const tokens = factsOf(load)?.tokens
    if (!tokens) return
    setBusy('tokens')
    try {
      const { txHash, amount } = await takeBackERC20(campaign.id)
      const label = tokenLabel(amount, tokens)
      setOutcome({ text: `${label[0].toUpperCase()}${label.slice(1)} came back to your wallet.`, txHashes: [txHash] })
      setLoad((l) => (factsOf(l) ? { ...factsOf(l)!, tokens: { ...tokens, left: BigInt(0) } } : l))
      onDone()
    } catch (e) {
      failed(e)
    } finally {
      setBusy(null)
    }
  }

  const takeNFTs = async () => {
    setBusy('nfts')
    try {
      const r = await takeBackNFTs(campaign.id)
      if (r.returned.length === 0 && r.error) {
        failed(r.error)
        return
      }
      const cancelled = r.error && describeContractError(r.error).kind === 'rejected'
      const reason = cancelled ? 'You cancelled the rest in your wallet.' : r.error ? mapContractRevertToMessage(r.error) : undefined
      setOutcome({ text: nftsOutcome(r, reason), txHashes: r.txHashes })
      setLoad((l) => {
        const f = factsOf(l)
        return f?.nfts ? { ...f, nfts: { ...f.nfts, items: r.left } } : l
      })
      onDone()
    } catch (e) {
      failed(e)
    } finally {
      setBusy(null)
    }
  }

  return { load: fixed !== undefined ? fixed : load, outcome, busy, reload, takeTokens, takeNFTs }
}

/** The buttons, the date before they work, and what came back. */
export function TakeBackPanel({ takeBack, now }: { takeBack: TakeBack; now: Date }) {
  const { load, outcome, busy } = takeBack
  const facts = factsOf(load)
  const reasonFor = (kind: 'tokens' | 'nfts') => {
    const gate = facts ? takeBackGate(facts, kind, now) : null
    if (!gate || gate.state === 'open') return null
    return gate.state === 'waiting' ? `From ${shortDateTime(gate.from)}` : 'Not available yet'
  }
  const tokensWait = reasonFor('tokens')
  const nftsWait = reasonFor('nfts')
  const nfts = facts?.nfts
  const transactions = nfts ? takeBackBatches(nfts.items).length : 0

  return (
    <div className="grid justify-items-start gap-3" data-take-back="">
      <div role="status" className="empty:-mb-3">
        {outcome && (
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-small text-ink">
            <span>{outcome.text}</span>
            {network.explorer &&
              outcome.txHashes.map((h, i) => (
                <a key={h} className="dd-link" href={`${network.explorer}/tx/${h}`} target="_blank" rel="noopener noreferrer">
                  {outcome.txHashes.length === 1 ? 'View the transaction' : `Transaction ${i + 1}`} ↗
                </a>
              ))}
          </p>
        )}
      </div>
      {load === 'loading' && <p className="text-small text-ink-2">Checking what’s left in the contract…</p>}
      {load === 'error' && (
        <>
          <p className="text-small text-ink-2">We couldn’t check what’s left in the contract.</p>
          <Button size="sm" variant="secondary" onClick={takeBack.reload}>
            Try again
          </Button>
        </>
      )}
      {facts?.tokens && facts.tokens.left > BigInt(0) && (
        <Button size="sm" onClick={takeBack.takeTokens} loading={busy === 'tokens'} disabled={busy !== null || tokensWait !== null} disabledReason={tokensWait ?? undefined}>
          {busy === 'tokens' ? 'Taking back…' : `Take back ${tokenLabel(facts.tokens.left, facts.tokens)}`}
        </Button>
      )}
      {nfts && nfts.items.length > 0 && (
        <>
          <Button size="sm" onClick={takeBack.takeNFTs} loading={busy === 'nfts'} disabled={busy !== null || nftsWait !== null} disabledReason={nftsWait ?? undefined}>
            {busy === 'nfts' ? 'Taking back…' : `Take back ${nftsLabel(nfts.items)}`}
          </Button>
          {transactions > 1 && <p className="text-[0.8125rem] text-ink-2">Your wallet will ask you to confirm {transactions} transactions.</p>}
        </>
      )}
      {nfts && !nfts.complete && (
        <p className="max-w-[60ch] text-[0.8125rem] text-ink-2">
          {nfts.items.length > 0 ? 'This counts the NFTs we have on record for this campaign.' : 'None of the NFTs we have on record for this campaign are left in the contract.'}
        </p>
      )}
      {facts && !outcome && leftovers(facts) === 'none' && <p className="text-small text-ink-2">Nothing is left to take back.</p>}
    </div>
  )
}
