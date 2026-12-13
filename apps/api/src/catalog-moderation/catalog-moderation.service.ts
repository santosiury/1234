import { Inject, Injectable } from "@nestjs/common";
import { ApiError } from "../api-error";
import {
  CatalogModerationRepository,
  type HideResult,
} from "./catalog-moderation.repository";
const notFound = () =>
  new ApiError(404, "NOT_FOUND", "Não encontramos este registro.");
function hideOutcome(result: HideResult) {
  if (result === "NOT_FOUND") throw notFound();
  if (result === "SELF")
    throw new ApiError(
      403,
      "SELF_MODERATION",
      "Você não pode moderar o seu próprio perfil.",
    );
  if (result === "ALREADY_HIDDEN")
    throw new ApiError(
      409,
      "ALREADY_HIDDEN",
      "Já está oculto. Encerre a ocultação atual antes de aplicar outra.",
    );
}
@Injectable()
export class CatalogModerationService {
  constructor(
    @Inject(CatalogModerationRepository)
    private readonly repository: CatalogModerationRepository,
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
  providers(q: string | null, page: number, pageSize: number) {
    return this.run(() => this.repository.providers(q, page, pageSize));
  }
  provider(id: string, adminId: string) {
    return this.run(async () => {
      const found = await this.repository.provider(id, adminId);
      if (!found) throw notFound();
      return found;
    });
  }
  hideProvider(id: string, adminId: string, note: string) {
    return this.run(async () => {
      hideOutcome(await this.repository.hideProvider(id, adminId, note));
      return { providerId: id };
    });
  }
  hideService(id: string, adminId: string, note: string) {
    return this.run(async () => {
      hideOutcome(await this.repository.hideService(id, adminId, note));
      return { serviceId: id };
    });
  }
  liftHide(id: string, adminId: string, note: string) {
    return this.run(async () => {
      const result = await this.repository.liftHide(id, adminId, note);
      if (result === "NOT_FOUND") throw notFound();
      if (result === "LIFTED")
        throw new ApiError(
          409,
          "HIDE_LIFTED",
          "Esta ocultação já foi encerrada.",
        );
      return result;
    });
  }
  categories() {
    return this.run(() => this.repository.categories());
  }
  setCategory(id: string, adminId: string, active: boolean, note: string) {
    return this.run(async () => {
      const result = await this.repository.setCategory(
        id,
        adminId,
        active,
        note,
      );
      if (result === "NOT_FOUND") throw notFound();
      if (result === "UNCHANGED")
        throw new ApiError(
          409,
          "CATEGORY_UNCHANGED",
          active
            ? "Esta categoria já está ativa."
            : "Esta categoria já está desativada.",
        );
      return { categoryId: id, isActive: active };
    });
  }
  metrics() {
    return this.run(() => this.repository.metrics());
  }
}
