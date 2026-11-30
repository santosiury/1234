import type { AuthUser, ExperienceMode } from "@omini/shared";
import { requestIntent } from "../requests/intent";
export function entryIntentMode(
  path: string,
  params: Record<string, unknown>,
): ExperienceMode | null {
  if (path === "/client" || path.startsWith("/client/")) return "client";
  if (path === "/provider" || path.startsWith("/provider/")) return "provider";
  if (path === "/service-request/new") return "client";
  if (["/login", "/register", "/service-request/resume"].includes(path)) {
    const intent = requestIntent(params);
    if (intent.requestProvider || intent.requestReturn === "sent")
      return "client";
    if (intent.requestReturn === "received") return "provider";
    return intent.requestSide ?? null;
  }
  return null;
}
/** No catalog fetch. An absent projection from an older API keeps legacy entry. */
export function initialExperience(
  user: AuthUser | null,
): ExperienceMode | null {
  if (
    user?.profiles.provider &&
    (!user.profiles.client || user.hasProviderServices === true)
  )
    return "provider";
  return user?.profiles.client ? "client" : null;
}
