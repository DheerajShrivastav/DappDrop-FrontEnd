import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contractErrorInterface } from './contract-errors'
import {
  campaignNotRunningReason,
  chooseBatch,
  limitReached,
  longestPassing,
  notRecordedMessage,
  participantCanSend,
  planRequest,
  readSendFailure,
  sendLimitsFromEnv,
  tallyUsage,
} from './attestation-rules'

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

const CONTRACT = '0xc0ffee'
const NOW = 1_000_000_000

const stored = (over: Partial<Parameters<typeof planRequest>[0] & object> = {}) => ({
  status: 'WAITING',
  contractAddress: CONTRACT,
  requestedAt: new Date(NOW - 60_000),
  createdAt: new Date(NOW - 90_000),
  ...over,
})

test('planRequest: a first request is stored, and one that is already waiting is joined', () => {
  assert.equal(planRequest(null, CONTRACT, NOW), 'create')
  assert.equal(planRequest(stored(), CONTRACT, NOW), 'join')
})

test('planRequest: a record that didn’t end up on-chain is asked for again', () => {
  for (const status of ['REFUSED', 'HANDED_OVER', 'RECORDED', null]) {
    assert.equal(planRequest(stored({ status }), CONTRACT, NOW), 'reopen', String(status))
  }
})

test('planRequest: a record from an older deployment is never joined', () => {
  assert.equal(planRequest(stored({ contractAddress: '0x01d' }), CONTRACT, NOW), 'reopen')
  assert.equal(planRequest(stored({ contractAddress: null }), CONTRACT, NOW), 'reopen')
})

test('planRequest: the same task waits five seconds between requests', () => {
  assert.equal(planRequest(stored({ requestedAt: new Date(NOW - 4_999) }), CONTRACT, NOW), 'too-soon')
  assert.equal(planRequest(stored({ requestedAt: new Date(NOW - 5_000) }), CONTRACT, NOW), 'join')
  // Rows from before the queue have no requestedAt.
  const old = { status: null, contractAddress: null, requestedAt: null }
  assert.equal(planRequest(stored({ ...old, createdAt: new Date(NOW - 1_000) }), CONTRACT, NOW), 'too-soon')
  assert.equal(planRequest(stored(old), CONTRACT, NOW), 'reopen')
})

test('sendLimitsFromEnv: defaults, set values, and values that don’t read as a count', () => {
  assert.deepEqual(sendLimitsFromEnv({}), { total: 1000, campaign: 500, wallet: 50 })
  assert.deepEqual(
    sendLimitsFromEnv({
      SUBMITTER_DAILY_LIMIT: ' 20 ',
      SUBMITTER_DAILY_LIMIT_PER_CAMPAIGN: '0',
      SUBMITTER_DAILY_LIMIT_PER_WALLET: '3',
    }),
    { total: 20, campaign: 0, wallet: 3 },
  )
  for (const bad of ['', 'lots', '-1', '1.5', '1e3']) {
    assert.equal(sendLimitsFromEnv({ SUBMITTER_DAILY_LIMIT: bad }).total, 1000, bad)
  }
})

const LIMITS = { total: 10, campaign: 6, wallet: 2 }
const usage = (rows: [number, string, number][]) =>
  tallyUsage(rows.map(([campaignId, participant, count]) => ({ campaignId, participant, count })))

test('limitReached: names the limit that is used up', () => {
  const record = { campaignId: 1, participant: '0xa' }
  assert.equal(limitReached(usage([]), LIMITS, record), null)
  assert.equal(limitReached(usage([[2, '0xa', 1], [1, '0xb', 5]]), LIMITS, record), null)
  assert.equal(limitReached(usage([[2, '0xa', 1], [3, '0xa', 1]]), LIMITS, record), 'limit-wallet')
  assert.equal(limitReached(usage([[1, '0xb', 6]]), LIMITS, record), 'limit-campaign')
  assert.equal(limitReached(usage([[2, '0xb', 10]]), LIMITS, record), 'limit-total')
  assert.equal(limitReached(usage([]), { ...LIMITS, total: 0 }, record), 'limit-total')
})

const row = (id: string, campaignId: number, participant = `0x${id}`) => ({ id, campaignId, participant })
const ids = (rows: { id: string }[]) => rows.map((r) => r.id)

test('chooseBatch: the oldest record decides the campaign, and only that campaign goes', () => {
  const { batch, overLimit } = chooseBatch(
    [row('a', 7), row('b', 8), row('c', 7), row('d', 8)],
    usage([]),
    LIMITS,
    50,
  )
  assert.deepEqual(ids(batch), ['a', 'c'])
  assert.deepEqual(overLimit, [])
})

test('chooseBatch: never more than one transaction holds', () => {
  const many = Array.from({ length: 70 }, (_, i) => row(String(i), 1))
  const { batch, overLimit } = chooseBatch(many, usage([]), { total: 1000, campaign: 500, wallet: 50 }, 50)
  assert.deepEqual(ids(batch), ids(many.slice(0, 50)))
  assert.deepEqual(overLimit, [])
})

test('chooseBatch: the limits count what this transaction already carries', () => {
  const waiting = [row('a', 1, '0xa'), row('b', 1, '0xa'), row('c', 1, '0xa'), row('d', 1, '0xd')]
  const { batch, overLimit } = chooseBatch(waiting, usage([[5, '0xa', 1]]), LIMITS, 50)
  assert.deepEqual(ids(batch), ['a', 'd'])
  assert.deepEqual(overLimit.map((o) => [o.record.id, o.reason]), [['b', 'limit-wallet'], ['c', 'limit-wallet']])
})

test('chooseBatch: a campaign at its limit doesn’t hold up the next one', () => {
  const { batch, overLimit } = chooseBatch([row('a', 1), row('b', 2)], usage([[1, '0xz', 6]]), LIMITS, 50)
  assert.deepEqual(ids(batch), ['b'])
  assert.deepEqual(overLimit.map((o) => o.reason), ['limit-campaign'])
})

test('chooseBatch: leaves the caller’s counts alone', () => {
  const sent = usage([[1, '0xa', 1]])
  chooseBatch([row('a', 1, '0xa')], sent, LIMITS, 50)
  assert.equal(sent.total, 1)
  assert.equal(sent.wallets.get('0xa'), 1)
})

const revert = (name: string, args: unknown[] = []) => ({
  code: 'CALL_EXCEPTION',
  data: contractErrorInterface().encodeErrorResult(name, args),
})

test('readSendFailure: tells one record’s problem from everybody’s', () => {
  for (const name of ['Web3Campaigns__CampaignNotOpen', 'Web3Campaigns__ParticipantLimitReached', 'Web3Campaigns__TaskNotFound']) {
    assert.deepEqual(readSendFailure(revert(name)), { kind: 'refused', reason: name })
  }
  assert.deepEqual(readSendFailure(revert('EnforcedPause')), { kind: 'paused' })
  assert.deepEqual(readSendFailure(revert('Web3Campaigns__InvalidSigner')), { kind: 'signer' })
  assert.deepEqual(readSendFailure(revert('ECDSAInvalidSignatureLength', [3])), { kind: 'signer' })
})

test('readSendFailure: an answer without a reason is unknown, not a refusal', () => {
  assert.deepEqual(readSendFailure({ code: 'CALL_EXCEPTION', data: null }), { kind: 'unknown' })
  assert.deepEqual(readSendFailure(new Error('header not found')), { kind: 'unknown' })
})

test('longestPassing: finds the most that fit, asking few times', async () => {
  const items = Array.from({ length: 50 }, (_, i) => i)
  for (const room of [1, 2, 7, 25, 49, 50]) {
    let asked = 0
    const got = await longestPassing(items, async (part) => {
      asked++
      return part.length <= room
    })
    assert.equal(got.length, room)
    assert.ok(asked <= 6, `${asked} for ${room}`)
  }
  assert.deepEqual(await longestPassing(['only'], async () => false), ['only'])
})

test('notRecordedMessage: offers the participant’s own wallet only when that would work', () => {
  for (const reason of ['no-funds', 'limit-total', 'limit-campaign', 'limit-wallet']) {
    assert.equal(participantCanSend(reason), true, reason)
    assert.match(notRecordedMessage(reason), /your own wallet and pay the network fee, or check again/, reason)
  }
  for (const reason of ['paused', 'signer', null, undefined]) {
    assert.equal(participantCanSend(reason), false, String(reason))
    assert.match(notRecordedMessage(reason), /Check again .*It’s free\.$/, String(reason))
    assert.doesNotMatch(notRecordedMessage(reason), /your own wallet/, String(reason))
  }
})
