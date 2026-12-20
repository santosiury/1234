import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import type { AuthUser } from "@omini/shared";
import { AccessGuard, CurrentUser } from "../auth/auth.guard";
import { parseInput } from "../auth/auth.validation";
import { FinanceEnabledGuard, FinanceRateGuard } from "./finance.guards";
import { FinanceService } from "./finance.service";
import {
  batchSchema,
  cancelReceiptSchema,
  createClientSchema,
  createEntrySchema,
  createJobSchema,
  financeIdSchema,
  installmentsSchema,
  issueReceiptSchema,
  issuerSchema,
  listQuerySchema,
  payEntrySchema,
  receiveEntrySchema,
  receiveManySchema,
  summaryQuerySchema,
  updateClientSchema,
  updateEntrySchema,
  versionedSchema,
} from "./finance.validation";

/**
 * Private finance ledger of the signed-in provider. Every route reads and
 * writes only the caller's own entries; an entry of anyone else is 404.
 * Responses are never cached. Values are integer centavos; dates YYYY-MM-DD.
 */
@ApiTags("finance")
@ApiBearerAuth()
@UseGuards(FinanceEnabledGuard, AccessGuard, FinanceRateGuard)
@ApiResponse({ status: 401, description: "Sessão inválida." })
@ApiResponse({ status: 403, description: "Conta sem perfil profissional ativo." })
@ApiResponse({ status: 404, description: "Módulo desligado ou lançamento inexistente para esta conta." })
@ApiResponse({ status: 409, description: "Versão desatualizada, chave de idempotência reutilizada ou regra de estado." })
@ApiResponse({ status: 429, description: "Limite por conta/IP." })
@ApiResponse({ status: 503, description: "Indisponível; tente novamente." })
@Controller("finance")
export class FinanceController {
  constructor(@Inject(FinanceService) private readonly service: FinanceService) {}

  @Header("Cache-Control", "no-store")
  @Get("summary")
  @ApiOperation({ summary: "Resumo do mês (regime de caixa), a receber, atrasados e acumulado do ano" })
  summary(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    return this.service.summary(user.id, parseInput(summaryQuerySchema, query).month);
  }

  @Header("Cache-Control", "no-store")
  @Get("entries")
  @ApiOperation({ summary: "Lançamentos ativos do mês (pela data do serviço ou gasto), paginados" })
  list(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const { month, page } = parseInput(listQuerySchema, query);
    return this.service.list(user.id, month, page);
  }

  @Header("Cache-Control", "no-store")
  @Get("receivables")
  @ApiOperation({ summary: "Ganhos a receber, pela data prevista" })
  receivables(@CurrentUser() user: AuthUser) {
    return this.service.open(user.id, "INCOME");
  }

  @Header("Cache-Control", "no-store")
  @Get("payables")
  @ApiOperation({ summary: "Gastos a pagar, pelo vencimento" })
  payables(@CurrentUser() user: AuthUser) {
    return this.service.open(user.id, "EXPENSE");
  }

  @Header("Cache-Control", "no-store")
  @Get("requests/:requestId")
  @ApiOperation({ summary: "Ganho e gastos ligados a uma solicitação (lucro por serviço)" })
  requestLedger(@CurrentUser() user: AuthUser, @Param("requestId") requestId: string) {
    return this.service.requestLedger(user.id, parseInput(financeIdSchema, requestId));
  }

  @Header("Cache-Control", "no-store")
  @Get("requests")
  @ApiOperation({ summary: "Solicitações concluídas que podem receber ganhos e gastos" })
  linkableRequests(@CurrentUser() user: AuthUser) {
    return this.service.linkableRequests(user.id);
  }

  @Header("Cache-Control", "no-store")
  @Get("services")
  @ApiOperation({ summary: "Serviços (do app e de fora) com recebido, gastos e quanto sobrou" })
  services(@CurrentUser() user: AuthUser) {
    return this.service.services(user.id);
  }

  @Header("Cache-Control", "no-store")
  @Get("jobs")
  @ApiOperation({ summary: "Serviços de fora do app, mais novos primeiro" })
  jobs(@CurrentUser() user: AuthUser) {
    return this.service.jobs(user.id);
  }

  @Header("Cache-Control", "no-store")
  @Post("jobs")
  @ApiOperation({ summary: "Cria um serviço de fora do app (só o nome); chave de idempotência UUID" })
  createJob(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.service.createJob(user.id, parseInput(createJobSchema, body));
  }

  @Header("Cache-Control", "no-store")
  @Get("jobs/:jobId")
  @ApiOperation({ summary: "Ganhos e gastos de um serviço de fora do app" })
  jobLedger(@CurrentUser() user: AuthUser, @Param("jobId") jobId: string) {
    return this.service.jobLedger(user.id, parseInput(financeIdSchema, jobId));
  }

  @Header("Cache-Control", "no-store")
  @Get("clients")
  @ApiOperation({ summary: "Clientes cadastrados pelo prestador (nome e CPF/CNPJ), de A a Z" })
  clients(@CurrentUser() user: AuthUser) {
    return this.service.clients(user.id);
  }

  @Header("Cache-Control", "no-store")
  @Post("clients")
  @ApiOperation({ summary: "Cadastra um cliente (nome e CPF/CNPJ opcional); chave de idempotência UUID" })
  createClient(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.service.createClient(user.id, parseInput(createClientSchema, body));
  }

  @Header("Cache-Control", "no-store")
  @Patch("clients/:id")
  @ApiOperation({ summary: "Corrige nome ou CPF/CNPJ de um cliente" })
  updateClient(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.service.updateClient(
      user.id,
      parseInput(financeIdSchema, id),
      parseInput(updateClientSchema, body),
    );
  }

  @Header("Cache-Control", "no-store")
  @Get("issuer")
  @ApiOperation({ summary: "Dados do recibo (nome, CPF/CNPJ, cidade e UF) e sugestão para preencher" })
  issuer(@CurrentUser() user: AuthUser) {
    return this.service.issuer(user.id);
  }

  @Header("Cache-Control", "no-store")
  @Put("issuer")
  @ApiOperation({ summary: "Salva os dados do recibo (versão nula na primeira vez)" })
  saveIssuer(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.service.saveIssuer(user.id, parseInput(issuerSchema, body));
  }

  @Header("Cache-Control", "no-store")
  @Get("receipts/:id")
  @ApiOperation({ summary: "Um recibo emitido (cópia do que ele diz)" })
  receipt(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.service.receipt(user.id, parseInput(financeIdSchema, id));
  }

  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @Post("receipts/:id/cancel")
  @ApiOperation({ summary: "Cancela um recibo (uma vez; ele continua com o número, marcado como cancelado)" })
  cancelReceipt(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.service.cancelReceipt(
      user.id,
      parseInput(financeIdSchema, id),
      parseInput(cancelReceiptSchema, body),
    );
  }

  @Header("Cache-Control", "no-store")
  @Get("trash")
  @ApiOperation({ summary: "Lançamentos excluídos nos últimos 30 dias" })
  trash(@CurrentUser() user: AuthUser) {
    return this.service.trash(user.id);
  }

  // Declared before "entries/:id" so the literal segment is never read as an id.
  @Header("Cache-Control", "no-store")
  @Get("entries/by-request/:requestId")
  @ApiOperation({ summary: "Ganho ativo ligado a uma solicitação concluída" })
  byRequest(@CurrentUser() user: AuthUser, @Param("requestId") requestId: string) {
    return this.service.byRequest(user.id, parseInput(financeIdSchema, requestId));
  }

  @Header("Cache-Control", "no-store")
  @Get("entries/:id")
  @ApiOperation({ summary: "Um lançamento com o seu histórico" })
  get(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.service.get(user.id, parseInput(financeIdSchema, id));
  }

  @Header("Cache-Control", "no-store")
  @Post("entries")
  @ApiOperation({ summary: "Cria um lançamento; chave de idempotência UUID por tentativa lógica" })
  create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.service.create(user.id, parseInput(createEntrySchema, body));
  }

  @Header("Cache-Control", "no-store")
  @Post("entries/batch")
  @ApiOperation({ summary: "Cria até 10 lançamentos de uma vez (todos ou nenhum)" })
  createBatch(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.service.createBatch(user.id, parseInput(batchSchema, body));
  }

  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @Post("entries/receive-many")
  @ApiOperation({ summary: "Marca vários ganhos a receber como recebidos no mesmo dia (todos ou nenhum)" })
  receiveMany(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.service.receiveMany(user.id, parseInput(receiveManySchema, body));
  }

  @Header("Cache-Control", "no-store")
  @Post("entries/installments")
  @ApiOperation({ summary: "Divide uma compra em parcelas mensais a pagar" })
  createInstallments(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.service.createInstallments(user.id, parseInput(installmentsSchema, body));
  }

  @Header("Cache-Control", "no-store")
  @Patch("entries/:id")
  @ApiOperation({ summary: "Altera um lançamento (tipo e serviço ligado não mudam)" })
  update(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.service.update(
      user.id,
      parseInput(financeIdSchema, id),
      parseInput(updateEntrySchema, body),
    );
  }

  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @Post("entries/:id/receive")
  @ApiOperation({ summary: "Marca um ganho a receber como recebido" })
  receive(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.service.receive(
      user.id,
      parseInput(financeIdSchema, id),
      parseInput(receiveEntrySchema, body),
    );
  }

  @Header("Cache-Control", "no-store")
  @Post("entries/:id/receipt")
  @ApiOperation({ summary: "Emite o recibo de um ganho já recebido; chave de idempotência UUID" })
  issueReceipt(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.service.issueReceipt(
      user.id,
      parseInput(financeIdSchema, id),
      parseInput(issueReceiptSchema, body),
    );
  }

  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @Post("entries/:id/pay")
  @ApiOperation({ summary: "Marca um gasto a pagar como pago" })
  pay(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.service.pay(
      user.id,
      parseInput(financeIdSchema, id),
      parseInput(payEntrySchema, body),
    );
  }

  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @Post("entries/:id/delete")
  @ApiOperation({ summary: "Envia para a lixeira (restaurável por 30 dias)" })
  remove(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.service.remove(
      user.id,
      parseInput(financeIdSchema, id),
      parseInput(versionedSchema, body),
    );
  }

  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @Post("entries/:id/restore")
  @ApiOperation({ summary: "Restaura da lixeira" })
  restore(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.service.restore(
      user.id,
      parseInput(financeIdSchema, id),
      parseInput(versionedSchema, body),
    );
  }
}
