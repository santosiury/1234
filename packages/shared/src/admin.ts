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
  "FRAUD_SIGNALS_VIEWED",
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
  FRAUD_SIGNALS_VIEWED: "Sinais antifraude consultados",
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

// ---- Anti-fraud signals (B5): read-only hints, never automatic sanctions ----
/** Thresholds approved on 2026-12-12. */
export const FRAUD_SIGNAL_RULES = {
  /** Every signal except shared phones looks at this many past days. */
  windowDays: 30,
  /** Completed requests between the same client and provider... */
  pairCompletions: 3,
  /** ...inside this many days. */
  pairWindowDays: 7,
  /** A review written by an account younger than this is flagged. */
  newAccountReviewHours: 24,
  /** "New account" for the max-rating concentration signal. */
  newAccountDays: 7,
  /** Minimum max ratings received before the concentration counts. */
  maxRatingsMin: 3,
  /** Share (0–1) of those max ratings coming from new accounts. */
  maxRatingsNewShare: 0.5,
  /** Longest list returned per signal. */
  listLimit: 50,
} as const;
export interface AdminSignalAccount {
  id: string;
  displayName: string;
  createdAt: string;
  active: boolean;
}
/** Two or more accounts with the same mobile number (only the ending shown). */
export interface AdminSharedPhoneSignal {
  phoneEnding: string;
  accounts: AdminSignalAccount[];
}
/** A review between accounts that share a mobile number. Rating not shown. */
export interface AdminSharedPhoneReviewSignal {
  reviewId: string;
  requestId: string;
  author: AdminSignalAccount;
  subject: AdminSignalAccount;
  submittedAt: string;
}
export interface AdminFrequentPairSignal {
  client: AdminSignalAccount;
  provider: AdminSignalAccount;
  completed: number;
  firstCompletedAt: string;
  lastCompletedAt: string;
}
export interface AdminNewAccountReviewSignal {
  reviewId: string;
  requestId: string;
  author: AdminSignalAccount;
  subject: AdminSignalAccount;
  submittedAt: string;
  authorAgeHours: number;
}
export interface AdminNewAccountRatingsSignal {
  subject: AdminSignalAccount;
  maxRatings: number;
  fromNewAccounts: number;
}
export interface AdminFraudSignals {
  generatedAt: string;
  windowDays: number;
  sharedPhones: AdminSharedPhoneSignal[];
  sharedPhoneReviews: AdminSharedPhoneReviewSignal[];
  frequentPairs: AdminFrequentPairSignal[];
  newAccountReviews: AdminNewAccountReviewSignal[];
  newAccountRatings: AdminNewAccountRatingsSignal[];
}
