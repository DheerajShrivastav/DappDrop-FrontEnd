import { NextRequest, NextResponse } from 'next/server'
import { UTApi } from 'uploadthing/server'
import { extractFileKeyFromUrl } from '@/lib/uploadthing'
import { verifyWalletSession } from '@/app/lib/dal'

const utapi = new UTApi()

/**
 * POST endpoint to clean up orphaned images
 * Used when campaign creation is cancelled or fails BEFORE the campaign is created.
 * Needs the wallet's sign-in session.
 */
export async function POST(request: NextRequest) {
  try {
    try {
      await verifyWalletSession()
    } catch {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
    }

    const { imageUrl } = await request.json()

    // Validate required fields
    if (!imageUrl || typeof imageUrl !== 'string') {
      return NextResponse.json(
        { error: 'imageUrl is required' },
        { status: 400 }
      )
    }

    // Only cleanup UploadThing URLs
    if (!imageUrl.includes('utfs.io') && !imageUrl.includes('uploadthing')) {
      console.log('⏭️ Skipping cleanup - not an UploadThing URL:', imageUrl)
      return NextResponse.json({
        success: true,
        message: 'Skipped - not an UploadThing URL',
      })
    }

    // Extract file key from URL
    const fileKey = extractFileKeyFromUrl(imageUrl)
    if (!fileKey) {
      return NextResponse.json(
        { error: 'Invalid UploadThing URL format' },
        { status: 400 }
      )
    }

    // Delete from UploadThing
    try {
      await utapi.deleteFiles(fileKey)
      console.log('✅ Orphaned image cleaned up successfully:', fileKey)

      return NextResponse.json({
        success: true,
        message: 'Image cleaned up successfully',
      })
    } catch (deleteError) {
      console.error('❌ Failed to delete image from storage:', deleteError)
      return NextResponse.json(
        { error: 'Failed to delete image from storage' },
        { status: 500 }
      )
    }
  } catch (error) {
    console.error('❌ Error in cleanup endpoint:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
