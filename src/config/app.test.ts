import assert from 'node:assert/strict'
import { test } from 'node:test'

test('gas-free claiming is off unless it is switched on', async () => {
  delete process.env.NEXT_PUBLIC_SPONSORED_CLAIMS
  const { appFlags } = await import('./app')
  assert.equal(appFlags.sponsoredClaims, false)
})
