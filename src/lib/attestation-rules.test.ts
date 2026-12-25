import { test } from 'node:test'
import assert from 'node:assert/strict'
import { campaignNotRunningReason } from './attestation-rules'

const START = 1_000
const END = 5_000
const campaign = (status: number) => ({ status, startTime: START, endTime: END })

test('campaignNotRunningReason: an open campaign takes tasks from its start until its end', () => {
  assert.equal(campaignNotRunningReason(campaign(1), START), null)
  assert.equal(campaignNotRunningReason(campaign(1), END - 1), null)
  assert.match(campaignNotRunningReason(campaign(1), START - 1)!, /hasn’t started yet/)
  assert.match(campaignNotRunningReason(campaign(1), END)!, /has ended/)
})

test('campaignNotRunningReason: every other status is closed for tasks, whatever the time', () => {
  for (const [status, words] of [
    [0, /hasn’t opened/],
    [2, /has ended/],
    [3, /has ended/],
    [4, /was cancelled/],
  ] as const) {
    assert.match(campaignNotRunningReason(campaign(status), START + 1)!, words, String(status))
  }
})
