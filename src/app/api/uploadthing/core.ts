import { createUploadthing, type FileRouter } from 'uploadthing/next'
import { UploadThingError } from 'uploadthing/server'
import { verifyWalletSession } from '@/app/lib/dal'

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
    .onUploadComplete(async ({ metadata, file }) => {
      console.log('✅ Upload complete for wallet:', metadata.walletAddress)
      console.log('📁 File URL:', file.ufsUrl)
      console.log('📁 File key:', file.key)

      return { url: file.ufsUrl, uploadedBy: metadata.walletAddress }
    }),
} satisfies FileRouter

export type OurFileRouter = typeof ourFileRouter
