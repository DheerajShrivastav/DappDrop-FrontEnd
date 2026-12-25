/**
 * App behaviour flags (08-site). Build-time, public (NEXT_PUBLIC_*), never secrets.
 */
export const appFlags = {
  /**
   * Gas-free (sponsored) claims: the PRIMARY claim button, offered to every wallet with a reward
   * (founder decision 2026-10-01: never gated on Humanity). OFF unless NEXT_PUBLIC_SPONSORED_CLAIMS
   * is "on", because the button only works while worker/relayer.ts is running: set it when that
   * worker is deployed. When it's off, or when a gas-free request fails, the claim buttons fall back
   * automatically to "Claim with my wallet" as the primary (<ClaimActions/> in src/components/app),
   * and /api/sponsored-claims queues nothing. Claiming with your own wallet always works.
   */
  sponsoredClaims: process.env.NEXT_PUBLIC_SPONSORED_CLAIMS === 'on',
} as const
