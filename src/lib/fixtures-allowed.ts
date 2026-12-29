import 'server-only'
import { notFound } from 'next/navigation'

/**
 * The /_dev fixture pages show example data: a 404 in production. They open on a dev server, or
 * when the checks start a finished build with GATES_FIXTURES=1. Never on Vercel, whatever is set.
 */
export function onlyForFixtures() {
  if (process.env.NODE_ENV !== 'production') return
  if (process.env.GATES_FIXTURES === '1' && !process.env.VERCEL) return
  notFound()
}
