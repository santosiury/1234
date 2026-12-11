import type { ReportReason, ReportStatus, ReportTarget } from "./moderation";
/** Phase 3.0 B4: what moderation can apply to an account. */
export const SANCTION_KINDS = ["WARNING", "SUSPENSION"] as const;
export type SanctionKind = (typeof SANCTION_KINDS)[number];
/** Public reason shown to the sanctioned account (the internal note is not). */
export const SANCTION_REASONS = [
  "OFFENSIVE_CONTENT",
  "FRAUD",
  "IMPERSONATION",
  "HARASSMENT",
  "SERVICE_NOT_PROVIDED",
  "TERMS_VIOLATION",
] as const;
export type SanctionReason = (typeof SANCTION_REASONS)[number];
export const SANCTION_REASON_LABELS: Record<SanctionReason, string> = {
  OFFENSIVE_CONTENT: "Conteúdo ofensivo ou impróprio",
  FRAUD: "Golpe ou fraude",
  IMPERSONATION: "Perfil falso ou se passando por outra pessoa",
  HARASSMENT: "Assédio ou comportamento abusivo",
  SERVICE_NOT_PROVIDED: "Serviço combinado não foi prestado",
  TERMS_VIOLATION: "Descumprimento das regras do Omini",
};
/** Fixed suspension lengths decided on 2026-12-10. */
export const SUSPENSION_DURATIONS = ["D7", "D30", "INDEFINITE"] as const;
export type SuspensionDuration = (typeof SUSPENSION_DURATIONS)[number];
export const SUSPENSION_DAYS: Record<SuspensionDuration, number | null> = {
  D7: 7,
  D30: 30,
  INDEFINITE: null,
};
export const SUSPENSION_DURATION_LABELS: Record<SuspensionDuration, string> = {
  D7: "7 dias",
  D30: "30 dias",
  INDEFINITE: "Por tempo indeterminado",
};
export const MODERATION_NOTE_MIN = 20;
export const MODERATION_NOTE_MAX = 1000;
export const APPEAL_MESSAGE_MIN = 20;
export const APPEAL_MESSAGE_MAX = 1000;
export const APPEAL_STATUSES = ["OPEN", "ACCEPTED", "REJECTED"] as const;
export type AppealStatus = (typeof APPEAL_STATUSES)[number];
export const APPEAL_STATUS_LABELS: Record<AppealStatus, string> = {
  OPEN: "Em análise",
  ACCEPTED: "Aceito",
  REJECTED: "Recusado",
};
/**
 * Returned with 403 ACCOUNT_SUSPENDED after a correct password. appealToken is
 * short-lived and only lets this account ask for a review of this suspension.
 */
export interface SuspensionNotice {
  reason: SanctionReason;
  createdAt: string;
  /** null = indefinite. */
  endsAt: string | null;
  appeal: { status: AppealStatus; createdAt: string } | null;
  appealToken: string | null;
}
export interface AppealInput {
  appealToken: string;
  message: string;
}
/** A warning the account has not acknowledged yet. */
export interface AccountNotice {
  id: string;
  reason: SanctionReason;
  createdAt: string;
}
// ---- Administrative side (used by the B6 panel) ----
export const REPORT_DECISIONS = ["UPHELD", "DISMISSED"] as const;
export type ReportDecision = (typeof REPORT_DECISIONS)[number];
export interface SanctionInput {
  kind: SanctionKind;
  reason: SanctionReason;
  /** Required for SUSPENSION, absent for WARNING. */
  duration?: SuspensionDuration;
}
export interface ReportDecisionInput {
  outcome: ReportDecision;
  note: string;
  /** Only when UPHELD. */
  sanction?: SanctionInput;
  /** Only when UPHELD and the reported account has a provider "Sobre". */
  removeBio?: boolean;
}
export interface DirectSanctionInput extends SanctionInput {
  note: string;
}
export interface LiftInput {
  note: string;
}
export interface AppealDecisionInput {
  accept: boolean;
  note: string;
}
export interface AdminReportItem {
  id: string;
  targetType: ReportTarget;
  reason: ReportReason;
  status: ReportStatus;
  reporterName: string;
  subjectName: string;
  subjectUserId: string;
  createdAt: string;
  resolvedAt: string | null;
}
export interface AdminReportsPage {
  items: AdminReportItem[];
  total: number;
  page: number;
  pageSize: number;
}
export interface AdminSanctionView {
  id: string;
  kind: SanctionKind;
  reason: SanctionReason;
  note: string;
  createdAt: string;
  endsAt: string | null;
  acknowledgedAt: string | null;
  liftedAt: string | null;
  liftNote: string | null;
  reportId: string | null;
  appeal: {
    id: string;
    status: AppealStatus;
    message: string;
    createdAt: string;
  } | null;
}
export interface AdminUserSummary {
  id: string;
  displayName: string;
  email: string;
  isActive: boolean;
  createdAt: string;
  providerName: string | null;
  reportsReceived: number;
  sanctions: AdminSanctionView[];
}
export interface AdminReportCase extends AdminReportItem {
  details: string | null;
  targetId: string;
  events: {
    action: string;
    fromStatus: ReportStatus | null;
    toStatus: ReportStatus;
    note: string | null;
    actorName: string;
    createdAt: string;
  }[];
  subject: AdminUserSummary;
  /** Present for request reports: the context moderation needs to decide. */
  request: {
    id: string;
    status: string;
    serviceTitle: string;
    createdAt: string;
    completedAt: string | null;
    /** The reported party's rating of the reporter in this request, if any. */
    subjectRating: { rating: number; comment: string | null } | null;
    /** Whether an upheld decision already excluded that rating. */
    excluded: boolean;
  } | null;
  /** Current public "Sobre" of the reported provider, if any. */
  subjectBio: string | null;
}
export interface AdminAppealItem {
  id: string;
  sanctionId: string;
  userId: string;
  userName: string;
  message: string;
  status: AppealStatus;
  createdAt: string;
  sanction: Pick<
    AdminSanctionView,
    "kind" | "reason" | "note" | "createdAt" | "endsAt"
  >;
}
export interface AdminAppealsPage {
  items: AdminAppealItem[];
  total: number;
  page: number;
  pageSize: number;
}
