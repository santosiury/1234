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
