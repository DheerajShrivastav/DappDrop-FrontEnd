import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ZeroHash, getAddress, toBeHex } from 'ethers'
import {
  assignNFTs,
  emptyERC20List,
  emptyNFTList,
  incompleteParticipantsMessage,
  nobodyQualifiedMessage,
  splitByClaimed,
  splitEvenly,
} from './reward-list-rules'

const wallet = (n: number) => toBeHex(n, 20)

test('an even split never adds up to more than is available', () => {
  assert.deepEqual(splitEvenly(BigInt(1000), 3), { perWallet: BigInt(333), total: BigInt(999) })
  assert.deepEqual(splitEvenly(BigInt(1000), 4), { perWallet: BigInt(250), total: BigInt(1000) })
  assert.deepEqual(splitEvenly(BigInt(2), 3), { perWallet: BigInt(0), total: BigInt(0) })
  assert.deepEqual(splitEvenly(BigInt(0), 3), { perWallet: BigInt(0), total: BigInt(0) })
  assert.deepEqual(splitEvenly(BigInt(10), 0), { perWallet: BigInt(0), total: BigInt(0) })
})

test('a corrected token list splits what is left between wallets that have not claimed', () => {
  // 1,000 for four wallets; two have claimed 250 each, so 500 is left for the other two.
  const { toPay, paid } = splitByClaimed(['a', 'b', 'c', 'd'], [true, false, true, false])
  assert.deepEqual(toPay, ['b', 'd'])
  assert.deepEqual(paid, ['a', 'c'])
  assert.equal(splitEvenly(BigInt(500), toPay.length).perWallet, BigInt(250))
})

test('NFTs go one per wallet, in a stable order', () => {
  const wallets = [3, 1, 2].map((n) => ({ address: wallet(n) }))
  const { assigned, without } = assignNFTs(wallets, ['x', 'y'])
  assert.deepEqual(assigned.map((a) => [a.wallet.address, a.item]), [[wallet(1), 'x'], [wallet(2), 'y']])
  assert.deepEqual(without.map((w) => w.address), [wallet(3)])
  assert.deepEqual(assignNFTs([...wallets].reverse(), ['x', 'y']).assigned, assigned)
  assert.equal(assignNFTs(wallets, ['x', 'y', 'z', 'extra']).without.length, 0)
})

test('the empty list has a usable root and only the zero address in it', () => {
  const token = getAddress(wallet(0xabc))
  for (const tree of [emptyERC20List(), emptyNFTList(token)]) {
    assert.notEqual(tree.root, ZeroHash)
    assert.match(tree.root, /^0x[0-9a-f]{64}$/)
    const entries = Array.from(tree.entries())
    assert.equal(entries.length, 1)
    assert.equal(entries[0][1][0], wallet(0))
    assert.equal(entries[0][1].at(-1), '0')
    assert.equal(tree.verify([wallet(1), ...entries[0][1].slice(1)] as never, []), false)
  }
})

test('the messages say how many and why', () => {
  assert.match(incompleteParticipantsMessage(1000, 1100), /^We found 1,000 of 1,100 participants/)
  assert.equal(nobodyQualifiedMessage('nobody_finished', 3, 0), 'Nobody qualified: 3 wallets joined, but none finished every required task.')
  assert.equal(nobodyQualifiedMessage('nobody_verified', 3, 1), 'Nobody qualified yet: 1 wallet finished every required task, but it isn’t verified as human.')
  assert.equal(nobodyQualifiedMessage('nobody_verified', 3, 2), 'Nobody qualified yet: 2 wallets finished every required task, but none are verified as human.')
})
