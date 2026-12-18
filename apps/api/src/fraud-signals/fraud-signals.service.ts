import { Inject, Injectable } from "@nestjs/common";
import type { AdminProfile } from "@omini/shared";
import { ApiError } from "../api-error";
import { AdminService } from "../admin/admin.service";
import { computeFraudSignals } from "./fraud-signals";
import { FraudSignalsRepository } from "./fraud-signals.repository";
@Injectable()
export class FraudSignalsService {
  constructor(
    @Inject(FraudSignalsRepository)
    private readonly repository: FraudSignalsRepository,
    @Inject(AdminService) private readonly admin: AdminService,
  ) {}
  /** Opening the signals is audited before anything is returned. */
  async signals(admin: AdminProfile) {
    let input;
    try {
      input = await this.repository.load();
    } catch {
      throw new ApiError(
        503,
        "ADMIN_UNAVAILABLE",
        "Área administrativa temporariamente indisponível. Tente novamente.",
      );
    }
    await this.admin.record({
      actorId: admin.id,
      action: "FRAUD_SIGNALS_VIEWED",
      targetType: "ADMIN",
      targetId: admin.id,
    });
    return computeFraudSignals(input);
  }
}
