import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { NONCE_TTL_SECONDS, openNonce, sealNonce } from './siwe-nonce'

const SECRET = 'unit-test-secret'
const NONCE = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
const NOW = Date.UTC(2026, 11, 25, 12, 0, 0)

test('a code opens again with the same secret, until it expires', () => {
  const cookie = sealNonce(NONCE, SECRET, NOW)
  assert.equal(openNonce(cookie, SECRET, NOW), NONCE)
  assert.equal(openNonce(cookie, SECRET, NOW + (NONCE_TTL_SECONDS - 1) * 1000), NONCE)
  assert.equal(openNonce(cookie, SECRET, NOW + NONCE_TTL_SECONDS * 1000), null)
  assert.equal(openNonce(cookie, SECRET, NOW + 24 * 60 * 60 * 1000), null)
})

test('a code is valid for ten minutes', () => {
  assert.equal(NONCE_TTL_SECONDS, 600)
})

test('nothing but a value this server signed is accepted', () => {
  const cookie = sealNonce(NONCE, SECRET, NOW)
  const [nonce, expiry, signature] = cookie.split('.')
  const plainHmac = createHmac('sha256', SECRET).update(`${nonce}.${expiry}`).digest('hex')
  const cases: Array<[string, string | undefined]> = [
    ['no cookie', undefined],
    ['an empty cookie', ''],
    ['the code on its own', nonce],
    ['the code and expiry without a signature', `${nonce}.${expiry}`],
    ['an empty signature', `${nonce}.${expiry}.`],
    ['a signature of the right length', `${nonce}.${expiry}.${'0'.repeat(signature.length)}`],
    ['a signature made without the key prefix', `${nonce}.${expiry}.${plainHmac}`],
    ['another code', `${'f'.repeat(32)}.${expiry}.${signature}`],
    ['a later expiry', `${nonce}.${Number(expiry) + 3600}.${signature}`],
    ['an expiry that is not a number', `${nonce}.never.${signature}`],
    ['a trailing part', `${cookie}.x`],
    ['an empty code', `.${expiry}.${signature}`],
  ]
  for (const [name, value] of cases) assert.equal(openNonce(value, SECRET, NOW), null, name)
})

test('a code signed with another secret is not accepted', () => {
  assert.equal(openNonce(sealNonce(NONCE, 'another-secret', NOW), SECRET, NOW), null)
})
