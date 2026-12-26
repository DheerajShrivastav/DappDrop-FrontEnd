import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aiDraftLimitsFromEnv, takeAiDraft, type AiDraftLog } from './ai-draft-limit'

const NOW = Date.UTC(2026, 11, 27, 12)
const HOUR = 60 * 60 * 1000

/** Rows in memory; every call gives other requests a turn, as a database does. */
function memoryLog(rows: { id: string; wallet: string; at: number }[] = []) {
  let next = 0
  const turn = () => new Promise((r) => setTimeout(r, 0))
  const log: AiDraftLog = {
    add: async (wallet) => {
      const id = `new-${next++}`
      rows.push({ id, wallet, at: NOW })
      await turn()
      return id
    },
    remove: async (id) => void rows.splice(rows.findIndex((r) => r.id === id), 1),
    count: async (since, wallet) => {
      await turn()
      return rows.filter((r) => r.at >= since.getTime() && (!wallet || r.wallet === wallet)).length
    },
  }
  return { rows, log }
}

test('a wallet gets its drafts for the day, then has to wait; other wallets are not affected', async () => {
  const { rows, log } = memoryLog()
  const limits = { wallet: 2, total: 10 }
  assert.equal(await takeAiDraft(log, '0xa', limits, NOW), 'ok')
  assert.equal(await takeAiDraft(log, '0xa', limits, NOW), 'ok')
  assert.equal(await takeAiDraft(log, '0xa', limits, NOW), 'wallet')
  assert.equal(rows.length, 2, 'a refused draft is not counted')
  assert.equal(await takeAiDraft(log, '0xb', limits, NOW), 'ok')
})

test('everyone together has a limit too, and drafts older than 24 hours no longer count', async () => {
  const { log } = memoryLog([
    { id: '1', wallet: '0xa', at: NOW - 25 * HOUR },
    { id: '2', wallet: '0xb', at: NOW - 23 * HOUR },
  ])
  const limits = { wallet: 5, total: 2 }
  assert.equal(await takeAiDraft(log, '0xa', limits, NOW), 'ok')
  assert.equal(await takeAiDraft(log, '0xc', limits, NOW), 'total')
})

test('requests sent together never get more drafts than the limit', async () => {
  const { rows, log } = memoryLog()
  const answers = await Promise.all(Array.from({ length: 8 }, () => takeAiDraft(log, '0xa', { wallet: 3, total: 100 }, NOW)))
  assert.ok(answers.filter((a) => a === 'ok').length <= 3, answers.join())
  assert.ok(rows.length <= 3)
})

test('the limits come from the environment, with defaults', () => {
  assert.deepEqual(aiDraftLimitsFromEnv({}), { wallet: 20, total: 200 })
  assert.deepEqual(aiDraftLimitsFromEnv({ AI_DRAFT_DAILY_LIMIT: '0', AI_DRAFT_DAILY_LIMIT_PER_WALLET: 'lots' }), { wallet: 20, total: 0 })
})
