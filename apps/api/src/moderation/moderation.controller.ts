import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  REPORT_DETAILS_MAX,
  REPORT_REASONS,
  REPORT_TARGETS,
  type AuthUser,
} from "@omini/shared";
import { AccessGuard, CurrentUser } from "../auth/auth.guard";
import { parseInput } from "../auth/auth.validation";
import { ModerationRateGuard } from "./moderation-rate.guard";
import { ModerationService } from "./moderation.service";
import {
  blockIdSchema,
  blockSchema,
  pageSchema,
  reportSchema,
} from "./validation";
@ApiTags("moderation")
@ApiBearerAuth()
@UseGuards(AccessGuard, ModerationRateGuard)
@Controller()
export class ModerationController {
  constructor(
    @Inject(ModerationService) private readonly service: ModerationService,
  ) {}
  @Post("reports")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Denunciar um prestador ou a outra parte de uma solicitação",
    description:
      "PROVIDER usa o id do perfil público. REQUEST_USER usa o id da solicitação e exige participação. Não há contestação direta de avaliação: quem é avaliado não vê a nota. Quem denuncia nunca é revelado ao denunciado.",
  })
  @ApiBody({
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["targetType", "targetId", "reason"],
      properties: {
        targetType: { type: "string", enum: [...REPORT_TARGETS] },
        targetId: { type: "string", format: "uuid" },
        reason: { type: "string", enum: [...REPORT_REASONS] },
        details: { type: "string", maxLength: REPORT_DETAILS_MAX },
      },
    },
  })
  report(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.service.report(user.id, parseInput(reportSchema, body));
  }
  @Get("reports/mine")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Minhas denúncias e o andamento de cada uma" })
  mine(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const { page, pageSize } = parseInput(pageSchema, query);
    return this.service.myReports(user.id, page, pageSize);
  }
  @Get("blocks")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Contas que eu bloqueei" })
  blocks(@CurrentUser() user: AuthUser) {
    return this.service.blocks(user.id);
  }
  @Post("blocks")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Bloquear um prestador ou a outra parte de uma solicitação",
    description:
      "Impede novos contatos nas duas direções (busca e novas solicitações). Solicitações em aberto seguem o fluxo normal. Idempotente.",
  })
  @ApiBody({
    schema: {
      oneOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["providerId"],
          properties: { providerId: { type: "string", format: "uuid" } },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["requestId"],
          properties: { requestId: { type: "string", format: "uuid" } },
        },
      ],
    },
  })
  block(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.service.block(user.id, parseInput(blockSchema, body));
  }
  @Get("notices")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Advertências ainda não vistas pela conta",
    description:
      "Mostra o motivo público de cada advertência. A nota interna da moderação nunca é devolvida.",
  })
  notices(@CurrentUser() user: AuthUser) {
    return this.service.notices(user.id);
  }
  @Post("notices/:id/ack")
  @HttpCode(204)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Marcar uma advertência como vista" })
  acknowledge(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.service.acknowledge(user.id, parseInput(blockIdSchema, id));
  }
  @Delete("blocks/:id")
  @HttpCode(204)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Desbloquear (o histórico é mantido)" })
  unblock(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.service.unblock(user.id, parseInput(blockIdSchema, id));
  }
}
