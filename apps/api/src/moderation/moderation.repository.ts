import type {
  BlockView,
  ReportReason,
  ReportTarget,
  ReportView,
  ReportsPage,
  RequestStatus,
} from "@omini/shared";
export interface ProviderTarget {
  userId: string;
  name: string;
}
export interface RequestTarget {
  clientUserId: string;
  providerUserId: string;
  clientName: string;
  providerName: string;
  status: RequestStatus;
}
export interface NewReport {
  reporterId: string;
  subjectUserId: string;
  targetType: ReportTarget;
  targetId: string;
  targetName: string;
  reason: ReportReason;
  details: string | null;
}
export abstract class ModerationRepository {
  /** Existing provider profile of an active account (public or not). */
  abstract providerTarget(profileId: string): Promise<ProviderTarget | null>;
  abstract requestTarget(requestId: string): Promise<RequestTarget | null>;
  abstract reportsSince(reporterId: string, since: Date): Promise<number>;
  /** Report + CREATED event atomically; DUPLICATE when one is already open. */
  abstract createReport(input: NewReport): Promise<ReportView | "DUPLICATE">;
  abstract myReports(
    userId: string,
    page: number,
    pageSize: number,
  ): Promise<ReportsPage>;
  abstract activeBlocks(blockerId: string): Promise<BlockView[]>;
  /** Idempotent: an existing active block is returned unchanged. */
  abstract block(
    blockerId: string,
    blockedId: string,
    name: string,
  ): Promise<BlockView>;
  /** Only sets removedAt on the caller's own active block. */
  abstract unblock(blockerId: string, blockId: string): Promise<boolean>;
}
