/** One name for an NFT, whichever way its address is written. */
export const nftKey = (i: { tokenAddress: string; tokenId: string | bigint }): string => `${i.tokenAddress.toLowerCase()}:${i.tokenId}`
