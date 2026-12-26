// ── Error handling ───────────────────────────────────────────────────────────

export type GenerationStage = 'planning' | 'generating' | 'validating'
export type GenerationErrorCategory =
  | 'rate_limit'
  | 'api_error'
  | 'validation'
  | 'network'
  | 'config'
  | 'timeout'
  | 'sign_in'
  | 'daily_limit'
  | 'unknown'

/**
 * What the page is told when a draft fails. The server action RETURNS this: Next.js replaces the
 * message of an error thrown by a server action in production, so a thrown one would never be read.
 */
export interface CampaignGenerationErrorData {
  stage: GenerationStage
  category: GenerationErrorCategory
  userMessage: string
  retryable: boolean
}

export class CampaignGenerationError extends Error {
  public readonly data: CampaignGenerationErrorData

  constructor({ cause, ...data }: CampaignGenerationErrorData & { cause?: unknown }) {
    super(data.userMessage, { cause })
    this.name = 'CampaignGenerationError'
    this.data = data
  }
}

/**
 * Inspect a raw error from the AI SDK and translate it into a
 * user-friendly CampaignGenerationError.
 */
export function wrapAIError(
  raw: unknown,
  stage: GenerationStage,
): CampaignGenerationError {
  if (raw instanceof CampaignGenerationError) return raw
  const err = raw as any
  const message: string = err?.message ?? String(raw)
  const statusCode: number | undefined =
    err?.statusCode ?? err?.lastError?.statusCode ?? err?.data?.error?.code

  // 0) Our own time limit (AbortSignal.timeout on the call). Checked first: an abort can also
  //    surface with network-ish wording ("ETIMEDOUT"), but the right advice is different.
  if (isTimeoutError(raw)) {
    return new CampaignGenerationError({
      stage,
      category: 'timeout',
      userMessage:
        'The AI took too long to respond. Try again, or create the campaign manually.',
      retryable: true,
      cause: raw,
    })
  }

  // 1) Rate-limit / overloaded (429, 503)
  if (
    statusCode === 429 ||
    statusCode === 503 ||
    message.includes('high demand') ||
    message.includes('rate limit') ||
    message.includes('quota') ||
    message.includes('UNAVAILABLE') ||
    message.includes('overloaded') ||
    message.includes('Too Many Requests')
  ) {
    return new CampaignGenerationError({
      stage,
      category: 'rate_limit',
      userMessage:
        'The AI service is currently experiencing high demand. Please wait a minute and try again.',
      retryable: true,
      cause: raw,
    })
  }

  // 2) Auth / API key issues (401, 403)
  if (
    statusCode === 401 ||
    statusCode === 403 ||
    message.includes('API key') ||
    message.includes('authentication') ||
    message.includes('permission') ||
    message.includes('PERMISSION_DENIED')
  ) {
    return new CampaignGenerationError({
      stage,
      category: 'config',
      userMessage:
        'AI service authentication failed. Please contact the site administrator.',
      retryable: false,
      cause: raw,
    })
  }

  // 3) Network errors
  if (
    message.includes('fetch failed') ||
    message.includes('ECONNREFUSED') ||
    message.includes('ETIMEDOUT') ||
    message.includes('network') ||
    message.includes('ENOTFOUND') ||
    err?.code === 'UND_ERR_CONNECT_TIMEOUT'
  ) {
    return new CampaignGenerationError({
      stage,
      category: 'network',
      userMessage:
        'Could not connect to the AI service. Please check your internet connection and try again.',
      retryable: true,
      cause: raw,
    })
  }

  // 4) Zod / validation errors
  if (
    err?.name === 'ZodError' ||
    message.includes('validation') ||
    message.includes('ZodError')
  ) {
    return new CampaignGenerationError({
      stage,
      category: 'validation',
      userMessage:
        'The AI generated an invalid response. Please try again with a more detailed project description.',
      retryable: true,
      cause: raw,
    })
  }

  // 5) Generic server errors (500, 502, 504)
  if (statusCode && statusCode >= 500) {
    return new CampaignGenerationError({
      stage,
      category: 'api_error',
      userMessage:
        'The AI service encountered a server error. Please try again in a moment.',
      retryable: true,
      cause: raw,
    })
  }

  // 6) Unknown
  return new CampaignGenerationError({
    stage,
    category: 'unknown',
    userMessage:
      'Something went wrong while generating your campaign. Please try again.',
    retryable: true,
    cause: raw,
  })
}

/** True for an AbortSignal.timeout() firing, however the SDK/fetch chose to wrap it. */
export function isTimeoutError(raw: unknown): boolean {
  const err = raw as any
  const names = [err?.name, err?.cause?.name, err?.lastError?.name]
  if (names.includes('TimeoutError') || names.includes('AbortError')) return true
  const message: string = err?.message ?? ''
  return /aborted due to timeout|operation was aborted|signal timed out/i.test(message)
}
