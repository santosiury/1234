/** Administrative actions recorded in the append-only audit trail. */
export const ADMIN_AUDIT_ACTIONS = ["ADMIN_ACCESS"] as const;
export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number];
export const ADMIN_AUDIT_TARGETS = ["ADMIN"] as const;
export type AdminAuditTarget = (typeof ADMIN_AUDIT_TARGETS)[number];
export const ADMIN_AUDIT_LABELS: Record<AdminAuditAction, string> = {
  ADMIN_ACCESS: "Acesso ao painel administrativo",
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
