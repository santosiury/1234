import type {
  AdminAppealsPage,
  AdminReportCase,
  AdminReportsPage,
  AdminUserSummary,
  AppealStatus,
  ReportDecision,
  ReportStatus,
  SanctionKind,
  SanctionReason,
} from "@omini/shared";
export interface SanctionCommand {
  kind: SanctionKind;
  reason: SanctionReason;
  /** SUSPENSION only: null = indefinite. */
  days: number | null;
}
export interface DecisionCommand {
  reportId: string;
  adminId: string;
  outcome: ReportDecision;
  note: string;
  sanction?: SanctionCommand;
  removeBio?: boolean;
}
export type DecisionResult =
  "OK" | "NOT_FOUND" | "RESOLVED" | "SELF" | "ALREADY_SUSPENDED" | "NO_BIO";
/**
 * Administrative side of B4. Every write runs in one transaction together with
 * its AdminAuditLog rows, so a decision and its trail never diverge.
 */
export abstract class AdminModerationRepository {
  abstract reports(
    status: ReportStatus | null,
    page: number,
    pageSize: number,
  ): Promise<AdminReportsPage>;
  /** Records REPORT_VIEWED for the reading administrator. */
  abstract reportCase(
    reportId: string,
    adminId: string,
  ): Promise<AdminReportCase | null>;
  abstract claim(
    reportId: string,
    adminId: string,
  ): Promise<"OK" | "NOT_FOUND" | "RESOLVED" | "SELF">;
  abstract decide(command: DecisionCommand): Promise<DecisionResult>;
  /** Records USER_VIEWED. Lookup by id or by exact e-mail. */
  abstract user(
    query: { id: string } | { email: string },
    adminId: string,
  ): Promise<AdminUserSummary | null>;
  abstract sanction(
    userId: string,
    adminId: string,
    command: SanctionCommand & { note: string },
  ): Promise<"OK" | "NOT_FOUND" | "SELF" | "ALREADY_SUSPENDED">;
  abstract lift(
    sanctionId: string,
    adminId: string,
    note: string,
  ): Promise<{ userId: string } | "NOT_FOUND" | "LIFTED">;
  abstract appeals(
    status: AppealStatus | null,
    page: number,
    pageSize: number,
  ): Promise<AdminAppealsPage>;
  abstract decideAppeal(
    appealId: string,
    adminId: string,
    accept: boolean,
    note: string,
  ): Promise<{ userId: string } | "NOT_FOUND" | "DECIDED" | "SELF">;
}
