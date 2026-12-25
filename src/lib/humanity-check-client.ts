/**
 * The browser side of the Humanity check, shared by the dialog (already connected to Humanity) and
 * the callback page (just back from Humanity). ethers stays in lib/ (CLAUDE.md).
 */
import { shortAddress } from '@/components/app/format'
import { readHumanityReply, type HumanityOutcome } from '@/lib/humanity-reply'
import { getSession, signInWithEthereum } from '@/lib/wallet-auth'
import { getWalletBrowserProvider } from '@/lib/web3-service'

/**
 * Ask the server to run the check. `walletAddress` is the wallet the person means to verify (the
 * server refuses if it isn't the signed-in one), and `task` is the task to record. What the task
 * asks for is the server's to look up, so it isn't sent.
 */
export async function runHumanityCheck(params: {
  accessToken: string
  walletAddress: string | null
  task: { campaignId: string; taskId: string } | null
}): Promise<HumanityOutcome> {
  try {
    const res = await fetch('/api/verify-humanity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accessToken: params.accessToken,
        walletAddress: params.walletAddress,
        campaignId: params.task?.campaignId,
        taskIndex: params.task?.taskId,
      }),
    })
    return readHumanityReply(res.status, await res.json().catch(() => null))
  } catch {
    return { kind: 'refused', message: 'We couldn’t reach DappDrop. Check your connection, then try again.' }
  }
}

/**
 * Sign in to DappDrop with the connected wallet, unless it is signed in already. `startedWith` is
 * the wallet the check was started for: the check is tied to that one, never to another wallet
 * connected in the meantime. Returns null when signed in, otherwise what to tell the person.
 */
export async function signInForHumanityCheck(connected: string | null, startedWith: string | null): Promise<string | null> {
  if (!connected) return 'Connect your wallet first, then sign in.'
  if (startedWith && startedWith.toLowerCase() !== connected.toLowerCase()) {
    return `You started this check with ${shortAddress(startedWith)}, but ${shortAddress(connected)} is connected. Switch back to the first wallet, or go back and start again.`
  }
  try {
    if ((await getSession())?.toLowerCase() === connected.toLowerCase()) return null
    const provider = getWalletBrowserProvider()
    if (!provider) return 'Connect your wallet first, then sign in.'
    await signInWithEthereum(provider)
    return null
  } catch (e) {
    console.error('Wallet sign-in error:', e)
    return 'The wallet sign-in didn’t finish, so the check hasn’t run. Try again.'
  }
}
