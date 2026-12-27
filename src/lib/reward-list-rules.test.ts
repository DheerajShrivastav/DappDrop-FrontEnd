import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ZeroHash, getAddress, toBeHex } from 'ethers'
import {
  assignNFTs,
  countCopies,
  emptyERC20List,
  emptyNFTList,
  incompleteParticipantsMessage,
  nobodyQualifiedMessage,
  splitByClaimed,
  splitEvenly,
  unexplainedNFTs,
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
  const [x, y, z, extra] = ['x', 'y', 'z', 'extra'].map((id) => ({ id, copies: BigInt(1) }))
  const { assigned, without } = assignNFTs(wallets, [x, y])
  assert.deepEqual(assigned.map((a) => [a.wallet.address, a.item.id]), [[wallet(1), 'x'], [wallet(2), 'y']])
  assert.deepEqual(without.map((w) => w.address), [wallet(3)])
  assert.deepEqual(assignNFTs([...wallets].reverse(), [x, y]).assigned, assigned)
  assert.equal(assignNFTs(wallets, [x, y, z, extra]).without.length, 0)
})

test('an item with several copies goes to that many wallets, one each', () => {
  const wallets = [1, 2, 3, 4, 5].map((n) => ({ address: wallet(n) }))
  const items = (...copies: (number | bigint)[]) => copies.map((c, id) => ({ id, copies: BigInt(c) }))
  const ids = (list: ReturnType<typeof items>) => assignNFTs(wallets, list).assigned.map((a) => a.item.id)
  assert.deepEqual(ids(items(3, 0, 1)), [0, 0, 0, 2])
  assert.deepEqual(assignNFTs(wallets, items(3, 0, 1)).without.map((w) => w.address), [wallet(5)])
  assert.deepEqual(ids(items(BigInt(10) ** BigInt(30), 1)), [0, 0, 0, 0, 0])
})

test('copies that left the contract are explained by the claims we know, or their recipients are looked up', () => {
  const token = '0xAbC'
  const deposit = (tokenId: string, amount: string) => ({ tokenAddress: token, tokenId, amount })
  const claim = (tokenId: string) => ({ tokenAddress: token.toLowerCase(), tokenId, amount: '1' })
  const deposits = [deposit('4', '10'), deposit('7', '1')]
  const gone = (held: number[], paid: ReturnType<typeof claim>[]) => unexplainedNFTs(deposits, held.map(BigInt), paid).map((d) => [d.tokenId, Number(d.gone)])
  assert.deepEqual(gone([10, 1], []), [])
  assert.deepEqual(gone([8, 1], [claim('4'), claim('4')]), [])
  assert.deepEqual(gone([7, 0], [claim('4'), claim('4'), claim('7')]), [['4', 3]])
  assert.deepEqual(gone([10, 0], [claim('4')]), [['7', 1]])
  assert.equal(countCopies([claim('4'), deposit('4', '2'), claim('7')]).get('0xabc:4'), BigInt(3))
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
