# Image Cleanup Feature Documentation

## Overview

This document describes the automatic cleanup functionality for uploaded campaign images to prevent orphaned files in UploadThing storage.

## Problem

When users upload images to UploadThing, the files remain in storage even if:
1. The user cancels campaign creation after uploading an image
2. The user updates a campaign image (leaving the old image orphaned)

This leads to unnecessary storage usage and costs.

## Solution

Implemented automatic cleanup in two scenarios:

### 1. Campaign Image Update

When a host updates an existing campaign's image, the old image is automatically deleted from UploadThing.

**Implementation Details:**
- Location: `/src/app/api/campaigns/[campaignId]/image/route.ts`
- When updating (`POST` request), the API:
  1. Saves the new URL and details
  2. If the row belongs to the current contract and its old cover is a different uploaded file,
     deletes that file using `UTApi.deleteFiles()`, unless another campaign still shows it

A cover can only be an uploaded file if its uploader saved it (see
[security-implementation.md](security-implementation.md)), so this removes only the host's own file.

### 2. Before the Campaign Is Created

The form is kept in the host's browser (`draft-store.ts` and `use-draft-autosave.ts`), and the uploaded
image belongs to that draft: it stays when the host leaves the page.

It is deleted when the host removes or replaces it, uses **Start over**, or opens the form again after
the draft has expired (30 days). In a browser that doesn't keep the draft (storage switched off or
full), it is deleted when the host leaves the page.

While a campaign is being set up, the image may already be its cover, so **Start over** and leaving
the page keep it. The draft stays until the campaign is set up, however long that takes
(`setup-progress.ts`).

**Implementation Details:**
- Location: `/src/app/(app)/create-campaign/_components/create-campaign.tsx`
- Sends the file's URL and its upload token to `POST /api/uploadthing/cleanup`
- After a failed or rejected transaction the image stays: the form still shows it, and trying again
  uses it

### 3. Manual Cleanup API

The campaign's host can remove its cover. Needs the wallet's sign-in session; there is no body.

**API Endpoint:**
```
DELETE /api/campaigns/[campaignId]/image
```

## Helper Functions

### extractFileKeyFromUrl()

In `/src/lib/cover-image.ts`. Reads the file key from `https://<app id>.ufs.sh/f/<key>` or
`https://utfs.io/f/<key>`, and returns null for any other URL.

## UTApi Integration

Uses the official UploadThing server SDK:

```typescript
import { UTApi } from 'uploadthing/server'

const utapi = new UTApi()

// Delete single file
await utapi.deleteFiles('fileKey.png')

// Delete multiple files
await utapi.deleteFiles(['key1.png', 'key2.png'])
```

## Error Handling

All cleanup operations are designed to fail silently to avoid disrupting user experience:

1. **Update scenario**: Logs a warning; the new details are already saved
2. **Cleanup from the form**: Silent failure (console warning only)

```typescript
try {
  await utapi.deleteFiles(fileKey)
  console.log('✅ Image deleted successfully')
} catch (error) {
  console.warn('⚠️ Failed to delete image:', error)
  // Continue - don't block main operation
}
```

## Security Considerations

1. **Authorization**: Only the campaign's host can change its cover, and only the wallet that uploaded a file can have it deleted
2. **URL Validation**: Only UploadThing URLs are processed
3. **File Key Extraction**: Validates URL format before extraction
4. **No Sensitive Data**: Errors don't expose sensitive information

## Testing

### Manual Testing Checklist

**Update Flow:**
- [x] Upload image to existing campaign
- [x] Verify old image is deleted from UploadThing
- [x] Verify new image displays correctly
- [x] Check UploadThing dashboard for orphaned files

**Cancellation Flow:**
- [ ] Upload image during campaign creation, then refresh: the image is still there
- [ ] Remove it, or use Start over: it is deleted from UploadThing
- [ ] After a rejected transaction, the image is still there and can be used

**Edge Cases:**
- [x] Update to same image (no deletion)
- [ ] Update to external URL (the old uploaded file is deleted)
- [x] Delete non-existent file (silent failure)
- [x] Invalid UploadThing URL (graceful handling)

## Environment Requirements

- `UPLOADTHING_SECRET`: Required for UTApi authentication
- `UPLOADTHING_APP_ID`: Required for UploadThing client

## Benefits

1. **Cost Savings**: Prevents accumulation of unused files
2. **Storage Efficiency**: Keeps UploadThing storage clean
3. **User Experience**: Automatic, transparent operation
4. **Security**: Proper authorization and validation

## Limitations

1. **Abandoned Drafts**: An image stays until its draft is opened again; one whose draft never is, or whose browser data was cleared, isn't deleted
2. **Network Failures**: Delete requests may fail silently
3. **UploadThing URLs Only**: External URLs are not cleaned up
4. **No Batch History**: Can't retroactively clean old orphaned files

## Future Enhancements

1. Add admin panel to view and clean orphaned files
2. Implement periodic cleanup job for missed deletions
3. Add deletion confirmation for manual operations
4. Track deletion metrics for monitoring
5. Support bulk cleanup operations
