import { createHash } from 'node:crypto'

/**
 * The rules for "this wallet belongs to a verified human", as pure functions: no Prisma, no
 * Humanity SDK, no 'server-only', so the unit tests run exactly the code the server runs.
 *
 * One person has one Humanity id and one wallet here. Only a hash of the id is stored
 * (User.humanityIdHash, unique), which is enough to recognise the same person again.
 */

const HASH_PREFIX = 'dappdrop:humanity-id:'

/** What Humanity answers for one preset. The SDK types `value` as a boolean, but passes through
 *  whatever the API sends, and `humanity_uuid` is documented as a string. */
export type PresetAnswer = { value: unknown; status: unknown }

/** True only for a definite, current yes. */
export function presetPassed(answer: PresetAnswer): boolean {
  return answer.value === true && answer.status === 'valid'
}

/** True only for a definite, current no. Pending or expired answers are neither yes nor no. */
export function presetDenied(answer: PresetAnswer): boolean {
  return answer.value === false && answer.status === 'valid'
}

/** The person's Humanity id, or why it can't be used. `reason` never contains the id. */
export function readHumanityId(answer: PresetAnswer): { id: string } | { reason: string } {
  if (answer.status !== 'valid') return { reason: `status is ${String(answer.status)}` }
  if (typeof answer.value !== 'string') return { reason: `value is ${answer.value === null ? 'null' : typeof answer.value}` }
  const id = answer.value.trim().toLowerCase()
  return id ? { id } : { reason: 'value is empty' }
}

export function hashHumanityId(id: string): string {
  return createHash('sha256').update(HASH_PREFIX + id).digest('hex')
}

/** A wallet counts as human when it is verified AND tied to a person. */
export function countsAsHuman(
  user: { humanityVerified: boolean; humanityIdHash: string | null } | null | undefined,
): boolean {
  return !!user && user.humanityVerified && !!user.humanityIdHash
}

/**
 * What a failed call to Humanity means for the person:
 *  - `sign_in`: Humanity didn't accept the access token, so they connect to Humanity again.
 *  - `not_passed`: Humanity has no completed check for them (E4004).
 *  - `unavailable`: Humanity or the network failed, so they try again later.
 */
export type HumanityFailure = 'sign_in' | 'not_passed' | 'unavailable'

export function humanityFailure(error: unknown): HumanityFailure {
  const { statusCode, code } = (error ?? {}) as { statusCode?: unknown; code?: unknown }
  if (statusCode === 401) return 'sign_in'
  if (code === 'E4004') return 'not_passed'
  if (typeof statusCode !== 'number' || statusCode < 400 || statusCode >= 500) return 'unavailable'
  return statusCode === 404 || statusCode === 429 ? 'unavailable' : 'sign_in'
}
