# Humanity Protocol Integration (v2 - OAuth SDK)

This document explains how to use and configure the Humanity Protocol verification system in DappDrop.

## Overview

The Humanity Protocol integration ensures that only verified human users can complete certain tasks, preventing Sybil attacks through biometric verification. Campaign hosts can enable Humanity verification for individual tasks, and the system automatically checks user verification status before allowing task completion.

**v2 uses the `@humanity-org/connect-sdk` with OAuth 2.0 + PKCE** instead of the v1 REST API key approach. Users are redirected to Humanity Protocol to authenticate and verify, then returned to DappDrop with verified credentials.

## Features

- **Task-Level Verification**: Enable Humanity verification per task
- **OAuth 2.0 + PKCE Flow**: Secure browser-based authentication via Humanity Protocol
- **Preset Verification**: Uses `is_human` preset to verify biometric identity
- **24-Hour Caching**: Verification results are cached to reduce re-verification
- **Rate Limiting**: Prevents abuse with configurable rate limits
- **Auto Task Completion**: After OAuth return, the task is auto-completed on blockchain

## Configuration

### 1. Register Your App

1. Visit [https://developers.humanity.org/](https://developers.humanity.org/)
2. Register your application
3. Get your `clientId`
4. Set your `redirectUri` (must match exactly — this is the most common error)
5. Register **separate** credentials for sandbox and production

### 2. Environment Variables

Add the following to your `.env.local` file:

```bash
# Client ID from Humanity Developer Portal (public, used on frontend)
NEXT_PUBLIC_HUMANITY_CLIENT_ID="your-client-id"

# Must match exactly what you registered in the developer portal
NEXT_PUBLIC_HUMANITY_REDIRECT_URI="http://localhost:3000/humanity-callback"

# "sandbox" for development, "production" for production
NEXT_PUBLIC_HUMANITY_ENVIRONMENT="sandbox"

# Portal URL for user reference
NEXT_PUBLIC_HUMANITY_PORTAL_URL="https://testnet.humanity.org"
```

### 3. Database

The migration `20261225000000_user_humanity_id_hash` adds the nullable, unique column
`User.humanityIdHash`. Apply it **before** the code that uses it goes live: the Prisma client reads
every column, so code with the new schema fails on a database without it.

```bash
npx prisma migrate deploy
npx prisma generate
```

Wallets verified before this column existed have no hash, so they don't count as human until the
person runs the check again. Humanity's sandbox and production are separate systems: if you move
from one to the other, clear `humanityVerified` and `humanityIdHash` first.

## How It Works (v2 OAuth Flow)

### User Verification Flow

1. User clicks "Verify with Humanity" button in the task modal
2. SDK builds an OAuth URL with PKCE challenge
3. User is redirected to Humanity Protocol to authenticate
4. User completes biometric verification (if not already done)
5. Humanity Protocol redirects back to `/humanity-callback`
6. Callback page exchanges the authorization code for an access token
7. It posts the token and the task (campaign and index) to `POST /api/verify-humanity`
8. The server checks the person with Humanity, saves the result for the signed-in wallet and records the task
9. User is redirected back to the campaign, which shows the task as done (or has the wallet record it, if the server couldn't submit it)

### One person, one wallet

A wallet counts as human only when it is verified **and** tied to a person (`countsAsHuman` in
`src/lib/humanity-person.ts`; every reader uses it). The server reads the person's Humanity id with
the access token (preset `humanity_uuid`, scope `identity:read`) and stores only a SHA-256 of it in
`User.humanityIdHash`. The unique index refuses a second wallet for the same person, also when two
requests arrive together. The id and the access token are never stored or logged.

### Architecture

```
Modal → buildAuthUrl() → Humanity OAuth → /humanity-callback
  → exchangeCodeForToken()
  → POST /api/verify-humanity { accessToken, campaignId, taskIndex }
      → is_human, humanity_uuid and the task's extra presets, checked by the server
      → wallet tied to the person (User)
      → platform signer attests the task for the signed-in wallet (verifyTaskCompletionWithSignature)
  → Redirect to campaign page
```

After a successful check the server also records the human check in the humanity-gated campaigns this
wallet has **already joined** (`src/lib/humanity-tiered-attest.ts`). It never joins a campaign for
anyone.

A task that asks for more than the human check (e.g. `kyc_passed`) is completed only by this
request, which names the task. `POST /api/verify-task` completes plain human-check tasks from the
stored status and answers `needsHumanityCheck: true` for the others.

Non-hold tasks settle only via signer attestation: the participant never calls `completeTask` for
them (the contract reverts `NotSelfVerifiable`).

## Usage

### For Campaign Hosts

1. Navigate to **Create Campaign**
2. Add a task with type **Humanity Protocol Verification**
3. The task will display a purple "Humanity Verification Required" badge

### For Users/Participants

1. View a campaign with Humanity-verified tasks
2. Click to attempt the task
3. A modal appears with "Verify with Humanity" button
4. Complete the OAuth flow (redirects to Humanity Protocol and back)
5. Task is auto-completed after successful verification

## Technical Implementation

### Key Files

| File | Purpose |
|------|---------|
| `src/lib/humanity.ts` | SDK instance, PKCE helpers, session storage utils |
| `src/lib/humanity-service.ts` | Server-side check with Humanity, and the stored status |
| `src/lib/humanity-person.ts` | The rules: reading and hashing the id, who counts as human |
| `src/lib/humanity-check-client.ts` | Browser side: run the check, sign in with the wallet if needed |
| `src/app/humanity-callback/page.tsx` | OAuth callback handler |
| `src/app/api/verify-humanity/route.ts` | API route (POST: run the check, GET: stored status) |
| `src/components/humanity-verification-modal.tsx` | Modal with OAuth flow trigger |
| `src/app/campaign/[id]/page.tsx` | Campaign page with auto-complete on OAuth return |

### API Endpoints

#### POST /api/verify-humanity
Run the check for the signed-in wallet (needs the DappDrop wallet session).

**Request:**
```json
{
  "accessToken": "eyJ...",
  "walletAddress": "0x...",
  "campaignId": 12,
  "taskIndex": 0
}
```

`walletAddress` is optional and only compared with the session. `campaignId` and `taskIndex` name the
task to record; leave both out to verify the wallet without recording a task. What is checked is
decided by the server: always `is_human`, plus the presets in the task's stored settings.

**Response:**
```json
{
  "success": true,
  "isHuman": true,
  "walletAddress": "0x...",
  "verifiedAt": "2025-01-01T00:00:00Z",
  "task": { "success": true, "attested": true, "submitted": true }
}
```

`task` is the named task's result in the same shape as `POST /api/verify-task`, or `null`.

| Status | Meaning |
|--------|---------|
| 400 | No access token, half a task, or a task that isn't a Humanity check |
| 401 | Not signed in with a wallet |
| 403 | The session is for another wallet, Humanity didn't confirm the person, or it didn't accept the token (`needsHumanitySignIn: true`) |
| 409 | The person already verified another wallet, or the wallet belongs to another person |
| 429 | More than 10 checks in an hour for this wallet |
| 502 / 503 | Humanity gave no usable id / couldn't be reached |

#### GET /api/verify-humanity?walletAddress=0x...
The stored status, true for 24 hours after the last check.

### Caching System

- **Cache Duration**: 24 hours
- **Storage**: PostgreSQL database (`User` table)
- **Fields**: `humanityVerified`, `humanityIdHash`, `lastHumanityCheck`

### Rate Limiting

- **Limit**: 10 verification attempts per hour per wallet
- **Window**: 60 minutes (rolling)
- **Storage**: In-memory (server-side)

### Database Schema

```prisma
model User {
  humanityVerified    Boolean   @default(false)
  humanityIdHash      String?   @unique
  lastHumanityCheck   DateTime?
}

model CampaignTaskMetadata {
  requiresHumanityVerification Boolean @default(false)
}
```

## Troubleshooting

### "Missing PKCE code verifier" Error
The session storage was cleared between redirect and callback. Ensure cookies/session storage are not being blocked.

### OAuth redirect URI mismatch
`NEXT_PUBLIC_HUMANITY_REDIRECT_URI` must match exactly what you registered in the Humanity Developer Portal. Check for trailing slashes and protocol (http vs https).

### Verification succeeds but task doesn't complete
Check browser console for blockchain errors. The task auto-completion happens in a `useEffect` after the OAuth callback redirect.

### Rate limit exceeded
Wait 60 minutes or adjust limits in `humanity-service.ts`.

## Migration from v1

If upgrading from v1 (API key approach):
1. Remove `HUMANITY_API_KEY` and `HUMANITY_API_URL` env vars
2. Add the new `NEXT_PUBLIC_HUMANITY_*` env vars
3. Apply the migration in [Database](#3-database)
4. Install `@humanity-org/connect-sdk` package
