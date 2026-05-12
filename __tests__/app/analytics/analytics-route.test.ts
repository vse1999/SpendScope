import { getAnalyticsData } from "@/app/actions/expenses"
import { api } from "@/api"

jest.mock("@/app/actions/expenses", () => ({
  getAnalyticsData: jest.fn(),
}))

const mockGetAnalyticsData = jest.mocked(getAnalyticsData)

describe("analytics route", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("falls back invalid day params to the default preset", async () => {
    mockGetAnalyticsData.mockResolvedValue({
      data: {
        categoryDistribution: [],
        monthlyTrend: [],
        summary: {
          totalAmount: 0,
          totalCount: 0,
          averageExpense: 0,
          startDate: "2026-01-01T00:00:00.000Z",
          endDate: "2026-03-31T23:59:59.999Z",
        },
        userSpending: [],
      },
    })

    const response = await api.request("/api/analytics?days=12")

    expect(mockGetAnalyticsData).toHaveBeenCalledWith(90)
    expect(response.status).toBe(200)
  })

  it("returns forbidden feature responses with a 403 status", async () => {
    mockGetAnalyticsData.mockResolvedValue({
      error: "Upgrade required",
      code: "FORBIDDEN_FEATURE",
    })

    const response = await api.request("/api/analytics?days=30")

    expect(mockGetAnalyticsData).toHaveBeenCalledWith(30)
    await expect(response.json()).resolves.toEqual({
      error: "Upgrade required",
      code: "FORBIDDEN_FEATURE",
    })
    expect(response.status).toBe(403)
  })
})
