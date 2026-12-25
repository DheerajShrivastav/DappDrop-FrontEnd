/** Upload tokens (src/lib/upload-token.ts). Run: npm run test:unit */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createUploadToken, isUploadTokenValid } from './upload-token'

const SECRET = 'unit-test-secret'
const WALLET = '0x3f9c4b1e8d2a7c6f5e0b9a8d7c6e5f4a3b2ca1e2'
const OTHER = '0x51e2c0f3a4b5c6d7e8f9a0b1c2d3e4f5b8a907bd'
const KEY = 'AbC123def'

test('a token is valid for the wallet and the file it was made for', () => {
  const token = createUploadToken(KEY, WALLET, SECRET)
  assert.equal(isUploadTokenValid(token, KEY, WALLET, SECRET), true)
  // Sessions hold the address in lowercase, wallets report it with a checksum.
  assert.equal(isUploadTokenValid(token, KEY, WALLET.toUpperCase().replace('0X', '0x'), SECRET), true)
})

test('a token is not valid for another wallet, file or secret', () => {
  const token = createUploadToken(KEY, WALLET, SECRET)
  assert.equal(isUploadTokenValid(token, KEY, OTHER, SECRET), false)
  assert.equal(isUploadTokenValid(token, `${KEY}x`, WALLET, SECRET), false)
  assert.equal(isUploadTokenValid(token, KEY.toLowerCase(), WALLET, SECRET), false)
  assert.equal(isUploadTokenValid(token, KEY, WALLET, 'another-secret'), false)
})

test('anything else is not a token', () => {
  const token = createUploadToken(KEY, WALLET, SECRET)
  const plainHmac = createHmac('sha256', SECRET).update(`${WALLET}:${KEY}`).digest('hex')
  for (const value of [undefined, null, '', 'x', 1, {}, [token], token.slice(1), `${token}0`, '0'.repeat(token.length), plainHmac]) {
    assert.equal(isUploadTokenValid(value, KEY, WALLET, SECRET), false, String(value))
  }
})
