import 'server-only'

import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import config from '@/app/config'
import { openNonce, sealNonce } from './siwe-nonce'

/**
 * SIWE (EIP-4361) server helpers: Sign-In With Ethereum, the one way to sign in (FR-W3/W4,
 * NFR-20).
 *
 * Design:
 * - Server-issued nonce in an httpOnly, sameSite=strict cookie, signed with NEXTAUTH_SECRET and
 *   carrying its own expiry (see siwe-nonce.ts), so verify accepts only a nonce this server
 *   issued in the last 10 minutes. The cookie is cleared when the nonce is used. Stateless.
 * - Session is an HMAC-signed token (NEXTAUTH_SECRET) in an httpOnly cookie: one wallet ⇄
 *   one session. No plaintext key material, no external dep.
 *
 * TODO(P1): if a nonce shared across instances or smart-account (ERC-1271) sign-in matters at
 * beta, move the nonce to a shared store and verify via a viem public client
 * (verifySiweMessage) instead of EOA recoverMessageAddress in the verify route.
 */

export const NONCE_COOKIE = 'siwe-nonce'
export const SESSION_COOKIE = 'siwe-session'
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60 // 7 days

function secret(): string {
  const s = process.env.NEXTAUTH_SECRET
  if (!s) throw new Error('NEXTAUTH_SECRET is not set — required to sign SIWE sessions')
  return s
}

// The set of domains verify accepts lives in siwe-domains.ts (pure, so it's testable without
// 'server-only'); re-exported here so server code has one place to import SIWE helpers from.
export {
  siweAllowedDomains,
  isAllowedSiweDomain,
  siweFailureReason,
  describeSiweDomain,
  SIWE_ERROR_WRONG_SITE,
  SIWE_ERROR_CODE_EXPIRED,
} from './siwe-domains'
export { NONCE_TTL_SECONDS } from './siwe-nonce'

/**
 * The site's OWN configured SIWE domain + origin (from NEXTAUTH_URL / NEXT_PUBLIC_BASE_URL), no
 * scheme in domain. The verify endpoint no longer validates against this alone — it checks the
 * message's domain against siweAllowedDomains(), of which this host is one entry.
 */
export function siweDomainAndUri(): { domain: string; uri: string } {
  const base =
    process.env.NEXTAUTH_URL ||
    process.env.NEXT_PUBLIC_BASE_URL ||
    'http://localhost:3000'
  try {
    const u = new URL(base)
    return { domain: u.host, uri: u.origin }
  } catch {
    return { domain: 'localhost:3000', uri: 'http://localhost:3000' }
  }
}

/** Fresh random nonce (alphanumeric, ≥8 chars per EIP-4361). */
export function generateNonce(): string {
  return randomBytes(16).toString('hex')
}

/** The signed value for the nonce cookie. */
export const nonceCookieValue = (nonce: string): string => sealNonce(nonce, secret())

/** The nonce in that cookie, or null unless we issued it in the last 10 minutes. */
export const nonceFromCookie = (value: string | undefined): string | null =>
  openNonce(value, secret())

const b64url = (b: Buffer): string =>
  b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

function sign(payload: string): string {
  return b64url(createHmac('sha256', secret()).update(payload).digest())
}

/** Issue a signed session token binding `address` with an expiry. */
export function createSessionToken(address: string): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS
  const payload = b64url(
    Buffer.from(JSON.stringify({ address: address.toLowerCase(), exp })),
  )
  return `${payload}.${sign(payload)}`
}

/** Verify a session token; returns the wallet address or null if invalid/expired. */
export function verifySessionToken(token: string | undefined): string | null {
  if (!token) return null
  const dot = token.indexOf('.')
  if (dot < 0) return null
  const payload = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const expected = sign(payload)
  // constant-time compare
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64').toString()) as {
      address: string
      exp: number
    }
    if (!data.address || typeof data.exp !== 'number') return null
    if (Math.floor(Date.now() / 1000) > data.exp) return null
    return data.address.toLowerCase()
  } catch {
    return null
  }
}

/** Active target chain id (SIWE messages must bind the chain the app targets). */
export function activeChainId(): number {
  return config.chainId
}
