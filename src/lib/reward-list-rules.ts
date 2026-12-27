import { StandardMerkleTree } from '@openzeppelin/merkle-tree'
import { nftKey } from './nft-key'

/**
 * The rules a reward list is built by, with no database or chain access so they are unit-tested.
 * src/lib/allocation.ts (tokens) and src/lib/nft-allocation.ts (NFTs) supply the facts.
 */

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

export const ERC20_LEAF = ['address', 'uint256']
/** Byte-exact match to NFTSettlementModule.sol's leaf:
 * keccak256(bytes.concat(keccak256(abi.encode(account, uint8(standard), token, tokenId, amount)))) */
export const NFT_LEAF = ['address', 'uint8', 'address', 'uint256', 'uint256']

export type NFTItem = { standard: string; tokenId: string; amount: string }

export const nftLeaf = (wallet: string, token: string, item: NFTItem): unknown[] => [
  wallet,
  item.standard === 'ERC721' ? 0 : 1, // CampaignStorage.NFTStandard
  token,
  item.tokenId,
  item.amount,
]

/** Splits `available` evenly, rounding down: the rest stays in the contract, so a list can never
 * promise more than is there. */
export function splitEvenly(available: bigint, wallets: number): { perWallet: bigint; total: bigint } {
  if (wallets <= 0 || available <= BigInt(0)) return { perWallet: BigInt(0), total: BigInt(0) }
  const perWallet = available / BigInt(wallets)
  return { perWallet, total: perWallet * BigInt(wallets) }
}

/** Wallets that still have to be paid, and those that already were, given who has claimed. */
export function splitByClaimed<T>(wallets: T[], claimed: boolean[]): { toPay: T[]; paid: T[] } {
  return { toPay: wallets.filter((_, i) => !claimed[i]), paid: wallets.filter((_, i) => claimed[i]) }
}

/** One NFT per wallet, in deposit order, to wallets in address order, so the same facts always give
 * the same list. An ERC1155 item with several copies goes to that many wallets. Wallets beyond the
 * number of copies are returned as `without`. */
export function assignNFTs<W extends { address: string }, I extends { copies: bigint }>(
  wallets: W[],
  items: I[],
): { assigned: { wallet: W; item: I }[]; without: W[] } {
  const ordered = [...wallets].sort((a, b) => a.address.toLowerCase().localeCompare(b.address.toLowerCase()))
  const assigned: { wallet: W; item: I }[] = []
  for (const item of items) {
    const left = ordered.length - assigned.length
    const copies = item.copies < BigInt(left) ? Number(item.copies) : left
    for (let n = 0; n < copies; n++) assigned.push({ wallet: ordered[assigned.length], item })
  }
  return { assigned, without: ordered.slice(assigned.length) }
}

type NFTCopies = { tokenAddress: string; tokenId: string; amount: string }

/** Copies per NFT, added up: an ERC1155 item can be on a list, or claimed, once for every copy. */
export function countCopies(items: NFTCopies[]): Map<string, bigint> {
  const copies = new Map<string, bigint>()
  for (const i of items) copies.set(nftKey(i), (copies.get(nftKey(i)) ?? BigInt(0)) + BigInt(i.amount))
  return copies
}

/** The deposits that lost more copies than `paid` explains, with how many copies left the contract.
 * `held` is what the contract still has of each deposit. */
export function unexplainedNFTs<D extends NFTCopies>(deposits: D[], held: bigint[], paid: NFTCopies[]): (D & { gone: bigint })[] {
  const explained = countCopies(paid)
  return deposits
    .map((d, i) => ({ ...d, gone: BigInt(d.amount) - held[i] }))
    .filter((d) => d.gone > (explained.get(nftKey(d)) ?? BigInt(0)))
}

/**
 * The list nobody is on. The contracts refuse an all-zero root, so it has a single leaf for the
 * zero address and an amount of 0. No wallet can use it: a claim is checked against the leaf of
 * msg.sender, which is never the zero address, or of the named account, where claimERC20For and
 * claimNFTFor refuse the zero address before anything else.
 */
export const emptyERC20List = () => StandardMerkleTree.of([[ZERO_ADDRESS, '0']], ERC20_LEAF)
export const emptyNFTList = (token: string) =>
  StandardMerkleTree.of([nftLeaf(ZERO_ADDRESS, token, { standard: 'ERC721', tokenId: '0', amount: '0' })], NFT_LEAF)

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

export const incompleteParticipantsMessage = (found: number, total: number): string =>
  `We found ${found.toLocaleString('en-US')} of ${count(total, 'participant', 'participants')}, so this list would leave people out. Nothing was changed. Try again in a few minutes.`

/** Why nobody qualified: nobody finished, or those who did aren't verified as human. */
export type NobodyQualifiedReason = 'nobody_finished' | 'nobody_verified'

export const nobodyQualifiedMessage = (reason: NobodyQualifiedReason, participants: number, finished: number): string =>
  reason === 'nobody_finished'
    ? `Nobody qualified: ${count(participants, 'wallet', 'wallets')} joined, but none finished every required task.`
    : `Nobody qualified yet: ${count(finished, 'wallet', 'wallets')} finished every required task, but ${finished === 1 ? 'it isn’t' : 'none are'} verified as human.`
