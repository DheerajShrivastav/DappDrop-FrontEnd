import { createHmac, timingSafeEqual } from 'crypto'

/**
 * The value of the sign-in code cookie: `<code>.<expiry>.<signature>`.
 *
 * The signature is an HMAC made with the server's secret, so the verify endpoint accepts only a
 * code this server issued, and only until it expires. Nothing has to be stored for that. The key
 * has its own prefix, so a value signed here never passes for a session or an upload token.
 *
 * Pure (the secret and the clock are arguments, no 'server-only') so it can be unit-tested;
 * src/lib/siwe.ts wraps it for the server.
 */

export const NONCE_TTL_SECONDS = 10 * 60 // 10 min to sign

function signature(payload: string, secret: string): string {
  return createHmac('sha256', `dd-siwe-nonce:${secret}`).update(payload).digest('hex')
}

/** The cookie value for a code issued at `now` (ms). */
export function sealNonce(nonce: string, secret: string, now: number = Date.now()): string {
  const payload = `${nonce}.${Math.floor(now / 1000) + NONCE_TTL_SECONDS}`
  return `${payload}.${signature(payload, secret)}`
}

/** The code inside a cookie value we issued and that hasn't expired, otherwise null. */
export function openNonce(
  value: string | undefined,
  secret: string,
  now: number = Date.now(),
): string | null {
  const [nonce, expiry, given, ...rest] = (value ?? '').split('.')
  if (!nonce || !expiry || !given || rest.length > 0) return null
  // constant-time compare
  const a = Buffer.from(given)
  const b = Buffer.from(signature(`${nonce}.${expiry}`, secret))
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  return Math.floor(now / 1000) < Number(expiry) ? nonce : null
}
