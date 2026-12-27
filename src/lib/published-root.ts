type OnChainList = { merkleRoot: string; claimableAt: number }

/**
 * The contract's record of a list with this root, once it's there. The host's wallet can know about
 * the publishing transaction a few seconds before our node does, so it is read a few times. Null when
 * the contract still has another list, or none.
 */
export async function findPublishedList<T extends OnChainList>(
  read: () => Promise<T | undefined>,
  root: string,
  { tries = 6, waitMs = 2_000 } = {},
): Promise<T | null> {
  for (let i = 1; ; i++) {
    const list = await read()
    if (list?.merkleRoot.toLowerCase() === root.toLowerCase()) return list
    if (i >= tries) return null
    await new Promise((r) => setTimeout(r, waitMs))
  }
}
