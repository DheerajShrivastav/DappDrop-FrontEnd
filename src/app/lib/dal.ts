import 'server-only'

import { cookies } from 'next/headers'
import { cache } from 'react'
import { SESSION_COOKIE, verifySessionToken } from '@/lib/siwe'

/**
 * Resolve the authenticated wallet for the current request from the SIWE session (FR-W3/W4), the
 * only way to sign in. Memoized per request.
 *
 * @returns { walletAddress } on success
 * @throws Error when there is no valid session
 */
export const verifyWalletSession = cache(
  async (): Promise<{ walletAddress: string }> => {
    const cookieStore = await cookies()
    const walletAddress = verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value)
    if (!walletAddress) throw new Error('Not authenticated')
    return { walletAddress }
  },
)
