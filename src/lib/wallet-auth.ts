import { BrowserProvider } from 'ethers'
import { createSiweMessage } from 'viem/siwe'

/** A sign-in that failed for a reason that can be shown as it is. */
export class SignInError extends Error {}

/**
 * Sign-In With Ethereum (EIP-4361) client flow (FR-W3/W4). Fetches a server-issued nonce,
 * builds a proper SIWE message, has the wallet sign it, and posts it to the verify endpoint
 * which opens the backend session. Browsing needs no wallet — this runs only when a user
 * chooses to participate/host (P1).
 */
export async function signInWithEthereum(
  provider: BrowserProvider,
): Promise<{ address: string }> {
  const signer = await provider.getSigner()
  const address = await signer.getAddress()
  const network = await provider.getNetwork()

  // 1. Server-issued nonce.
  const nonceRes = await fetch('/api/auth/nonce', { credentials: 'include' })
  if (!nonceRes.ok) throw new SignInError('Could not start signing in. Please try again.')
  const { nonce } = (await nonceRes.json()) as { nonce: string }

  // 2. Build the EIP-4361 message. `domain`/`uri` come from the live origin so they match
  //    what the server validates against.
  const message = createSiweMessage({
    address: address as `0x${string}`,
    chainId: Number(network.chainId),
    domain: window.location.host,
    uri: window.location.origin,
    nonce,
    version: '1',
    statement: 'Sign in to DappDrop.',
  })

  // 3. Wallet signs; 4. server verifies + sets the session cookie.
  const signature = await signer.signMessage(message)
  const verifyRes = await fetch('/api/auth/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ message, signature }),
  })
  if (!verifyRes.ok) {
    const err = await verifyRes.json().catch(() => ({}))
    throw new SignInError(err.error || 'Sign-in verification failed')
  }
  return (await verifyRes.json()) as { address: string }
}

/** Clear the SIWE session. */
export async function signOut(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' })
}

/** Current SIWE session address, or null. */
export async function getSession(): Promise<string | null> {
  try {
    const res = await fetch('/api/auth/session', { credentials: 'include' })
    if (!res.ok) return null
    const { address } = (await res.json()) as { address: string | null }
    return address
  } catch {
    return null
  }
}

/**
 * Make sure there is a session for `address`, the connected wallet. The wallet is asked to sign in
 * again only when the session has expired or belongs to another wallet. Throws a SignInError if
 * that doesn't work.
 */
export async function ensureSession(
  provider: BrowserProvider | null,
  address: string | null,
): Promise<void> {
  const current = await getSession()
  if (current && current.toLowerCase() === address?.toLowerCase()) return
  if (!provider || !address) throw new SignInError('Connect your wallet, then try again.')
  let signedIn: { address: string }
  try {
    signedIn = await signInWithEthereum(provider)
  } catch (error) {
    console.warn('Signing in again failed:', error)
    if (error instanceof SignInError) throw error
    throw new SignInError('Approve the sign-in message in your wallet, then try again.')
  }
  if (signedIn.address.toLowerCase() !== address.toLowerCase()) {
    throw new SignInError('Your wallet switched to another account. Switch back, then try again.')
  }
}
