# Image Cleanup Flow Diagram

## Scenario 1: Campaign Image Update

```
┌─────────────────────────────────────────────────────────────┐
│ Host uploads new image for existing campaign                │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 1. Image uploaded to UploadThing                            │
│    Result: its URL and an upload token                      │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 2. POST /api/campaigns/[id]/image                           │
│    - Session, and the host checked on-chain                 │
│    - The upload token is checked                            │
│    - CampaignCache.imageUrl = the new URL                   │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 3. The earlier uploaded file is deleted                     │
│    - Skipped if another campaign still shows it             │
└─────────────────────────────────────────────────────────────┘
```

## Scenario 2: Campaign Creation - Success

```
┌─────────────────────────────────────────────────────────────┐
│ User uploads image during campaign creation                 │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 1. Image uploaded to UploadThing                            │
│    - URL and token kept in uploadedImage state              │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 2. User submits campaign form                               │
│    - Blockchain transaction creates campaign                │
│    - Campaign ID generated                                  │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 3. Image URL saved to database                              │
│    - POST /api/campaigns/[id]/image                         │
│    - CampaignCache created with imageUrl                    │
│    - ✅ Image linked to campaign                            │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 4. Navigate to campaign page                                │
│    - Component unmounts                                     │
│    - No cleanup needed (image successfully linked)          │
└─────────────────────────────────────────────────────────────┘
```

## Scenario 3: Campaign Creation - Cancelled (Navigate Away)

```
┌─────────────────────────────────────────────────────────────┐
│ User uploads image during campaign creation                 │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 1. Image uploaded to UploadThing                            │
│    - URL and token kept in uploadedImage state              │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 2. User navigates away inside the site                      │
│    - Form not submitted                                     │
│    - Campaign never created                                 │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 3. useEffect cleanup runs on unmount                        │
│    - Only for a file uploaded in this form                  │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 4. Cleanup orphaned image                                   │
│    - POST /api/uploadthing/cleanup                          │
│      { imageUrl, uploadToken }                              │
│    - Session and token checked, then the file is deleted    │
└─────────────────────────────────────────────────────────────┘
```

## Scenario 4: Campaign Creation - Failed

```
┌─────────────────────────────────────────────────────────────┐
│ User uploads image during campaign creation                 │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 1. Image uploaded to UploadThing                            │
│    - URL and token kept in uploadedImage state              │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 2. User submits campaign form                               │
│    - Blockchain transaction FAILS                           │
│    - Error caught in try-catch block                        │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 3. The image stays, and so does the form                    │
│    - The user can click Create again                        │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ 4. The user leaves without creating the campaign            │
│    - Cleaned up as in scenario 3                            │
└─────────────────────────────────────────────────────────────┘
```

## Key Implementation Points

### extractFileKeyFromUrl Function
```typescript
Input:  "https://<app id>.ufs.sh/f/abc123"
Output: "abc123"

Used to extract the file key that UploadThing needs for deletion.
```

### Cleanup Conditions
1. ✅ `extractFileKeyFromUrl` finds a key: an https link on `*.ufs.sh` or `utfs.io`
2. ✅ The signed-in wallet uploaded the file (its upload token)
3. ✅ The file is different from the saved one (for updates)

### Error Handling
All cleanup operations fail silently:
- Logs warning to console
- Does not throw error to user
- Does not block main operation

This ensures a smooth user experience even if cleanup fails.

### UTApi Methods Used
```typescript
import { UTApi } from 'uploadthing/server'

const utapi = new UTApi()

// Delete single file
await utapi.deleteFiles('fileKey.png')

// Delete multiple files
await utapi.deleteFiles(['key1.png', 'key2.png'])
```
