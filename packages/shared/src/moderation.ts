/**
 * What a report is about. REQUEST_USER points at the request id.
 * Reviews are never disputed directly: the person rated cannot see the rating.
 * Reporting what happened in the request is the way to contest it (B4 drops the
 * reported party's rating from the reporter's reputation when upheld).
 */
export const REPORT_TARGETS = ["PROVIDER", "REQUEST_USER"] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];
export const REPORT_REASONS = [
  "OFFENSIVE_CONTENT",
  "FRAUD",
  "IMPERSONATION",
  "HARASSMENT",
  "SERVICE_NOT_PROVIDED",
  "OTHER",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_STATUSES = [
  "OPEN",
  "IN_REVIEW",
  "UPHELD",
  "DISMISSED",
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  OFFENSIVE_CONTENT: "Conteúdo ofensivo ou impróprio",
  FRAUD: "Golpe ou fraude",
  IMPERSONATION: "Perfil falso ou se passando por outra pessoa",
  HARASSMENT: "Assédio ou comportamento abusivo",
  SERVICE_NOT_PROVIDED: "Serviço combinado não foi prestado",
  OTHER: "Outro motivo",
};
export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  OPEN: "Recebida",
  IN_REVIEW: "Em análise",
  UPHELD: "Procedente",
  DISMISSED: "Improcedente",
};
/** Reasons accepted for each target; the API rejects any other combination. */
export const REPORT_REASONS_BY_TARGET: Record<
  ReportTarget,
  readonly ReportReason[]
> = {
  PROVIDER: ["OFFENSIVE_CONTENT", "FRAUD", "IMPERSONATION", "OTHER"],
  REQUEST_USER: [
    "HARASSMENT",
    "FRAUD",
    "OFFENSIVE_CONTENT",
    "SERVICE_NOT_PROVIDED",
    "OTHER",
  ],
};
/** Reasons that need a written explanation of at least 20 characters. */
export const REPORT_DETAILS_REQUIRED: readonly ReportReason[] = ["OTHER"];
export const REPORT_DETAILS_MIN = 20;
export const REPORT_DETAILS_MAX = 1000;
export const REPORT_DAILY_LIMIT = 10;
export interface ReportInput {
  targetType: ReportTarget;
  targetId: string;
  reason: ReportReason;
  details?: string;
}
/** The reporter's own view: never includes who else reported or any sanction. */
export interface ReportView {
  id: string;
  targetType: ReportTarget;
  targetName: string;
  reason: ReportReason;
  status: ReportStatus;
  createdAt: string;
  resolvedAt: string | null;
}
export interface ReportsPage {
  items: ReportView[];
  total: number;
  page: number;
  pageSize: number;
}
/** Block a provider (from the catalog) or the other participant of a request. */
export type BlockInput = { providerId: string } | { requestId: string };
export interface BlockView {
  id: string;
  name: string;
  createdAt: string;
}
export const BLOCK_ACTIVE_LIMIT = 200;
