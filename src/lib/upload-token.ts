import { createHmac, timingSafeEqual } from 'crypto'

/**
 * Proof that a wallet uploaded a file: an HMAC, made with the server's secret, over the wallet and
 * the file's storage key. The upload returns it (api/uploadthing/core.ts), and saving the file as
 * a cover or cleaning it up needs it back, together with that wallet's sign-in session. Nothing
 * has to be stored, and the token counts for no other wallet or file.
 *
 * The HMAC key has its own prefix, so a token never passes for a session or a sign-in code.
 */

function uploadSecret(): string {
  const s = process.env.NEXTAUTH_SECRET
  if (!s) throw new Error('NEXTAUTH_SECRET is not set')
  return s
}

export function createUploadToken(fileKey: string, wallet: string, secret: string = uploadSecret()): string {
  return createHmac('sha256', `dd-upload:${secret}`).update(`${wallet.toLowerCase()}:${fileKey}`).digest('hex')
}

export function isUploadTokenValid(
  token: unknown,
  fileKey: string,
  wallet: string,
  secret: string = uploadSecret(),
): boolean {
  if (typeof token !== 'string') return false
  // constant-time compare
  const a = Buffer.from(token)
  const b = Buffer.from(createUploadToken(fileKey, wallet, secret))
  return a.length === b.length && timingSafeEqual(a, b)
}
