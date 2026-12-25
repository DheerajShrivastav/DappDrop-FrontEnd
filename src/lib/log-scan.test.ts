import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseLogRangeLimit, scanLogsNewestFirst } from './log-scan'

/** A chain with one log at each given block; `maxRange` is what the node accepts. */
const node = (blocks: number[], maxRange = Infinity, message = (n: number) => `up to a ${n} block range`) => {
  const calls: [number, number][] = []
  return {
    calls,
    query: async (from: number, to: number) => {
      calls.push([from, to])
      if (to - from + 1 > maxRange) throw new Error(message(maxRange))
      return blocks.filter((b) => b >= from && b <= to)
    },
  }
}

test('reads every block down to the first one', async () => {
  const n = node([5, 70_000, 199_999])
  const seen: number[] = []
  const stopped = await scanLogsNewestFirst({ firstBlock: 5, lastBlock: 200_000, query: n.query, onLogs: (l) => (seen.push(...l), false) })
  assert.equal(stopped, false)
  assert.deepEqual(seen.sort((a, b) => a - b), [5, 70_000, 199_999])
})

test('stops once the caller has everything', async () => {
  const n = node([199_999])
  assert.equal(await scanLogsNewestFirst({ firstBlock: 0, lastBlock: 200_000, query: n.query, onLogs: (l) => l.length > 0 }), true)
  assert.equal(n.calls.length, 4)
})

test('shrinks the range to what the node accepts, and misses nothing', async () => {
  for (const message of [undefined, () => 'query returned more than 10000 results']) {
    const blocks = Array.from({ length: 90 }, (_, i) => i * 10)
    const n = node(blocks, 50, message)
    const seen: number[] = []
    await scanLogsNewestFirst({ firstBlock: 0, lastBlock: 900, query: n.query, onLogs: (l) => (seen.push(...l), false) })
    assert.deepEqual(seen.sort((a, b) => a - b), blocks)
  }
})

test('waits and retries when the node is busy, then fails', async () => {
  let calls = 0
  const run = (failures: number) =>
    scanLogsNewestFirst({
      firstBlock: 0,
      lastBlock: 10,
      retryDelayMs: 0,
      query: async () => {
        calls += 1
        if (calls <= failures) throw new Error('429 Too Many Requests')
        return [1]
      },
      onLogs: () => false,
    })
  assert.equal(await run(3), false)
  calls = 0
  await assert.rejects(run(100), /429/)
})

test('any other failure is a failure', async () => {
  await assert.rejects(
    scanLogsNewestFirst({ firstBlock: 0, lastBlock: 10, query: async () => { throw new Error('connection refused') }, onLogs: () => false }),
    /connection refused/,
  )
})

test('blocks the node no longer has are a failure at once, not a range to shrink', async () => {
  let calls = 0
  const query = async () => {
    calls += 1
    throw new Error('pruned history unavailable')
  }
  await assert.rejects(scanLogsNewestFirst({ firstBlock: 0, lastBlock: 10, query, onLogs: () => false }), /pruned history/)
  assert.equal(calls, 1)
})

test('stops when the time is up, saying it did not get everything', async () => {
  const query = async () => new Promise<never[]>((resolve) => setTimeout(() => resolve([]), 5))
  assert.equal(await scanLogsNewestFirst({ firstBlock: 0, lastBlock: 1e9, query, onLogs: () => false, maxMs: 40 }), false)
})

test('reads the limit from the messages nodes send', () => {
  assert.equal(parseLogRangeLimit('You can make eth_getLogs requests with up to a 10 block range.'), 10)
  assert.equal(parseLogRangeLimit('this block range should work: [0x1, 0xa]'), 10)
  assert.equal(parseLogRangeLimit('boom'), null)
})
