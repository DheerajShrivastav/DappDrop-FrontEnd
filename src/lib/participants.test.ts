import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scanLogsNewestFirst } from './log-scan'
import { ParticipantsIncompleteError, findAllParticipants } from './participants'

const w = (n: number) => `0x${n.toString(16).padStart(40, '0')}`
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => w(from + i))

/** A contract with these participants, whose node accepts 10 blocks and has pruned its history. */
const chain = (joinedAt: Map<string, number>, lastBlock: number, historyFrom = 0) => {
  let queries = 0
  return {
    queries: () => queries,
    confirm: async (wallets: string[]) => wallets.map((x) => joinedAt.has(x)),
    scan: (add: (wallets: string[]) => boolean) =>
      scanLogsNewestFirst({
        firstBlock: 0,
        lastBlock,
        query: async (from, to) => {
          queries += 1
          if (to - from + 1 > 10) throw new Error('You can make eth_getLogs requests with up to a 10 block range.')
          if (from < historyFrom) throw new Error('pruned history unavailable')
          return [...joinedAt].filter(([, block]) => block >= from && block <= to).map(([wallet]) => wallet)
        },
        onLogs: add,
      }),
  }
}

test('confirmed candidates that add up need no events', async () => {
  const c = chain(new Map(range(1, 3).map((x) => [x, 5])), 400_000)
  const upper = w(1).toUpperCase().replace('0X', '0x')
  assert.deepEqual(await findAllParticipants({ candidates: [upper, w(1), w(2), w(3)], total: 3, ...c }), range(1, 3))
  assert.equal(c.queries(), 0)
})

test('an indexer a few blocks behind: only the gap is read, 10 blocks at a time', async () => {
  const joined = new Map(range(1, 50).map((x) => [x, 100]))
  joined.set(w(51), 399_975).set(w(52), 399_998)
  const c = chain(joined, 400_000, 390_000)
  const all = await findAllParticipants({ candidates: range(1, 50), total: 52, ...c })
  assert.deepEqual(all.sort(), range(1, 52))
  assert.ok(c.queries() <= 8, `${c.queries()} queries`)
})

test('a candidate the contract doesn’t know is left out, and doesn’t count', async () => {
  const c = chain(new Map([[w(1), 5], [w(2), 399_999]]), 400_000, 390_000)
  assert.deepEqual(await findAllParticipants({ candidates: [w(1), w(99)], total: 2, ...c }), [w(1), w(2)])
})

test('participants that can’t all be found are an error with the numbers', async () => {
  const c = chain(new Map([[w(1), 5], [w(2), 6]]), 400_000, 399_900)
  await assert.rejects(findAllParticipants({ candidates: [w(1)], total: 2, ...c }), (e: unknown) => {
    assert.ok(e instanceof ParticipantsIncompleteError)
    assert.deepEqual([e.found, e.total], [1, 2])
    return true
  })
})
