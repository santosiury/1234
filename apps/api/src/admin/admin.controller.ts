import {
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AdminProfile } from "@omini/shared";
import { z } from "zod";
import { AccessGuard } from "../auth/auth.guard";
import { parseInput } from "../auth/auth.validation";
import { AdminGuard, CurrentAdmin } from "./admin.guard";
import { AdminRateGuard } from "./admin-rate.guard";
import { AdminService } from "./admin.service";
const pageSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
@ApiTags("admin")
@ApiBearerAuth()
// Order matters: authenticate, then confirm the active grant, then rate-limit.
@UseGuards(AccessGuard, AdminGuard, AdminRateGuard)
@Controller("admin")
export class AdminController {
  constructor(@Inject(AdminService) private readonly admins: AdminService) {}
  @Post("session")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Abre o painel: confirma o acesso e registra na auditoria",
  })
  session(@CurrentAdmin() admin: AdminProfile) {
    return this.admins.openSession(admin);
  }
  @Get("me")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Administrador autenticado" })
  me(@CurrentAdmin() admin: AdminProfile) {
    return admin;
  }
  @Get("audit")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Trilha de auditoria (somente leitura)" })
  audit(@Query() query: unknown) {
    const { page, pageSize } = parseInput(pageSchema, query);
    return this.admins.audit(page, pageSize);
  }
}
