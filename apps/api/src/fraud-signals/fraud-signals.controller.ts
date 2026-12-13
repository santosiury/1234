import { Controller, Get, Header, Inject, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AdminProfile } from "@omini/shared";
import { AccessGuard } from "../auth/auth.guard";
import { AdminGuard, CurrentAdmin } from "../admin/admin.guard";
import { AdminRateGuard } from "../admin/admin-rate.guard";
import { FraudSignalsService } from "./fraud-signals.service";
@ApiTags("admin")
@ApiBearerAuth()
// Order matters: authenticate, then confirm the active grant, then rate-limit.
@UseGuards(AccessGuard, AdminGuard, AdminRateGuard)
@Controller("admin")
export class FraudSignalsController {
  constructor(
    @Inject(FraudSignalsService) private readonly service: FraudSignalsService,
  ) {}
  @Get("signals")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Sinais antifraude (somente leitura, registrado na auditoria)",
    description:
      "Celular repetido, avaliações entre contas com o mesmo celular, pares com muitas conclusões, avaliações de contas novas e notas máximas vindas de contas novas. Nenhum sinal aplica sanção.",
  })
  signals(@CurrentAdmin() admin: AdminProfile) {
    return this.service.signals(admin);
  }
}
