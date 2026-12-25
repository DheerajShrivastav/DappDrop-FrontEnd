import { NextRequest, NextResponse } from 'next/server'
import { UTApi } from 'uploadthing/server'
import { verifyWalletSession } from '@/app/lib/dal'
import { extractFileKeyFromUrl } from '@/lib/cover-image'
import { isUploadTokenValid } from '@/lib/upload-token'

const utapi = new UTApi()

/**
 * POST — delete an uploaded cover image whose campaign was never created.
 * Body: { imageUrl, uploadToken }. Only the wallet that uploaded the file can have it deleted: its
 * sign-in session, plus the token the upload returned.
 */
export async function POST(request: NextRequest) {
  let walletAddress: string
  try {
    ;({ walletAddress } = await verifyWalletSession())
  } catch {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const fileKey = typeof body?.imageUrl === 'string' ? extractFileKeyFromUrl(body.imageUrl) : null
  if (!fileKey) {
    return NextResponse.json({ error: 'imageUrl must be an uploaded image' }, { status: 400 })
  }
  if (!isUploadTokenValid(body.uploadToken, fileKey, walletAddress)) {
    return NextResponse.json(
      { error: 'Only the wallet that uploaded this image can delete it.' },
      { status: 403 },
    )
  }

  try {
    await utapi.deleteFiles(fileKey)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[uploadthing/cleanup] deleting failed:', error)
    return NextResponse.json({ error: 'Failed to delete image from storage' }, { status: 500 })
  }
}
