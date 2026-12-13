import type {
  AdminCategory,
  AdminMetrics,
  AdminProviderDetail,
  AdminProvidersPage,
} from "@omini/shared";
export type HideResult = "OK" | "NOT_FOUND" | "SELF" | "ALREADY_HIDDEN";
/**
 * B6 catalog moderation and indicators. Every write runs in one transaction
 * together with its AdminAuditLog row.
 */
export abstract class CatalogModerationRepository {
  /** Name search (professional or account name); newest providers first. */
  abstract providers(
    q: string | null,
    page: number,
    pageSize: number,
  ): Promise<AdminProvidersPage>;
  /** Records PROVIDER_VIEWED. */
  abstract provider(
    providerId: string,
    adminId: string,
  ): Promise<AdminProviderDetail | null>;
  abstract hideProvider(
    providerId: string,
    adminId: string,
    note: string,
  ): Promise<HideResult>;
  abstract hideService(
    serviceId: string,
    adminId: string,
    note: string,
  ): Promise<HideResult>;
  abstract liftHide(
    hideId: string,
    adminId: string,
    note: string,
  ): Promise<{ providerId: string } | "NOT_FOUND" | "LIFTED">;
  abstract categories(): Promise<AdminCategory[]>;
  abstract setCategory(
    categoryId: string,
    adminId: string,
    active: boolean,
    note: string,
  ): Promise<"OK" | "NOT_FOUND" | "UNCHANGED">;
  abstract metrics(): Promise<AdminMetrics>;
}
