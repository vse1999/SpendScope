import {
  getCurrentUserCompanyAccess as getSharedCurrentUserCompanyAccess,
  getCurrentUserCompanyId as getSharedCurrentUserCompanyId,
  type CurrentUserCompanyAccess,
} from "@/lib/actions/context";

export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;

export async function getCurrentUserCompanyAccess(): Promise<CurrentUserCompanyAccess> {
  return getSharedCurrentUserCompanyAccess();
}

export async function getCurrentUserCompanyId(): Promise<string | null> {
  return getSharedCurrentUserCompanyId();
}
