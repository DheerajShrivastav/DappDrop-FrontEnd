import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readHumanityReply } from './humanity-reply'

const task = { success: true, attested: true, submitted: true }

test('a saved check is verified, with the named task’s result when there is one', () => {
  assert.deepEqual(readHumanityReply(200, { success: true, isHuman: true, task }), { kind: 'verified', task })
  assert.deepEqual(readHumanityReply(200, { success: true, isHuman: true, task: null }), { kind: 'verified', task: null })
  assert.deepEqual(readHumanityReply(200, { success: true, isHuman: true }), { kind: 'verified', task: null })
})

test('nothing but a full success counts as verified', () => {
  const partial = [
    [200, { success: true }],
    [200, { isHuman: true }],
    [200, { success: 'true', isHuman: 'true' }],
    [403, { success: true, isHuman: true }],
    [403, { success: false, isHuman: true, message: 'This task also needs “KYC Verified”.' }],
    [200, null],
    [500, 'oops'],
  ] as const
  for (const [status, body] of partial) assert.equal(readHumanityReply(status, body).kind, 'refused', JSON.stringify(body))
})

test('no session, or a session for another wallet, asks for a wallet sign-in', () => {
  assert.equal(readHumanityReply(401, { success: false, message: 'Sign in with your wallet to verify tasks.' }).kind, 'wallet-sign-in')
  assert.equal(readHumanityReply(401, null).kind, 'wallet-sign-in')
  assert.equal(readHumanityReply(403, { success: false, error: 'Wallet mismatch' }).kind, 'wallet-sign-in')
})

test('a Humanity sign-in that isn’t accepted asks to connect to Humanity again', () => {
  const message = 'Humanity didn’t accept your sign-in. Connect to Humanity again.'
  assert.deepEqual(readHumanityReply(403, { success: false, needsHumanitySignIn: true, message }), {
    kind: 'humanity-sign-in',
    message,
  })
})

test('a refusal shows the server’s message, or a plain one when there is none', () => {
  for (const status of [400, 403, 409, 429, 502, 503]) {
    assert.deepEqual(readHumanityReply(status, { success: false, message: 'Why it didn’t count.' }), {
      kind: 'refused',
      message: 'Why it didn’t count.',
    })
  }
  for (const body of [null, {}, { message: '' }, { message: 5 }]) {
    assert.deepEqual(readHumanityReply(500, body), {
      kind: 'refused',
      message: 'The check didn’t go through. Try again in a few minutes.',
    })
  }
})
