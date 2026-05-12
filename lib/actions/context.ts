import { cache } from "react"
import { UserRole } from "@prisma/client"

import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"

export type CurrentUserCompanyAccess =
  | { state: "ready"; userId: string; companyId: string; role: UserRole }
  | { state: "unauthenticated" | "without-company" }

const getCachedCurrentUserCompanyAccess = cache(async (): Promise<CurrentUserCompanyAccess> => {
  const session = await auth()

  if (!session?.user?.id) {
    return { state: "unauthenticated" }
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, companyId: true, role: true },
  })

  if (!user?.companyId) {
    return { state: "without-company" }
  }

  return {
    state: "ready",
    userId: user.id,
    companyId: user.companyId,
    role: user.role,
  }
})

export async function getCurrentUserCompanyAccess(): Promise<CurrentUserCompanyAccess> {
  return getCachedCurrentUserCompanyAccess()
}

export async function getCurrentUserCompanyContext(): Promise<
  { userId: string; companyId: string; role: UserRole } | null
> {
  const access = await getCachedCurrentUserCompanyAccess()

  if (access.state !== "ready") {
    return null
  }

  return {
    userId: access.userId,
    companyId: access.companyId,
    role: access.role,
  }
}

export async function getCurrentUserCompanyId(): Promise<string | null> {
  const access = await getCachedCurrentUserCompanyAccess()
  return access.state === "ready" ? access.companyId : null
}
