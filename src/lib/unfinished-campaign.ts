import { useEffect, useState } from 'react'
import config from '@/app/config'

/**
 * Where the campaign form keeps its draft in this browser, and which campaign that draft is still
 * setting up. Apart from the form's own store (create-campaign/_components/draft-store.ts), so the
 * dashboard and the campaign page don't load the form's schema.
 */

type Owner = { chainId: number; contract: string; wallet: string }

export const draftKey = ({ chainId, contract, wallet }: Owner): string =>
  `dappdrop:campaign-draft:${chainId}:${contract.toLowerCase()}:${wallet.toLowerCase()}`

export const walletDraftKey = (wallet: string): string => draftKey({ chainId: config.chainId, contract: config.campaignFactoryAddress, wallet })

/** The browser's storage, or null where it's switched off. */
export function browserStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** What a saved draft says about the setup of its campaign: none, started, or its number. */
export function setupIn(draft: string | null): { campaignId: string | null } | null {
  try {
    const setup = JSON.parse(draft ?? 'null')?.setup
    return setup ? { campaignId: typeof setup.campaignId === 'string' ? setup.campaignId : null } : null
  } catch {
    return null
  }
}

/** The number of the campaign this wallet started in this browser and hasn't finished setting up. */
export function useUnfinishedCampaign(wallet: string | null | undefined): string | null {
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    if (!wallet) return setId(null)
    const read = () => setId(setupIn(browserStorage()?.getItem(walletDraftKey(wallet)) ?? null)?.campaignId ?? null)
    read()
    // It may be finished in another tab.
    window.addEventListener('storage', read)
    return () => window.removeEventListener('storage', read)
  }, [wallet])
  return id
}
