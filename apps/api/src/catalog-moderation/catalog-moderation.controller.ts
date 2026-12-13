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
import { guid } from "../moderation/admin-validation";
import { CatalogModerationService } from "./catalog-moderation.service";
import {
  categoryStatusSchema,
  noteSchema,
  providersQuerySchema,
} from "./catalog-moderation.validation";
@ApiTags("admin")
@ApiBearerAuth()
// Order matters: authenticate, then confirm the active grant, then rate-limit.
@UseGuards(AccessGuard, AdminGuard, AdminRateGuard)
@Controller("admin")
export class CatalogModerationController {
  constructor(
    @Inject(CatalogModerationService)
    private readonly service: CatalogModerationService,
  ) {}
  @Get("providers")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Prestadores (busca por nome, mais novos primeiro)",
  })
  providers(@Query() query: unknown) {
    const q = parseInput(providersQuerySchema, query);
    return this.service.providers(q.q ?? null, q.page, q.pageSize);
  }
  @Get("providers/:id")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary:
      "Prestador, serviços e histórico de ocultações (registrado na auditoria)",
  })
  provider(@CurrentAdmin() admin: AdminProfile, @Param("id") id: string) {
    return this.service.provider(parseInput(guid, id), admin.id);
  }
  @Post("providers/:id/hide")
  @HttpCode(201)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Ocultar o prestador do catálogo, com motivo",
    description:
      "Some da busca, do perfil público e de novas solicitações. Solicitações em andamento continuam. O prestador continua acessando a própria área.",
  })
  hideProvider(
    @CurrentAdmin() admin: AdminProfile,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.service.hideProvider(
      parseInput(guid, id),
      admin.id,
      parseInput(noteSchema, body).note,
    );
  }
  @Post("services/:id/hide")
  @HttpCode(201)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Ocultar um serviço do catálogo, com motivo" })
  hideService(
    @CurrentAdmin() admin: AdminProfile,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.service.hideService(
      parseInput(guid, id),
      admin.id,
      parseInput(noteSchema, body).note,
    );
  }
  @Post("catalog-hides/:id/lift")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Encerrar uma ocultação (volta ao catálogo)" })
  liftHide(
    @CurrentAdmin() admin: AdminProfile,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.service.liftHide(
      parseInput(guid, id),
      admin.id,
      parseInput(noteSchema, body).note,
    );
  }
  @Get("categories")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Categorias, ativas e desativadas" })
  categories() {
    return this.service.categories();
  }
  @Post("categories/:id/status")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Ativar ou desativar uma categoria, com motivo",
    description:
      "Categoria desativada some da busca, do cadastro de serviços e de novas solicitações; nada é apagado.",
  })
  setCategory(
    @CurrentAdmin() admin: AdminProfile,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const input = parseInput(categoryStatusSchema, body);
    return this.service.setCategory(
      parseInput(guid, id),
      admin.id,
      input.active,
      input.note,
    );
  }
  @Get("metrics")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Indicadores básicos (somente contagens)" })
  metrics() {
    return this.service.metrics();
  }
}
