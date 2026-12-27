import 'server-only'

import { StandardMerkleTree } from '@openzeppelin/merkle-tree'
import { prisma } from './prisma'
import {
  getCampaignByIdWithMetadata,
  getPinnedNFTModule,
  getNFTSettlementOnChain,
  isNFTLeafClaimedOnChain,
  readNFTLeavesClaimed,
  readNFTRecipientsFromLogs,
  readNFTsHeld,
} from './web3-service'
import { NOT_PUBLISHED, type AllocationClaimStatus } from './allocation'
import { findPublishedList } from './published-root'
import { AllocationError, collectQualifyingWallets } from './reward-list-data'
import { NFT_LEAF, assignNFTs, emptyNFTList, nftLeaf, splitByClaimed } from './reward-list-rules'

const ZERO_ROOT = '0x' + '00'.repeat(32)

/**
 * NFT Merkle allocation pipeline (P3 CP2) — reuses the same host-review → host-publishes flow,
 * MerkleTree/AllocationEntry models, humanity-gating filter, and 24h dispute window as the
 * ERC20 pipeline (src/lib/allocation.ts), per the standing "extend, don't duplicate"
 * instruction. Only two things differ, both because NFTs are discrete items, not a divisible
 * pool: the leaf encoding (verified byte-exact against NFTSettlementModule.sol — see NFT_LEAF
 * in reward-list-rules.ts) and the allocation POLICY.
 *
 * Default policy (PRD "smallest reasonable default" — no NFT equivalent of Q3 exists yet, so
 * this is the analogous default): ONE_PER_WALLET_ROUND_ROBIN. Qualifying wallets (same
 * task-completion + humanity-gating rule as ERC20) are sorted by wallet address for a
 * deterministic, re-proposal-stable order, then deposited items (src/lib/... NFTDeposit rows,
 * tracked off-chain because the contract exposes no enumerable "every tokenId ever deposited"
 * view) are handed out one-per-wallet in deposit order until either wallets or items run out.
 * Every list starts from the items the contract still holds and the wallets that haven't received
 * one, whatever earlier lists said. If there are more qualifying wallets than deposited items, the excess wallets get NO
 * allocation this round — flagged in the proposal response so the host can deposit more and
 * re-propose. Splitting a single ERC1155 tokenId's balance across multiple winners, or
 * assigning multiple distinct items to one wallet, are both out of scope for this default and
 * flagged as follow-ups.
 */

export type ProposedNFTAllocation = {
  campaignId: number
  version: number
  root: string
  tokenAddress: string
  totalItems: number
  policy: string
  entries: {
    wallet: string
    standard: 'ERC721' | 'ERC1155'
    tokenId: string
    amount: string
    tasksCompleted: number
  }[]
  excludedForHumanity: string[]
  unallocatedQualifyingWallets: string[] // qualified but no item left to assign
  /** Wallets that already received an NFT from an earlier list. They keep it and aren't on this one. */
  alreadyPaid: number
}

type PaidNFT = { wallet: string; tokenAddress: string; standard: string; tokenId: string; amount: string }

/** Entries of this campaign's lists whose NFT has been claimed, read from the chain. */
async function findClaimedNFTEntries(
  moduleAddress: string,
  campaignId: number,
  wallet?: string,
): Promise<PaidNFT[]> {
  const rows = await prisma.allocationEntry.findMany({
    where: { campaignId, wallet, merkleTree: { rewardKind: 'NFT' } },
    select: { wallet: true, nftStandard: true, tokenId: true, amount: true, merkleTree: { select: { token: true } } },
  })
  // The same wallet and item in several versions is the same leaf.
  const byLeaf = new Map<string, PaidNFT>()
  for (const r of rows) {
    const item = { standard: r.nftStandard!, tokenId: r.tokenId!, amount: r.amount }
    byLeaf.set(StandardMerkleTree.of([nftLeaf(r.wallet, r.merkleTree.token, item)], NFT_LEAF).root, {
      wallet: r.wallet,
      tokenAddress: r.merkleTree.token,
      ...item,
    })
  }
  const claimed = await readNFTLeavesClaimed(moduleAddress, String(campaignId), Array.from(byLeaf.keys()))
  return Array.from(byLeaf.values()).filter((_, i) => claimed[i])
}

const itemKey = (i: { tokenAddress: string; tokenId: string }) => `${i.tokenAddress.toLowerCase()}:${i.tokenId}`

export async function proposeNFTAllocation(
  campaignId: number,
  { confirmEmpty = false }: { confirmEmpty?: boolean } = {},
): Promise<ProposedNFTAllocation> {
  const campaign = await getCampaignByIdWithMetadata(String(campaignId))
  if (!campaign) throw new AllocationError('Campaign not found')
  if (campaign.status !== 'Ended') {
    // Closed is refused for the same reason as in proposeAllocation: setNFTMerkleRoot reverts.
    throw new AllocationError(
      campaign.status === 'Closed'
        ? 'This campaign is closed, so its reward list can no longer be changed.'
        : 'Allocations can only be proposed once the campaign has Ended.',
    )
  }

  const cache = await prisma.campaignCache.findFirst({ where: { campaignId } })
  const humanityGated = cache?.humanityGated ?? false

  const moduleAddress = await getPinnedNFTModule(String(campaignId))
  if (!moduleAddress) {
    throw new AllocationError('This campaign has no NFT deposits — nothing to allocate.')
  }

  const deposits = await prisma.nFTDeposit.findMany({
    where: { campaignId },
    orderBy: { createdAt: 'asc' },
  })
  if (deposits.length === 0) {
    throw new AllocationError('We have no record of NFTs deposited for this campaign.')
  }

  const totalTasks = campaign.tasks.length
  if (totalTasks === 0) {
    throw new AllocationError('This campaign has no tasks to qualify against.')
  }

  const { qualifying, excludedForHumanity } = await collectQualifyingWallets(campaignId, {
    humanityGated,
    confirmEmpty,
  })

  // Who already has one, then what is still held, in that order: an NFT claimed in between shows
  // up as gone without a known recipient, and the claim events settle who has it.
  const paidEntries = await findClaimedNFTEntries(moduleAddress, campaignId)
  const held = await readNFTsHeld(moduleAddress, String(campaignId), deposits)
  const available = deposits.filter((_, i) => held[i])
  const paidWallets = new Set(paidEntries.map((e) => e.wallet))
  const accountedFor = new Set(paidEntries.map(itemKey))
  const unexplained = deposits.filter((d, i) => !held[i] && !accountedFor.has(itemKey(d)))
  if (unexplained.length > 0) {
    try {
      const recipients = await readNFTRecipientsFromLogs(moduleAddress, String(campaignId), unexplained)
      recipients.forEach((w) => paidWallets.add(w))
    } catch (e) {
      console.error('[nft-allocation] could not read who received the claimed NFTs:', e)
      throw new AllocationError(
        'We couldn’t read who has already received an NFT. Nothing was changed. Try again in a few minutes.',
        { code: 'INCOMPLETE' },
      )
    }
  }

  const { toPay } = splitByClaimed(
    qualifying,
    qualifying.map((p) => paidWallets.has(p.address)),
  )
  if (qualifying.length > 0 && toPay.length === 0) {
    throw new AllocationError('Every wallet that qualifies already has its NFT, so there’s nobody left to pay.')
  }
  if (toPay.length > 0 && available.length === 0) {
    throw new AllocationError('Every NFT in this campaign has already been claimed, so there’s nothing left to share.')
  }

  const tokenAddress = (available[0] ?? deposits[0]).tokenAddress
  const { assigned, without } = assignNFTs(toPay, available)
  const entries = assigned.map(({ wallet, item }) => ({
    wallet: wallet.address.toLowerCase(),
    standard: item.standard as 'ERC721' | 'ERC1155',
    tokenId: item.tokenId,
    amount: item.amount,
    tasksCompleted: wallet.tasksCompleted,
  }))
  const unallocatedQualifyingWallets = without.map((p) => p.address.toLowerCase())

  const tree =
    entries.length === 0
      ? emptyNFTList(tokenAddress)
      : StandardMerkleTree.of(entries.map((e) => nftLeaf(e.wallet, tokenAddress, e)), NFT_LEAF)
  const treeJson = tree.dump()

  const latest = await prisma.merkleTree.findFirst({ where: { campaignId }, orderBy: { version: 'desc' } })
  const version = (latest?.version ?? 0) + 1

  await prisma.merkleTree.updateMany({
    where: { campaignId, status: 'PROPOSED' },
    data: { status: 'SUPERSEDED' },
  })

  await prisma.merkleTree.create({
    data: {
      campaignId,
      version,
      root: tree.root,
      token: tokenAddress,
      totalAmount: String(entries.length),
      policy: 'ONE_PER_WALLET_ROUND_ROBIN',
      rewardKind: 'NFT',
      treeJson: treeJson as object,
      status: 'PROPOSED',
      excludedForHumanity,
      entries: {
        create: entries.map((e, i) => ({
          campaignId,
          wallet: e.wallet,
          amount: e.amount,
          leafIndex: i,
          tasksCompleted: e.tasksCompleted,
          nftStandard: e.standard,
          tokenId: e.tokenId,
        })),
      },
    },
  })

  return {
    campaignId,
    version,
    root: tree.root,
    tokenAddress,
    totalItems: entries.length,
    policy: 'ONE_PER_WALLET_ROUND_ROBIN',
    entries,
    excludedForHumanity,
    unallocatedQualifyingWallets,
    alreadyPaid: paidWallets.size,
  }
}

/** NFT counterpart of getAllocationClaimState (allocation.ts). */
export async function getNFTAllocationClaimState(
  tree: NonNullable<Awaited<ReturnType<typeof getLatestNFTAllocation>>>,
): Promise<{ alreadyPaid: number; outdated: boolean }> {
  const moduleAddress = await getPinnedNFTModule(String(tree.campaignId))
  if (!moduleAddress) return { alreadyPaid: 0, outdated: false }
  const paid = new Set((await findClaimedNFTEntries(moduleAddress, tree.campaignId)).map((e) => e.wallet))
  const onList = new Set(tree.entries.map((e) => e.wallet))
  let outdated = false
  if (tree.status === 'PROPOSED') {
    const held = await readNFTsHeld(
      moduleAddress,
      String(tree.campaignId),
      tree.entries.map((e) => ({
        tokenAddress: tree.token,
        standard: e.nftStandard!,
        tokenId: e.tokenId!,
        amount: e.amount,
      })),
    )
    outdated = held.includes(false) || tree.entries.some((e) => paid.has(e.wallet))
  }
  return { alreadyPaid: Array.from(paid).filter((w) => !onList.has(w)).length, outdated }
}

/** Latest NFT tree for a campaign (any status) — for the host-review screen. */
export async function getLatestNFTAllocation(campaignId: number) {
  return prisma.merkleTree.findFirst({
    where: { campaignId, rewardKind: 'NFT' },
    orderBy: { version: 'desc' },
    include: { entries: true },
  })
}

/** P4 — NFT counterpart of getPublishedAllocation (allocation.ts): the tree matching the
 * CURRENTLY PUBLISHED on-chain root, or null if nothing is live yet. See that function's
 * docstring for why this is the only tree ever served to an unauthenticated caller. */
export async function getPublishedNFTAllocation(campaignId: number) {
  const onChain = await getNFTSettlementOnChain(String(campaignId))
  if (!onChain || !onChain.merkleRoot || onChain.merkleRoot === ZERO_ROOT) return null
  return prisma.merkleTree.findFirst({
    where: { campaignId, root: onChain.merkleRoot, rewardKind: 'NFT' },
    orderBy: { version: 'desc' },
    include: { entries: true },
  })
}

export async function markNFTAllocationPublished(campaignId: number, version: number) {
  const row = await prisma.merkleTree.findUnique({ where: { campaignId_version: { campaignId, version } } })
  if (!row) throw new AllocationError('Allocation version not found')
  if (!(await findPublishedList(() => getNFTSettlementOnChain(String(campaignId)), row.root))) {
    throw new AllocationError(NOT_PUBLISHED)
  }
  await prisma.$transaction([
    prisma.merkleTree.updateMany({
      where: { campaignId, status: 'PUBLISHED', NOT: { version } },
      data: { status: 'SUPERSEDED' },
    }),
    prisma.merkleTree.update({
      where: { id: row.id },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    }),
  ])
}

export type NFTAllocationProof = {
  wallet: string
  standard: 'ERC721' | 'ERC1155' | null
  tokenAddress: string
  tokenId: string | null
  amount: string
  proof: string[]
  claimableAt: number | null
  status: AllocationClaimStatus
}

/**
 * Proof lookup for the NFT claim UI — mirrors getAllocationProof (allocation.ts) but resolves
 * claimability against getNFTClaimableAt/isNFTLeafClaimed on the campaign's PINNED NFT module
 * instead of the ERC20 settlement view. BR-I4: value-bearing status is re-verified against a
 * direct RPC read here, never trusted from the DB tree status alone.
 */
export async function getNFTAllocationProof(
  campaignId: number,
  wallet: string,
): Promise<NFTAllocationProof | null> {
  const lower = wallet.toLowerCase()
  const onChain = await getNFTSettlementOnChain(String(campaignId))

  let treeRow: Awaited<ReturnType<typeof prisma.merkleTree.findFirst>> = null
  if (onChain && onChain.merkleRoot && onChain.merkleRoot !== ZERO_ROOT) {
    treeRow = await prisma.merkleTree.findFirst({
      where: { campaignId, root: onChain.merkleRoot, rewardKind: 'NFT' },
      orderBy: { version: 'desc' },
    })
  }
  if (!treeRow) {
    treeRow = await prisma.merkleTree.findFirst({
      where: { campaignId, rewardKind: 'NFT', status: { in: ['PROPOSED', 'PUBLISHED'] } },
      orderBy: { version: 'desc' },
    })
  }
  if (!treeRow) return null

  const entry = await prisma.allocationEntry.findUnique({
    where: { merkleTreeId_wallet: { merkleTreeId: treeRow.id, wallet: lower } },
  })
  if (!entry) {
    // A wallet that claimed from an earlier list isn't on a corrected one, and has its NFT.
    const [earlier] = onChain ? await findClaimedNFTEntries(onChain.moduleAddress, campaignId, lower) : []
    if (earlier) {
      return {
        wallet: lower,
        standard: earlier.standard as 'ERC721' | 'ERC1155',
        tokenAddress: earlier.tokenAddress,
        tokenId: earlier.tokenId,
        amount: earlier.amount,
        proof: [],
        claimableAt: null,
        status: 'claimed',
      }
    }
    return {
      wallet: lower,
      standard: null,
      tokenAddress: treeRow.token,
      tokenId: null,
      amount: '0',
      proof: [],
      claimableAt: null,
      status: 'not_allocated',
    }
  }

  const tree = StandardMerkleTree.load(
    treeRow.treeJson as unknown as Parameters<typeof StandardMerkleTree.load>[0],
  )
  const proof = tree.getProof(entry.leafIndex)

  const isCurrentlyPublishedRoot = Boolean(onChain) && onChain!.merkleRoot === treeRow.root

  let status: AllocationClaimStatus = 'pending_publish'
  if (isCurrentlyPublishedRoot && onChain) {
    // Same leaf the tree itself would produce for this entry — re-derived here (not read back
    // off the tree dump) so it's provably the byte-exact encoding NFTSettlementModule.sol hashes.
    const leaf = tree.leafHash(
      nftLeaf(entry.wallet, treeRow.token, {
        standard: entry.nftStandard!,
        tokenId: entry.tokenId!,
        amount: entry.amount,
      }) as never,
    )
    const hasClaimed = await isNFTLeafClaimedOnChain(onChain.moduleAddress, String(campaignId), leaf)
    if (hasClaimed) {
      status = 'claimed'
    } else if (Math.floor(Date.now() / 1000) < onChain.claimableAt) {
      status = 'dispute_window'
    } else {
      status = 'claimable'
    }
  }

  return {
    wallet: lower,
    standard: entry.nftStandard as 'ERC721' | 'ERC1155' | null,
    tokenAddress: treeRow.token,
    tokenId: entry.tokenId,
    amount: entry.amount,
    proof,
    claimableAt: isCurrentlyPublishedRoot ? onChain!.claimableAt : null,
    status,
  }
}
