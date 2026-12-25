// src/app/humanity-callback/page.tsx
// OAuth redirect target for the Humanity SDK.
// After Humanity redirects here with an auth code, the HumanityProvider
// (loaded via layout) exchanges it for a token. This page watches for
// auth completion, has the server run the check for the signed-in wallet and
// record the task it was started from, and redirects back to the campaign page.
'use client'

import { Suspense, useEffect, useState, useRef } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useAuth } from '@humanity-org/react-sdk'
// Direct module imports, not the '@/components/app' barrel: the barrel pulls every primitive
// (ScheduleField's calendar, ClaimActions…) into the route's first load.
import { Button, Spinner } from '@/components/app/button'
import { ErrorState } from '@/components/app/states'
import { PageContainer, PageHeader } from '@/components/app/page-header'
import { useWallet } from '@/context/wallet-provider'
import { runHumanityCheck, signInForHumanityCheck } from '@/lib/humanity-check-client'

/** The task the check was started from, stored by the dialog before the redirect. */
function startedFrom(): { campaignId: string; taskId: string } | null {
  try {
    const context = JSON.parse(sessionStorage.getItem('humanity_task_context') ?? 'null')
    return context?.campaignId && context?.taskId ? context : null
  } catch {
    return null
  }
}

function CallbackContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { address } = useWallet()
  const { isAuthenticated, isLoading, accessToken, error: authError } = useAuth()
  const [error, setError] = useState<string | null>(null)
  // The check needs the wallet's own DappDrop sign-in: offer it here, then run the check.
  const [needsWalletSignIn, setNeedsWalletSignIn] = useState(false)
  const [status, setStatus] = useState('Completing sign-in…')
  const processedRef = useRef(false)

  // Check for OAuth error from the provider
  const oauthError = searchParams.get('error')
  const errorDescription = searchParams.get('error_description')

  useEffect(() => {
    if (oauthError) {
      setError(`${oauthError}: ${errorDescription || 'Authentication failed'}`)
      return
    }

    if (authError) {
      console.error('Auth error from SDK:', authError)
      setError(authError.message || 'Authentication failed in SDK')
      return
    }

    // Wait for the SDK to finish processing the auth code
    if (isLoading) return
    
    if (!isAuthenticated || !accessToken) {
      // If loading finished but we aren't authenticated, something went silently wrong
      console.error('Finished loading but not authenticated. authStatus might be unauthenticated.')
      setError('Authentication failed: No access token or user identity was returned.')
      return
    }

    // Prevent double processing
    if (processedRef.current) return
    processedRef.current = true

    runCheck(accessToken)
  }, [isAuthenticated, isLoading, accessToken, oauthError])

  async function runCheck(token: string) {
    setError(null)
    setStatus('Checking with Humanity…')
    const outcome = await runHumanityCheck({
      accessToken: token,
      walletAddress: sessionStorage.getItem('humanity_wallet_address'),
      task: startedFrom(),
    })
    setNeedsWalletSignIn(outcome.kind === 'wallet-sign-in')
    if (outcome.kind !== 'verified') {
      setError(outcome.message)
      return
    }

    // Store the server's result for the campaign page to pick up
    sessionStorage.setItem('humanity_verification_result', JSON.stringify({ isHuman: true, task: outcome.task }))
    setStatus('Taking you back to the campaign…')

    const returnPath = sessionStorage.getItem('humanity_return_to')
    sessionStorage.removeItem('humanity_return_to')
    router.replace(returnPath || '/')
  }

  async function signInThenCheck() {
    if (!accessToken) return
    setError(null)
    setStatus('Waiting for your wallet…')
    const problem = await signInForHumanityCheck(address, sessionStorage.getItem('humanity_wallet_address'))
    if (problem) setError(problem)
    else await runCheck(accessToken)
  }

  if (error) {
    const returnPath = sessionStorage.getItem('humanity_return_to') || '/'
    return (
      <PageContainer>
        <PageHeader eyebrow="Humanity check" title="Verifying" />
        <ErrorState
          className="mt-10"
          title={needsWalletSignIn ? 'One more step: sign in with your wallet.' : 'The humanity check didn’t go through.'}
          reason={error}
          action={
            <div className="flex flex-wrap gap-3">
              {needsWalletSignIn && <Button onClick={signInThenCheck}>Sign in with your wallet</Button>}
              <Button variant="secondary" onClick={() => router.replace(returnPath)}>
                Go back and try again
              </Button>
            </div>
          }
        />
      </PageContainer>
    )
  }

  return <Pending status={status} />
}

/** The in-progress state: the step in words, announced politely. */
function Pending({ status }: { status: string }) {
  return (
    <PageContainer>
      <PageHeader eyebrow="Humanity check" title="Verifying" />
      <p role="status" className="mt-10 flex items-center gap-3 text-body text-ink-2">
        <Spinner />
        {status}
      </p>
    </PageContainer>
  )
}

// Mirrors HumanityAuthProvider (src/context/humanity-provider.tsx): without these the provider
// isn't mounted, and the SDK hooks above would throw (the page crashed to #__next_error__).
const HUMANITY_CONFIGURED = Boolean(process.env.NEXT_PUBLIC_HUMANITY_CLIENT_ID && process.env.NEXT_PUBLIC_HUMANITY_REDIRECT_URI)

export default function HumanityCallbackPage() {
  if (!HUMANITY_CONFIGURED) {
    return (
      <PageContainer>
        <PageHeader eyebrow="Humanity check" title="Verifying" />
        <ErrorState
          className="mt-10"
          title="The humanity check isn’t set up here."
          reason="This deployment has no Humanity sign-in configured, so there’s nothing to finish. Campaigns that need the check can’t verify it on this site yet."
          action={
            <Button asChild variant="secondary">
              <Link href="/campaigns">Back to campaigns</Link>
            </Button>
          }
        />
      </PageContainer>
    )
  }
  return (
    <Suspense
      fallback={<Pending status="Loading…" />}
    >
      <CallbackContent />
    </Suspense>
  )
}
