/**
 * Which cover image links are accepted, and which of them are files uploaded here. Pure, so the
 * wizard, the API routes and the tests share one answer.
 */

/** Uploads are served from `https://<app id>.ufs.sh/f/<key>`; older ones from `https://utfs.io/f/<key>`. */
const UPLOAD_HOST = 'utfs.io'
const UPLOAD_HOST_SUFFIX = '.ufs.sh'

/**
 * The storage key of an uploaded file, or null when the link isn't to one.
 *
 * This decides both that saving a link needs its upload token and that a file may be deleted
 * (api/campaigns/[campaignId]/image, api/uploadthing/cleanup), so the two always agree.
 */
export function extractFileKeyFromUrl(url: string): string | null {
  if (!isHttpsUrl(url)) return null
  const { hostname, pathname } = new URL(url)
  if (hostname !== UPLOAD_HOST && !hostname.endsWith(UPLOAD_HOST_SUFFIX)) return null
  return /^\/f\/([^/]+)$/.exec(pathname)?.[1] ?? null
}

export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}
