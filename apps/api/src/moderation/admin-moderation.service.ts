import { Inject, Injectable } from "@nestjs/common";
import {
  SUSPENSION_DAYS,
  type AppealStatus,
  type DirectSanctionInput,
  type ReportDecisionInput,
  type ReportStatus,
  type SanctionInput,
} from "@omini/shared";
import { ApiError } from "../api-error";
import { AdminModerationRepository } from "./admin-moderation.repository";
const notFound = () =>
  new ApiError(404, "NOT_FOUND", "Não encontramos este registro.");
const self = () =>
  new ApiError(
    403,
    "SELF_MODERATION",
    "Você não pode decidir um caso que envolve a sua própria conta.",
  );
const alreadySuspended = () =>
  new ApiError(
    409,
    "ALREADY_SUSPENDED",
    "Esta conta já está suspensa. Encerre a suspensão atual antes de aplicar outra.",
  );
const command = (input: SanctionInput) => ({
  kind: input.kind,
  reason: input.reason,
  days: input.kind === "SUSPENSION" ? SUSPENSION_DAYS[input.duration!] : null,
});
@Injectable()
export class AdminModerationService {
  constructor(
    @Inject(AdminModerationRepository)
    private readonly repository: AdminModerationRepository,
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
  reports(status: ReportStatus | null, page: number, pageSize: number) {
    return this.run(() => this.repository.reports(status, page, pageSize));
  }
  reportCase(id: string, adminId: string) {
    return this.run(async () => {
      const found = await this.repository.reportCase(id, adminId);
      if (!found) throw notFound();
      return found;
    });
  }
  claim(id: string, adminId: string) {
    return this.run(async () => {
      const result = await this.repository.claim(id, adminId);
      if (result === "NOT_FOUND") throw notFound();
      if (result === "SELF") throw self();
      if (result === "RESOLVED")
        throw new ApiError(
          409,
          "REPORT_RESOLVED",
          "Esta denúncia já foi decidida.",
        );
      return { id, status: "IN_REVIEW" as const };
    });
  }
  decide(id: string, adminId: string, input: ReportDecisionInput) {
    return this.run(async () => {
      const result = await this.repository.decide({
        reportId: id,
        adminId,
        outcome: input.outcome,
        note: input.note,
        ...(input.sanction ? { sanction: command(input.sanction) } : {}),
        ...(input.removeBio ? { removeBio: true } : {}),
      });
      if (result === "NOT_FOUND") throw notFound();
      if (result === "SELF") throw self();
      if (result === "ALREADY_SUSPENDED") throw alreadySuspended();
      if (result === "RESOLVED")
        throw new ApiError(
          409,
          "REPORT_RESOLVED",
          "Esta denúncia já foi decidida.",
        );
      if (result === "NO_BIO")
        throw new ApiError(
          409,
          "NO_BIO",
          'Este perfil não tem texto "Sobre" para remover.',
        );
      return { id, status: input.outcome };
    });
  }
  user(query: { id: string } | { email: string }, adminId: string) {
    return this.run(async () => {
      const found = await this.repository.user(query, adminId);
      if (!found) throw notFound();
      return found;
    });
  }
  sanction(userId: string, adminId: string, input: DirectSanctionInput) {
    return this.run(async () => {
      const result = await this.repository.sanction(userId, adminId, {
        ...command(input),
        note: input.note,
      });
      if (result === "NOT_FOUND") throw notFound();
      if (result === "SELF") throw self();
      if (result === "ALREADY_SUSPENDED") throw alreadySuspended();
      return { userId };
    });
  }
  lift(sanctionId: string, adminId: string, note: string) {
    return this.run(async () => {
      const result = await this.repository.lift(sanctionId, adminId, note);
      if (result === "NOT_FOUND") throw notFound();
      if (result === "LIFTED")
        throw new ApiError(
          409,
          "SANCTION_LIFTED",
          "Esta sanção já foi encerrada.",
        );
      return result;
    });
  }
  appeals(status: AppealStatus | null, page: number, pageSize: number) {
    return this.run(() => this.repository.appeals(status, page, pageSize));
  }
  decideAppeal(id: string, adminId: string, accept: boolean, note: string) {
    return this.run(async () => {
      const result = await this.repository.decideAppeal(
        id,
        adminId,
        accept,
        note,
      );
      if (result === "NOT_FOUND") throw notFound();
      if (result === "SELF") throw self();
      if (result === "DECIDED")
        throw new ApiError(
          409,
          "APPEAL_DECIDED",
          "Este pedido de revisão já foi decidido.",
        );
      return {
        id,
        status: accept ? ("ACCEPTED" as const) : ("REJECTED" as const),
      };
    });
  }
}
