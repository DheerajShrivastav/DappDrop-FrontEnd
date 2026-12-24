import { isAllowedSiweDomain, siweAllowedDomains, type EnvLike } from './siwe-domains'

const CALLBACK_PATH = '/api/auth/discord/callback'
const LOCAL_URL = 'http://localhost:3000'

/**
 * Where Discord sends people back to: the address they started from, so the popup returns to the
 * site (and the wallet session) that opened it. `host` is the request's Host header. It is used only
 * when it's on the operator-set list in siwe-domains.ts; anything else gets NEXTAUTH_URL.
 *
 * The start and the callback both call this and must get the same answer, or Discord refuses the
 * exchange. Every address it can return has to be listed under Redirects in the Discord application.
 */
export function discordRedirectUri(host: string | null, env: EnvLike = process.env): string {
  let own: URL
  try {
    own = new URL(env.NEXTAUTH_URL || LOCAL_URL)
  } catch {
    own = new URL(LOCAL_URL)
  }

  const asked = host?.toLowerCase()
  if (!asked || asked === own.host || !isAllowedSiweDomain(asked, siweAllowedDomains(env))) {
    return own.origin + CALLBACK_PATH
  }
  const scheme = /^localhost(:\d+)?$/.test(asked) ? 'http' : 'https'
  return `${scheme}://${asked}${CALLBACK_PATH}`
}
