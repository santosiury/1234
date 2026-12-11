import type {
  AdminAuditAction,
  AdminAuditPage,
  AdminAuditTarget,
  AdminProfile,
} from "@omini/shared";
export interface AdminAuditInput {
  actorId: string;
  action: AdminAuditAction;
  targetType: AdminAuditTarget;
  targetId?: string | null;
  reason?: string | null;
}
export abstract class AdminRepository {
  /** Active grant for an active account; null means no administrative access. */
  abstract activeAdmin(userId: string): Promise<AdminProfile | null>;
  /** Append-only: there is no update or delete counterpart. */
  abstract record(entry: AdminAuditInput): Promise<void>;
  abstract audit(page: number, pageSize: number): Promise<AdminAuditPage>;
}
