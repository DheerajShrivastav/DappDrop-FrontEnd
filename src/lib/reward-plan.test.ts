import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nftPrizeCount, nftRowsFromStrings } from './reward-plan'

test('the number of prizes: every ERC721 token, every copy of an ERC1155 token', () => {
  const rows = [...nftRowsFromStrings('4\n7', '10\n5'), { id: '', qty: '9' }]
  assert.equal(nftPrizeCount(rows, 'ERC721'), BigInt(2))
  assert.equal(nftPrizeCount(rows, 'ERC1155'), BigInt(15))
  assert.equal(nftPrizeCount([{ id: '4', qty: '' }, { id: '7', qty: 'x' }], 'ERC1155'), BigInt(0))
})
