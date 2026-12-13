/** Administrative actions recorded in the append-only audit trail. */
export const ADMIN_AUDIT_ACTIONS = [
  "ADMIN_ACCESS",
  "REPORT_VIEWED",
  "REPORT_CLAIMED",
  "REPORT_DECIDED",
  "SANCTION_APPLIED",
  "SANCTION_LIFTED",
  "BIO_REMOVED",
  "REVIEW_EXCLUDED",
  "APPEAL_DECIDED",
  "USER_VIEWED",
  "PROVIDER_VIEWED",
  "PROVIDER_HIDDEN",
  "SERVICE_HIDDEN",
  "CATALOG_HIDE_LIFTED",
  "CATEGORY_DISABLED",
  "CATEGORY_ENABLED",
] as const;
export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number];
export const ADMIN_AUDIT_TARGETS = [
  "ADMIN",
  "REPORT",
  "USER",
  "SANCTION",
  "APPEAL",
  "PROVIDER",
  "REQUEST",
  "SERVICE",
  "CATALOG_HIDE",
  "CATEGORY",
] as const;
export type AdminAuditTarget = (typeof ADMIN_AUDIT_TARGETS)[number];
export const ADMIN_AUDIT_LABELS: Record<AdminAuditAction, string> = {
  ADMIN_ACCESS: "Acesso ao painel administrativo",
  REPORT_VIEWED: "Denúncia consultada",
  REPORT_CLAIMED: "Denúncia assumida para análise",
  REPORT_DECIDED: "Denúncia decidida",
  SANCTION_APPLIED: "Sanção aplicada",
  SANCTION_LIFTED: "Sanção encerrada",
  BIO_REMOVED: "Texto do perfil removido",
  REVIEW_EXCLUDED: "Avaliação retirada da reputação",
  APPEAL_DECIDED: "Pedido de revisão decidido",
  USER_VIEWED: "Conta consultada",
  PROVIDER_VIEWED: "Prestador consultado",
  PROVIDER_HIDDEN: "Prestador ocultado do catálogo",
  SERVICE_HIDDEN: "Serviço ocultado do catálogo",
  CATALOG_HIDE_LIFTED: "Ocultação encerrada",
  CATEGORY_DISABLED: "Categoria desativada",
  CATEGORY_ENABLED: "Categoria reativada",
};
/** The signed-in administrator, as the admin panel sees it. */
export interface AdminProfile {
  id: string;
  displayName: string;
  email: string;
  grantedAt: string;
}
export interface AdminAuditEntry {
  id: string;
  actorName: string;
  action: AdminAuditAction;
  targetType: AdminAuditTarget;
  targetId: string | null;
  reason: string | null;
  createdAt: string;
}
export interface AdminAuditPage {
  items: AdminAuditEntry[];
  total: number;
  page: number;
  pageSize: number;
}

// ---- Catalog moderation and indicators (B6) ----
/** A hide applied by moderation: provider-wide when serviceId is null. */
export interface AdminCatalogHide {
  id: string;
  serviceId: string | null;
  serviceTitle: string | null;
  note: string;
  actorName: string;
  createdAt: string;
  liftedAt: string | null;
  liftNote: string | null;
  liftedByName: string | null;
}
export interface AdminProviderItem {
  id: string;
  userId: string;
  professionalName: string;
  accountName: string;
  email: string;
  /** Provider profile enabled (the provider's own switch, not moderation). */
  profileActive: boolean;
  accountActive: boolean;
  /** Active provider-wide hide, if any. */
  hidden: AdminCatalogHide | null;
  activeServices: number;
  createdAt: string;
}
export interface AdminProvidersPage {
  items: AdminProviderItem[];
  total: number;
  page: number;
  pageSize: number;
}
export interface AdminProviderService {
  id: string;
  title: string;
  categoryName: string;
  /** The provider's own switch. */
  isActive: boolean;
  categoryActive: boolean;
  hidden: AdminCatalogHide | null;
}
export interface AdminProviderDetail extends AdminProviderItem {
  bio: string | null;
  services: AdminProviderService[];
  areas: { city: string; state: string; isActive: boolean }[];
  /** Every hide ever applied to this provider or its services, newest first. */
  history: AdminCatalogHide[];
}
export interface AdminCategory {
  id: string;
  slug: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
  /** Services switched on by their providers in this category. */
  activeServices: number;
}
export interface CategoryStatusInput {
  active: boolean;
  note: string;
}
export interface AdminMetrics {
  generatedAt: string;
  accounts: { total: number; active: number; suspended: number };
  providers: { total: number; hidden: number };
  services: { hidden: number };
  categories: { total: number; inactive: number };
  reports: { open: number; inReview: number; decidedLast7Days: number };
  appeals: { open: number };
  requests: { createdLast7Days: number; completedLast7Days: number };
}
