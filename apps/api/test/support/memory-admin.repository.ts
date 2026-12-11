import type { AdminAuditEntry, AdminProfile } from "@omini/shared";
import {
  AdminAuditInput,
  AdminRepository,
} from "../../src/admin/admin.repository";
// Test double only: production uses SQL Server through PrismaAdminRepository.
export class MemoryAdminRepository extends AdminRepository {
  grants = new Map<string, AdminProfile>();
  entries: (AdminAuditEntry & { actorId: string })[] = [];
  fail = false;
  async activeAdmin(userId: string) {
    if (this.fail) throw Error("database offline");
    return this.grants.get(userId) ?? null;
  }
  async record(entry: AdminAuditInput) {
    if (this.fail) throw Error("database offline");
    this.entries.push({
      id: `audit-${this.entries.length + 1}`,
      actorId: entry.actorId,
      actorName: this.grants.get(entry.actorId)?.displayName ?? "?",
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId ?? null,
      reason: entry.reason ?? null,
      createdAt: new Date(Date.now() + this.entries.length).toISOString(),
    });
  }
  async audit(page: number, pageSize: number) {
    const sorted = [...this.entries].reverse();
    return {
      total: sorted.length,
      page,
      pageSize,
      items: sorted
        .slice((page - 1) * pageSize, page * pageSize)
        .map((entry) => {
          const copy: Partial<typeof entry> = { ...entry };
          delete copy.actorId;
          return copy as AdminAuditEntry;
        }),
    };
  }
}
