import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changesTaskSettings, type TaskSettings } from './task-settings'

const payment: TaskSettings = {
  taskType: 'ONCHAIN_TX',
  discordServerId: null,
  telegramChatId: null,
  requiresHumanityVerification: false,
  metadata: { paymentRequired: true, paymentRecipient: '0xa', amount: '100', chainId: 11155111 },
}

test('saving the same settings again is not a change, whatever order the database returns them in', () => {
  const metadata = { chainId: 11155111, amount: '100', paymentRecipient: '0xa', paymentRequired: true }
  assert.equal(changesTaskSettings(payment, { ...payment, metadata }), false)
  assert.equal(changesTaskSettings({ ...payment, metadata: null }, { ...payment, metadata: undefined }), false)
})

test('anything a task is checked against counts as a change', () => {
  const changes: Partial<TaskSettings>[] = [
    { metadata: { ...(payment.metadata as object), paymentRecipient: '0xb' } },
    { metadata: { ...(payment.metadata as object), amount: '1' } },
    { metadata: null },
    { taskType: 'JOIN_DISCORD' },
    { discordServerId: '1' },
    { telegramChatId: '@other' },
    { requiresHumanityVerification: true },
  ]
  for (const change of changes) assert.equal(changesTaskSettings(payment, { ...payment, ...change }), true, JSON.stringify(change))
})

test('a Telegram chat that is left out of the request stays as it was', () => {
  const saved = { ...payment, taskType: 'JOIN_TELEGRAM', telegramChatId: '@example' }
  assert.equal(changesTaskSettings(saved, { ...saved, telegramChatId: undefined }), false)
})
