import { Inject, Injectable } from "@nestjs/common";
import type { AdminProfile } from "@omini/shared";
import { ApiError } from "../api-error";
import { AdminAuditInput, AdminRepository } from "./admin.repository";
export const adminRequired = () =>
  new ApiError(403, "ADMIN_REQUIRED", "Acesso restrito a administradores.");
@Injectable()
export class AdminService {
  constructor(
    @Inject(AdminRepository) private readonly repository: AdminRepository,
  ) {}
  private async run<T>(operation: () => Promise<T>) {
    try {
      return await operation();
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(
        503,
        "ADMIN_UNAVAILABLE",
        "Área administrativa temporariamente indisponível. Tente novamente.",
      );
    }
  }
  /** Checked on every request: a revoked grant stops working immediately. */
  async requireAdmin(userId: string): Promise<AdminProfile> {
    const admin = await this.run(() => this.repository.activeAdmin(userId));
    if (!admin) throw adminRequired();
    return admin;
  }
  /** Opening the panel is itself an audited action. */
  openSession(admin: AdminProfile) {
    return this.run(async () => {
      await this.repository.record({
        actorId: admin.id,
        action: "ADMIN_ACCESS",
        targetType: "ADMIN",
        targetId: admin.id,
      });
      return admin;
    });
  }
  record(entry: AdminAuditInput) {
    return this.run(() => this.repository.record(entry));
  }
  audit(page: number, pageSize: number) {
    return this.run(() => this.repository.audit(page, pageSize));
  }
}
