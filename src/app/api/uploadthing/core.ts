import { createUploadthing, type FileRouter } from 'uploadthing/next'
import { UploadThingError } from 'uploadthing/server'
import { verifyWalletSession } from '@/app/lib/dal'
import { createUploadToken } from '@/lib/upload-token'

const f = createUploadthing()

// FileRouter for your app
export const ourFileRouter = {
  // Campaign image uploader; needs the wallet's sign-in session
  campaignImage: f({ image: { maxFileSize: '4MB', maxFileCount: 1 } })
    .middleware(async () => {
      try {
        return await verifyWalletSession()
      } catch {
        throw new UploadThingError('Sign in with your wallet to upload an image.')
      }
    })
    .onUploadComplete(async ({ metadata, file }) => ({
      url: file.ufsUrl,
      // Shows later that this wallet uploaded the file, which saving or deleting it needs.
      token: createUploadToken(file.key, metadata.walletAddress),
    })),
} satisfies FileRouter

export type OurFileRouter = typeof ourFileRouter
