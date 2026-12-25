import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { generateNonce, NONCE_COOKIE, NONCE_TTL_SECONDS, nonceCookieValue } from '@/lib/siwe'

// GET /api/auth/nonce — issue a fresh SIWE nonce (FR-W3, NFR-20).
// The nonce is returned to the client (to embed in the EIP-4361 message). The httpOnly cookie
// carries the same nonce with its expiry and our signature, so the verify step can tell that we
// issued it and when, and then clear it.
export async function GET() {
  const nonce = generateNonce()
  const cookieStore = await cookies()
  cookieStore.set(NONCE_COOKIE, nonceCookieValue(nonce), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: NONCE_TTL_SECONDS,
  })
  return NextResponse.json(
    { nonce },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
