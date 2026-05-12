import { checkRateLimit, createRateLimitHeaders } from "@/lib/rate-limit"

describe("rate-limit", () => {
  const originalRedisUrl = process.env.UPSTASH_REDIS_REST_URL
  const originalRedisToken = process.env.UPSTASH_REDIS_REST_TOKEN

  beforeEach(() => {
    delete process.env.UPSTASH_REDIS_REST_URL
    delete process.env.UPSTASH_REDIS_REST_TOKEN
  })

  afterAll(() => {
    process.env.UPSTASH_REDIS_REST_URL = originalRedisUrl
    process.env.UPSTASH_REDIS_REST_TOKEN = originalRedisToken
  })

  it("enforces auth limits with the process-local fallback when Redis is not configured", async () => {
    const identifier = `memory-user-${Date.now()}`

    for (let index = 0; index < 5; index += 1) {
      const result = await checkRateLimit(identifier, { tier: "auth" })
      expect(result.allowed).toBe(true)
    }

    const blockedResult = await checkRateLimit(identifier, { tier: "auth" })
    expect(blockedResult.allowed).toBe(false)
    expect(blockedResult.retryAfter).toBeGreaterThan(0)
  })

  it("creates standard rate limit headers", async () => {
    const result = await checkRateLimit(`headers-user-${Date.now()}`, { tier: "api" })

    expect(createRateLimitHeaders(result)).toEqual(
      expect.objectContaining({
        "X-RateLimit-Limit": "100",
        "X-RateLimit-Remaining": "99",
      })
    )
  })
})
