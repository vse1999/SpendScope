import { Ratelimit } from "@upstash/ratelimit"
import { Redis } from "@upstash/redis"
import { headers } from "next/headers"

export const RATE_LIMITS = {
  auth: { requests: 5, window: "1m" },
  api: { requests: 100, window: "1m" },
  webhook: { requests: 1000, window: "1m" },
  action: { requests: 30, window: "1m" },
} as const

export const RATE_LIMIT_KEY_PREFIXES = {
  api: "ratelimit:api",
  auth: "ratelimit:auth",
  action: "ratelimit:action",
  webhook: "ratelimit:webhook",
} as const

export const RATE_LIMIT_HEADERS = {
  remaining: "X-RateLimit-Remaining",
  limit: "X-RateLimit-Limit",
  reset: "X-RateLimit-Reset",
  retryAfter: "Retry-After",
} as const

export type RateLimitTier = keyof typeof RATE_LIMITS

export interface RateLimitConfig {
  requests: number
  window: string
}

export interface RateLimitOptions {
  tier: RateLimitTier
  keyPrefix?: string
}

export interface RateLimitResult {
  allowed: boolean
  limit: number
  remaining: number
  resetTime: number
  retryAfter: number
}

interface MemoryRateLimitEntry {
  count: number
  resetTime: number
}

export interface WithRateLimitOptions {
  tier: RateLimitTier
  keyPrefix?: string
  identifier?: () => string | Promise<string>
  errorMessage?: string
  onRateLimit?: (result: RateLimitResult & { allowed: false }) => Error
}

const memoryStore = new Map<string, MemoryRateLimitEntry>()
const upstashLimiters = new Map<string, Ratelimit>()

export const DEFAULT_RATE_LIMIT_OPTIONS: RateLimitOptions = {
  tier: "api",
  keyPrefix: RATE_LIMIT_KEY_PREFIXES.api,
}

export class RateLimitError extends Error {
  readonly retryAfter: number
  readonly resetTime: number

  constructor(message: string, retryAfter: number, resetTime: number) {
    super(message)
    this.name = "RateLimitError"
    this.retryAfter = retryAfter
    this.resetTime = resetTime
  }
}

export function parseWindowToMs(window: string): number {
  const match = window.match(/^(\d+)([smhd])$/)
  if (!match) {
    throw new Error(`Invalid window format: ${window}. Expected format: 1m, 1h, 1d`)
  }

  const [, value, unit] = match
  const numericValue = Number.parseInt(value, 10)

  switch (unit) {
    case "s":
      return numericValue * 1000
    case "m":
      return numericValue * 60 * 1000
    case "h":
      return numericValue * 60 * 60 * 1000
    case "d":
      return numericValue * 24 * 60 * 60 * 1000
    default:
      throw new Error(`Invalid time unit: ${unit}`)
  }
}

export function getRateLimitConfig(tier: RateLimitTier): RateLimitConfig {
  return RATE_LIMITS[tier]
}

export function isRedisConfigured(): boolean {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN)
}

export async function checkRateLimit(
  identifier: string,
  options: Partial<RateLimitOptions> = {}
): Promise<RateLimitResult> {
  const tier = options.tier ?? DEFAULT_RATE_LIMIT_OPTIONS.tier
  const config = getRateLimitConfig(tier)
  const keyPrefix = options.keyPrefix ?? RATE_LIMIT_KEY_PREFIXES[tier]

  if (isRedisConfigured()) {
    try {
      return await checkUpstashRateLimit(identifier, keyPrefix, config)
    } catch (error) {
      console.warn(
        "[rate-limit] Upstash rate limit failed; falling back to process-local memory.",
        error instanceof Error ? error.message : "Unknown error"
      )
    }
  }

  return checkMemoryRateLimit(`${keyPrefix}:${identifier}`, config)
}

export async function getRateLimitStatus(
  identifier: string,
  options: Partial<RateLimitOptions> = {}
): Promise<Omit<RateLimitResult, "allowed" | "retryAfter">> {
  const tier = options.tier ?? DEFAULT_RATE_LIMIT_OPTIONS.tier
  const config = getRateLimitConfig(tier)
  const keyPrefix = options.keyPrefix ?? RATE_LIMIT_KEY_PREFIXES[tier]
  const key = `${keyPrefix}:${identifier}`
  const entry = memoryStore.get(key)
  const now = Date.now()

  if (!entry || entry.resetTime <= now) {
    return {
      limit: config.requests,
      remaining: config.requests,
      resetTime: now + parseWindowToMs(config.window),
    }
  }

  return {
    limit: config.requests,
    remaining: Math.max(0, config.requests - entry.count),
    resetTime: entry.resetTime,
  }
}

export async function resetRateLimit(
  identifier: string,
  options: Partial<RateLimitOptions> = {}
): Promise<void> {
  const tier = options.tier ?? DEFAULT_RATE_LIMIT_OPTIONS.tier
  const keyPrefix = options.keyPrefix ?? RATE_LIMIT_KEY_PREFIXES[tier]
  memoryStore.delete(`${keyPrefix}:${identifier}`)
}

export function createRateLimitHeaders(result: RateLimitResult): Record<string, string> {
  const headersRecord: Record<string, string> = {
    [RATE_LIMIT_HEADERS.limit]: String(result.limit),
    [RATE_LIMIT_HEADERS.remaining]: String(result.remaining),
    [RATE_LIMIT_HEADERS.reset]: String(Math.ceil(result.resetTime / 1000)),
  }

  if (!result.allowed) {
    headersRecord[RATE_LIMIT_HEADERS.retryAfter] = String(result.retryAfter)
  }

  return headersRecord
}

export function withRateLimit<T extends (...args: unknown[]) => Promise<unknown>>(
  action: T,
  options: WithRateLimitOptions
): T {
  const {
    tier,
    keyPrefix = RATE_LIMIT_KEY_PREFIXES[tier],
    identifier = defaultIdentifierFromHeaders,
    errorMessage = "Too many requests. Please try again later.",
    onRateLimit,
  } = options

  return (async (...args: Parameters<T>): Promise<Awaited<ReturnType<T>>> => {
    const result = await checkRateLimit(await identifier(), { tier, keyPrefix })

    if (!result.allowed) {
      const blockedResult: RateLimitResult & { allowed: false } = {
        ...result,
        allowed: false,
      }

      if (onRateLimit) {
        throw onRateLimit(blockedResult)
      }

      throw new RateLimitError(errorMessage, blockedResult.retryAfter, blockedResult.resetTime)
    }

    return (await action(...args)) as Awaited<ReturnType<T>>
  }) as T
}

export function createRateLimitPreset(
  presetOptions: Omit<WithRateLimitOptions, "errorMessage" | "onRateLimit">
): <T extends (...args: unknown[]) => Promise<unknown>>(
  action: T,
  overrideOptions?: Partial<Pick<WithRateLimitOptions, "errorMessage" | "onRateLimit">>
) => T {
  return <T extends (...args: unknown[]) => Promise<unknown>>(
    action: T,
    overrideOptions?: Partial<Pick<WithRateLimitOptions, "errorMessage" | "onRateLimit">>
  ): T => {
    return withRateLimit(action, {
      ...presetOptions,
      ...overrideOptions,
    })
  }
}

export function withUserRateLimit<T extends (...args: unknown[]) => Promise<unknown>>(
  action: T,
  options: Pick<WithRateLimitOptions, "tier" | "errorMessage" | "onRateLimit">
): T {
  return withRateLimit(action, {
    ...options,
    identifier: defaultIdentifierFromHeaders,
  })
}

export function withIPRateLimit<T extends (...args: unknown[]) => Promise<unknown>>(
  action: T,
  options: Pick<WithRateLimitOptions, "tier" | "errorMessage" | "onRateLimit">
): T {
  return withRateLimit(action, {
    ...options,
    identifier: defaultIdentifierFromHeaders,
  })
}

export function isRateLimitError(error: unknown): error is RateLimitError {
  return error instanceof RateLimitError
}

export function getRateLimitInfo(error: unknown): {
  retryAfter: number
  resetTime: number
} | null {
  if (!isRateLimitError(error)) {
    return null
  }

  return {
    retryAfter: error.retryAfter,
    resetTime: error.resetTime,
  }
}

function checkMemoryRateLimit(key: string, config: RateLimitConfig): RateLimitResult {
  const now = Date.now()
  const windowMs = parseWindowToMs(config.window)
  const currentEntry = memoryStore.get(key)
  const entry =
    currentEntry && currentEntry.resetTime > now
      ? currentEntry
      : { count: 0, resetTime: now + windowMs }

  entry.count += 1
  memoryStore.set(key, entry)

  const remaining = Math.max(0, config.requests - entry.count)
  const allowed = entry.count <= config.requests

  return {
    allowed,
    limit: config.requests,
    remaining,
    resetTime: entry.resetTime,
    retryAfter: allowed ? 0 : Math.ceil((entry.resetTime - now) / 1000),
  }
}

async function checkUpstashRateLimit(
  identifier: string,
  keyPrefix: string,
  config: RateLimitConfig
): Promise<RateLimitResult> {
  const limiter = getUpstashLimiter(keyPrefix, config)
  const result = await limiter.limit(identifier)

  return {
    allowed: result.success,
    limit: result.limit,
    remaining: result.remaining,
    resetTime: result.reset,
    retryAfter: result.success ? 0 : Math.max(1, Math.ceil((result.reset - Date.now()) / 1000)),
  }
}

function getUpstashLimiter(keyPrefix: string, config: RateLimitConfig): Ratelimit {
  const cacheKey = `${keyPrefix}:${config.requests}:${config.window}`
  const existingLimiter = upstashLimiters.get(cacheKey)
  if (existingLimiter) {
    return existingLimiter
  }

  const limiter = new Ratelimit({
    redis: Redis.fromEnv(),
    limiter: Ratelimit.slidingWindow(config.requests, toUpstashDuration(config.window)),
    prefix: keyPrefix,
  })
  upstashLimiters.set(cacheKey, limiter)
  return limiter
}

function toUpstashDuration(window: string): `${number} ${"s" | "m" | "h" | "d"}` {
  const match = window.match(/^(\d+)([smhd])$/)
  if (!match) {
    throw new Error(`Invalid window format: ${window}. Expected format: 1m, 1h, 1d`)
  }

  const amount = Number.parseInt(match[1], 10)
  const unit = match[2] as "s" | "m" | "h" | "d"

  return `${amount} ${unit}`
}

async function defaultIdentifierFromHeaders(): Promise<string> {
  const headersList = await headers()
  const forwardedFor = headersList.get("x-forwarded-for")
  const realIp = headersList.get("x-real-ip")

  return forwardedFor?.split(",")[0]?.trim() ?? realIp ?? "unknown"
}
