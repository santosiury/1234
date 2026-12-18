import { Inject, Injectable } from "@nestjs/common";
import {
  BLOCK_ACTIVE_LIMIT,
  REPORT_DAILY_LIMIT,
  type BlockInput,
  type ReportInput,
} from "@omini/shared";
import { ApiError } from "../api-error";
import { ModerationRepository } from "./moderation.repository";
import { SanctionsRepository } from "../sanctions/sanctions.repository";
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
// One message for "does not exist" and "not yours": never confirms existence.
const unavailable = () =>
  new ApiError(404, "TARGET_UNAVAILABLE", "Não encontramos este conteúdo.");
@Injectable()
export class ModerationService {
  constructor(
    @Inject(ModerationRepository)
    private readonly repository: ModerationRepository,
    @Inject(SanctionsRepository)
    private readonly sanctions: SanctionsRepository,
  ) {}
  private async run<T>(operation: () => Promise<T>) {
    try {
      return await operation();
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(
        503,
        "MODERATION_UNAVAILABLE",
        "Não foi possível concluir agora. Tente novamente.",
      );
    }
  }
  /** Resolves who is behind a request target, from the caller's side. */
  private async counterpart(userId: string, requestId: string) {
    const request = await this.repository.requestTarget(requestId);
    if (!request) throw unavailable();
    if (same(request.clientUserId, userId))
      return {
        request,
        asClient: true,
        userId: request.providerUserId,
        name: request.providerName,
      };
    if (same(request.providerUserId, userId))
      return {
        request,
        asClient: false,
        userId: request.clientUserId,
        name: request.clientName,
      };
    throw unavailable();
  }
  report(userId: string, input: ReportInput) {
    return this.run(async () => {
      let subject: { userId: string; name: string };
      if (input.targetType === "PROVIDER") {
        const provider = await this.repository.providerTarget(input.targetId);
        if (!provider) throw unavailable();
        subject = { userId: provider.userId, name: provider.name };
      } else {
        const other = await this.counterpart(userId, input.targetId);
        if (input.reason === "SERVICE_NOT_PROVIDED" && !other.asClient)
          throw new ApiError(
            400,
            "VALIDATION_ERROR",
            "Motivo disponível apenas para quem contratou o serviço.",
          );
        subject = other;
      }
      if (same(subject.userId, userId))
        throw new ApiError(
          400,
          "SELF_REPORT",
          "Você não pode denunciar o próprio perfil.",
        );
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      if (
        (await this.repository.reportsSince(userId, since)) >=
        REPORT_DAILY_LIMIT
      )
        throw new ApiError(
          429,
          "REPORT_LIMIT",
          "Você atingiu o limite de denúncias por dia. Tente novamente amanhã.",
        );
      const created = await this.repository.createReport({
        reporterId: userId,
        subjectUserId: subject.userId,
        targetType: input.targetType,
        targetId: input.targetId,
        targetName: subject.name,
        reason: input.reason,
        details: input.details ? input.details : null,
      });
      if (created === "DUPLICATE")
        throw new ApiError(
          409,
          "REPORT_ALREADY_OPEN",
          "Você já tem uma denúncia em análise sobre isto.",
        );
      return created;
    });
  }
  myReports(userId: string, page: number, pageSize: number) {
    return this.run(() => this.repository.myReports(userId, page, pageSize));
  }
  blocks(userId: string) {
    return this.run(() => this.repository.activeBlocks(userId));
  }
  block(userId: string, input: BlockInput) {
    return this.run(async () => {
      let target: { userId: string; name: string };
      if ("providerId" in input) {
        const provider = await this.repository.providerTarget(input.providerId);
        if (!provider) throw unavailable();
        target = provider;
      } else target = await this.counterpart(userId, input.requestId);
      if (same(target.userId, userId))
        throw new ApiError(
          400,
          "SELF_BLOCK",
          "Você não pode bloquear a si mesmo.",
        );
      const current = await this.repository.activeBlocks(userId);
      if (current.length >= BLOCK_ACTIVE_LIMIT)
        throw new ApiError(
          400,
          "BLOCK_LIMIT",
          "Você atingiu o limite de contas bloqueadas.",
        );
      return this.repository.block(userId, target.userId, target.name);
    });
  }
  unblock(userId: string, blockId: string) {
    return this.run(async () => {
      if (!(await this.repository.unblock(userId, blockId)))
        throw unavailable();
    });
  }
  /** Warnings not yet acknowledged; the app shows them once. */
  notices(userId: string) {
    return this.run(() => this.sanctions.notices(userId));
  }
  acknowledge(userId: string, sanctionId: string) {
    return this.run(async () => {
      if (!(await this.sanctions.acknowledge(userId, sanctionId)))
        throw unavailable();
    });
  }
}
