import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  countsAsHuman,
  hashHumanityId,
  humanityFailure,
  presetDenied,
  presetPassed,
  readHumanityId,
} from './humanity-person'

const ID = '7f1c2d7e-0000-4000-8000-00000000abcd'

test('a check passes only on a current, literal true', () => {
  assert.equal(presetPassed({ value: true, status: 'valid' }), true)
  for (const status of ['expired', 'pending', 'unavailable', undefined]) {
    assert.equal(presetPassed({ value: true, status }), false, String(status))
  }
  for (const value of [false, 'true', 1, null, undefined, ID]) {
    assert.equal(presetPassed({ value, status: 'valid' }), false, String(value))
  }
})

test('a check is denied only on a current, literal false', () => {
  assert.equal(presetDenied({ value: false, status: 'valid' }), true)
  assert.equal(presetDenied({ value: false, status: 'pending' }), false)
  assert.equal(presetDenied({ value: null, status: 'valid' }), false)
  assert.equal(presetDenied({ value: true, status: 'valid' }), false)
})

test('the Humanity id is read from a current, non-empty string', () => {
  assert.deepEqual(readHumanityId({ value: ID, status: 'valid' }), { id: ID })
  assert.deepEqual(readHumanityId({ value: ` ${ID.toUpperCase()} `, status: 'valid' }), { id: ID })
})

test('an unusable id gives a reason that never contains the id', () => {
  const cases: [unknown, unknown, string][] = [
    [ID, 'expired', 'status is expired'],
    [ID, undefined, 'status is undefined'],
    [true, 'valid', 'value is boolean'],
    [null, 'valid', 'value is null'],
    [undefined, 'valid', 'value is undefined'],
    [{ id: ID }, 'valid', 'value is object'],
    ['', 'valid', 'value is empty'],
    ['   ', 'valid', 'value is empty'],
  ]
  for (const [value, status, reason] of cases) {
    const read = readHumanityId({ value, status })
    assert.deepEqual(read, { reason })
    assert.ok(!JSON.stringify(read).includes(ID))
  }
})

test('the stored hash is stable, differs per person and is not the id', () => {
  const hash = hashHumanityId(ID)
  assert.match(hash, /^[0-9a-f]{64}$/)
  assert.equal(hash, hashHumanityId(ID))
  assert.notEqual(hash, hashHumanityId(ID.replace('7f', '8f')))
  // Pinned: changing the prefix would cut every wallet loose from its person.
  assert.equal(hashHumanityId('example'), '5fc6ca370500d0e60919b239de71806f893bfd4fd9406c0a8adc371f380ca142')
})

test('a wallet counts as human only when it is verified and tied to a person', () => {
  const humanityIdHash = hashHumanityId(ID)
  assert.equal(countsAsHuman({ humanityVerified: true, humanityIdHash }), true)
  assert.equal(countsAsHuman({ humanityVerified: true, humanityIdHash: null }), false)
  assert.equal(countsAsHuman({ humanityVerified: false, humanityIdHash }), false)
  assert.equal(countsAsHuman(null), false)
  assert.equal(countsAsHuman(undefined), false)
})

test('a failed call to Humanity is told apart by what the person can do next', () => {
  assert.equal(humanityFailure({ statusCode: 401, code: 'E4042' }), 'sign_in')
  assert.equal(humanityFailure({ statusCode: 401, code: 'E4004' }), 'sign_in')
  assert.equal(humanityFailure({ statusCode: 403, code: 'E4003' }), 'sign_in')
  assert.equal(humanityFailure({ statusCode: 403, code: 'E4004' }), 'not_passed')
  assert.equal(humanityFailure({ statusCode: 404, code: 'E4044' }), 'unavailable')
  assert.equal(humanityFailure({ statusCode: 429 }), 'unavailable')
  assert.equal(humanityFailure({ statusCode: 503 }), 'unavailable')
  assert.equal(humanityFailure(new TypeError('fetch failed')), 'unavailable')
  assert.equal(humanityFailure(undefined), 'unavailable')
})
