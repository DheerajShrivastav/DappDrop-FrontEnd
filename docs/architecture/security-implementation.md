# Signing in, and who may change a campaign's images

There is one way to sign in: the wallet sign-in session (Sign-In with Ethereum, EIP-4361). Every
route that needs to know the wallet reads that session through `verifyWalletSession()` in
`src/app/lib/dal.ts`. No request carries its own signature.

## Signing in

1. `GET /api/auth/nonce` returns a code and sets the `siwe-nonce` cookie. The cookie holds the code,
   its expiry (10 minutes) and an HMAC made with `NEXTAUTH_SECRET` (`src/lib/siwe-nonce.ts`).
2. The wallet signs the EIP-4361 message with that code in it (`src/lib/wallet-auth.ts`).
3. `POST /api/auth/verify` accepts only a code this server issued in the last 10 minutes, checks the
   site, the network and the signature, clears the code cookie and sets the `siwe-session` cookie.

Nothing is stored for the code, so it works across instances. When a session has expired,
`ensureSession()` in `src/lib/wallet-auth.ts` signs in again with the connected wallet.

## Saving a campaign's cover and details

`POST /api/campaigns/[campaignId]/image` (and `DELETE`, which removes the cover):

| Check | Refusal |
| --- | --- |
| There is a sign-in session | 401 |
| The contract says this wallet hosts the campaign (`src/lib/require-host.ts`) | 403, or 503 if the chain can't be read |
| `imageUrl` is an https link | 400 |
| An uploaded file comes with its upload token | 403 |
| `humanityGated` and `allocationPolicy` change only while the campaign is a draft | 409 |

Campaign numbers start again with every deployment. A stored row whose `contractAddress` isn't the
current contract belongs to an earlier one, so saving replaces every field of it.

```json
{
  "imageUrl": "https://<app id>.ufs.sh/f/<key>",
  "uploadToken": "…",
  "shortDescription": "…",
  "longDescription": "…"
}
```

## Uploaded files

Uploading needs the session (`src/app/api/uploadthing/core.ts`). A finished upload returns
`{ url, token }`. The token is an HMAC over the uploader's wallet and the file key
(`src/lib/upload-token.ts`), so it counts only for that wallet and that file.

- Saving the file as a cover needs the token, unless it's already that campaign's cover. A link to an
  image on another site needs none.
- `POST /api/uploadthing/cleanup` (`{ imageUrl, uploadToken }`) needs the session and the token.
- When a cover changes, the earlier file is deleted after the new details are saved, unless another
  campaign still shows it.

`extractFileKeyFromUrl()` in `src/lib/cover-image.ts` decides what counts as an uploaded file, both
for asking for a token and for deleting: `https://<app id>.ufs.sh/f/<key>` or
`https://utfs.io/f/<key>`, with the host matched exactly or by suffix.

## Tests

`npm run test:unit` covers the code cookie, the upload token, the link parser and the wizard's last
step (`siwe-nonce`, `upload-token`, `cover-image`, `campaign-save`).
