import { Hono } from "hono"
import { logger } from "hono/logger"
import { requestId } from "hono/request-id"
import { secureHeaders } from "hono/secure-headers"

import { analyticsRoutes } from "@/api/routes/analytics"

export const api = new Hono()
  .basePath("/api")
  .use("*", requestId())
  .use("*", logger())
  .use("*", secureHeaders())
  .route("/analytics", analyticsRoutes)

export type ApiType = typeof api
