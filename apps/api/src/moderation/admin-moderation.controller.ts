import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AdminProfile } from "@omini/shared";
import { AccessGuard } from "../auth/auth.guard";
import { parseInput } from "../auth/auth.validation";
import { AdminGuard, CurrentAdmin } from "../admin/admin.guard";
import { AdminRateGuard } from "../admin/admin-rate.guard";
import { AdminModerationService } from "./admin-moderation.service";
import {
  appealDecisionSchema,
  appealsQuerySchema,
  decisionSchema,
  directSanctionSchema,
  guid,
  liftSchema,
  reportsQuerySchema,
  userQuerySchema,
} from "./admin-validation";
@ApiTags("admin")
@ApiBearerAuth()
// Order matters: authenticate, then confirm the active grant, then rate-limit.
@UseGuards(AccessGuard, AdminGuard, AdminRateGuard)
@Controller("admin")
export class AdminModerationController {
  constructor(
    @Inject(AdminModerationService)
    private readonly service: AdminModerationService,
  ) {}
  @Get("reports")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Fila de denúncias",
    description:
      "Filtro opcional por status. Sem filtro ou com abertas/em análise, a lista vai da mais antiga para a mais nova; decididas, da mais nova para a mais antiga.",
  })
  reports(@Query() query: unknown) {
    const q = parseInput(reportsQuerySchema, query);
    return this.service.reports(q.status ?? null, q.page, q.pageSize);
  }
  @Get("reports/:id")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Detalhe de uma denúncia (registrado na auditoria)",
    description:
      "Inclui o histórico, a conta denunciada e, para atendimentos, a avaliação que a conta denunciada deu a quem denunciou.",
  })
  reportCase(@CurrentAdmin() admin: AdminProfile, @Param("id") id: string) {
    return this.service.reportCase(parseInput(guid, id), admin.id);
  }
  @Post("reports/:id/claim")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Assumir a análise de uma denúncia" })
  claim(@CurrentAdmin() admin: AdminProfile, @Param("id") id: string) {
    return this.service.claim(parseInput(guid, id), admin.id);
  }
  @Post("reports/:id/decision")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Decidir uma denúncia",
    description:
      'Motivo de pelo menos 20 caracteres. Procedente sobre um atendimento retira da reputação de quem denunciou a avaliação feita pela conta denunciada nesse atendimento. Opcionalmente: advertência ou suspensão (7 dias, 30 dias ou indeterminada) e remoção do texto "Sobre".',
  })
  decide(
    @CurrentAdmin() admin: AdminProfile,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.service.decide(
      parseInput(guid, id),
      admin.id,
      parseInput(decisionSchema, body),
    );
  }
  @Get("users")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Buscar conta por e-mail exato (registrado na auditoria)",
  })
  userByEmail(@CurrentAdmin() admin: AdminProfile, @Query() query: unknown) {
    return this.service.user(
      { email: parseInput(userQuerySchema, query).email },
      admin.id,
    );
  }
  @Get("users/:id")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Conta, denúncias recebidas e sanções" })
  user(@CurrentAdmin() admin: AdminProfile, @Param("id") id: string) {
    return this.service.user({ id: parseInput(guid, id) }, admin.id);
  }
  @Post("users/:id/sanctions")
  @HttpCode(201)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Advertir ou suspender uma conta, com motivo" })
  sanction(
    @CurrentAdmin() admin: AdminProfile,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.service.sanction(
      parseInput(guid, id),
      admin.id,
      parseInput(directSanctionSchema, body),
    );
  }
  @Post("sanctions/:id/lift")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Encerrar uma sanção (a suspensão reativa a conta)",
  })
  lift(
    @CurrentAdmin() admin: AdminProfile,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.service.lift(
      parseInput(guid, id),
      admin.id,
      parseInput(liftSchema, body).note,
    );
  }
  @Get("appeals")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Pedidos de revisão de suspensão" })
  appeals(@Query() query: unknown) {
    const q = parseInput(appealsQuerySchema, query);
    return this.service.appeals(q.status ?? null, q.page, q.pageSize);
  }
  @Post("appeals/:id/decision")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Decidir um pedido de revisão (aceitar encerra a suspensão)",
  })
  decideAppeal(
    @CurrentAdmin() admin: AdminProfile,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const input = parseInput(appealDecisionSchema, body);
    return this.service.decideAppeal(
      parseInput(guid, id),
      admin.id,
      input.accept,
      input.note,
    );
  }
}
