import { Hono } from "hono"

import { getAnalyticsData } from "@/app/actions/expenses"
import { parseAnalyticsDaysParam } from "@/lib/analytics/date-range"

export const analyticsRoutes = new Hono().get("/", async (context) => {
  const days = parseAnalyticsDaysParam(context.req.query("days") ?? null)
  const result = await getAnalyticsData(days)

  if ("error" in result) {
    const status = "code" in result && result.code === "FORBIDDEN_FEATURE" ? 403 : 400
    return context.json(result, status)
  }

  return context.json(result)
})
