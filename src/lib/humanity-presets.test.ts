import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extraPresets, getScopesForPresets, isValidPreset } from './humanity-presets'

test('a task with no preset, or only the human check, asks for nothing extra', () => {
  for (const configured of [undefined, null, '', [], 'is_human', ['is_human'], ['is_human', 'is_human']]) {
    assert.deepEqual(extraPresets(configured), [], JSON.stringify(configured))
  }
})

test('extra presets are listed once each, without the human check', () => {
  assert.deepEqual(extraPresets('kyc_passed'), ['kyc_passed'])
  assert.deepEqual(extraPresets(['kyc_passed']), ['kyc_passed'])
  assert.deepEqual(extraPresets(['is_human', 'kyc_passed', 'palm_verified', 'kyc_passed']), ['kyc_passed', 'palm_verified'])
})

test('entries the app does not know stay in the list and are not valid presets', () => {
  for (const configured of ['is_over_9000', ['is_human', 'is_over_9000'], [null], [''], 7, { preset: 'is_human' }]) {
    const extras = extraPresets(configured)
    assert.equal(extras.length, 1, JSON.stringify(configured))
    assert.equal(isValidPreset(extras[0]), false, JSON.stringify(configured))
  }
})

test('the scopes for a KYC task still cover the human check', () => {
  const scopes = getScopesForPresets(['is_human', ...extraPresets(['kyc_passed'])])
  assert.deepEqual(scopes, ['openid', 'identity:read', 'kyc:read'])
})
