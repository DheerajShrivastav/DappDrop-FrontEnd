import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findPublishedList } from './published-root'

const list = (merkleRoot: string) => ({ merkleRoot, claimableAt: 100 })
const fast = { tries: 3, waitMs: 0 }

test('finds the list once the node has it', async () => {
  const answers = [undefined, list('0xold'), list('0xAB')]
  assert.deepEqual(await findPublishedList(async () => answers.shift(), '0xab', fast), list('0xAB'))
})

test('a list the contract doesn’t have is not published', async () => {
  let reads = 0
  const read = async () => (reads++, list('0xold'))
  assert.equal(await findPublishedList(read, '0xab', fast), null)
  assert.equal(reads, 3)
})
