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
  Sse,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import {
  REQUEST_ACTIONS,
  REQUEST_STATUSES,
  type AuthUser,
} from "@omini/shared";
import { AccessGuard, CurrentUser } from "../auth/auth.guard";
import { parseInput } from "../auth/auth.validation";
import { RequestsService } from "./requests.service";
import { cancellationIntentSchema } from "./cancellation.validation";
import {
  CANCELLATION_REASON_CODES,
  CANCELLATION_EXECUTION_CONTEXTS,
} from "@omini/shared";
import { RequestsRateGuard } from "./requests-rate.guard";
import { RequestEvents } from "./request-events";
import {
  actionSchema,
  createRequestSchema,
  requestActionSchema,
  requestIdSchema,
  requestQuerySchema,
  requestHistoryQuerySchema,
} from "./validation";
const uuid = { type: "string" as const, format: "uuid" };
const summary = {
  type: "object" as const,
  description:
    "Somente participantes; nomes/serviço preservados como snapshots. Sem contatos ou IDs de conta.",
  properties: {
    id: uuid,
    providerId: uuid,
    providerServiceId: uuid,
    clientNameSnapshot: { type: "string" },
    providerNameSnapshot: { type: "string" },
    serviceTitleSnapshot: { type: "string" },
    status: { type: "string", enum: [...REQUEST_STATUSES] },
    description: { type: "string" },
    city: { type: "string" },
    state: { type: "string" },
    neighborhood: { type: "string" },
    createdAt: { type: "string", format: "date-time" },
    updatedAt: { type: "string", format: "date-time" },
    acceptedAt: { type: "string", format: "date-time", nullable: true },
    startedAt: { type: "string", format: "date-time", nullable: true },
    completionProposedAt: {
      type: "string",
      format: "date-time",
      nullable: true,
    },
    completedAt: { type: "string", format: "date-time", nullable: true },
    cancelledAt: { type: "string", format: "date-time", nullable: true },
    version: { type: "integer" },
    viewer: { type: "string", enum: ["client", "provider"] },
    canReview: { type: "boolean" },
    reviewSubmitted: { type: "boolean" },
    allowedActions: {
      type: "array",
      items: { type: "string", enum: [...REQUEST_ACTIONS] },
    },
  },
};
const detail = {
  ...summary,
  properties: {
    ...summary.properties,
    eventTotal: { type: "integer", minimum: 1 },
    events: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: uuid,
          actor: { type: "string", enum: ["client", "provider"] },
          previousStatus: {
            type: "string",
            nullable: true,
            enum: [...REQUEST_STATUSES],
          },
          newStatus: { type: "string", enum: [...REQUEST_STATUSES] },
          occurredAt: { type: "string", format: "date-time" },
          reason: { type: "string", nullable: true },
          reasonCode: {
            type: "string",
            nullable: true,
            enum: [...CANCELLATION_REASON_CODES],
          },
          executionContext: {
            type: "string",
            nullable: true,
            enum: [...CANCELLATION_EXECUTION_CONTEXTS],
            description:
              "Declaração do participante; não é prova de execução ou conclusão.",
          },
          version: { type: "integer" },
        },
      },
    },
  },
};
@ApiTags("requests")
@ApiBearerAuth()
@UseGuards(AccessGuard, RequestsRateGuard)
@ApiResponse({ status: 401, description: "Sessão inválida." })
@ApiResponse({
  status: 404,
  description: "Solicitação não acessível ou inexistente.",
})
@ApiResponse({
  status: 409,
  description: "Conflito de versão, estado ou chave de idempotência.",
})
@ApiResponse({ status: 429, description: "Limite por conta/IP e operação." })
@ApiResponse({
  status: 503,
  description: "Persistência indisponível; sem detalhes internos.",
})
@Controller("requests")
export class RequestsController {
  constructor(
    @Inject(RequestsService) private readonly service: RequestsService,
    @Inject(RequestEvents) private readonly events: RequestEvents,
  ) {}
  // Declared before the ":id" routes so "events" is never read as a request id.
  @Sse("events")
  @ApiOperation({
    summary:
      "Avisos em tempo real das solicitações da conta (Server-Sent Events)",
    description:
      "Eventos: ready (conectado), request ({ id, version } de uma solicitação da qual a conta participa) e ping (a cada 20 s). Sem dados pessoais: o app consulta os detalhes pelos endpoints autorizados. A conexão é encerrada após 10 minutos; o app reconecta com um token válido. No máximo 3 conexões por conta.",
  })
  @ApiResponse({ status: 200, description: "Fluxo text/event-stream." })
  stream(@CurrentUser() user: AuthUser) {
    return this.events.stream(user.id);
  }
  @Header("Cache-Control", "no-store")
  @Post()
  @ApiOperation({
    summary:
      "Solicitar serviço ativo, coberto pela área; chave UUID estável por tentativa lógica",
  })
  @ApiBody({
    schema: {
      type: "object",
      additionalProperties: false,
      required: [
        "providerId",
        "providerServiceId",
        "description",
        "city",
        "state",
        "idempotencyKey",
      ],
      properties: {
        providerId: uuid,
        providerServiceId: uuid,
        idempotencyKey: uuid,
        description: { type: "string", minLength: 10, maxLength: 1000 },
        city: { type: "string", minLength: 2, maxLength: 100 },
        state: { type: "string", pattern: "^[A-Z]{2}$" },
        neighborhood: {
          type: "string",
          maxLength: 100,
          deprecated: true,
          description:
            "Somente compatibilidade com envios antigos; não valida cobertura. Novos pedidos não coletam bairro.",
        },
      },
    },
  })
  @ApiResponse({ status: 201, schema: detail })
  create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.service.create(user.id, parseInput(createRequestSchema, body));
  }
  @Header("Cache-Control", "no-store")
  @Get("sent")
  @ApiOperation({
    summary:
      "Enviadas pela conta; data/id decrescentes, sem dados de terceiros",
  })
  @ApiQuery({ name: "status", required: false, enum: REQUEST_STATUSES })
  @ApiQuery({
    name: "page",
    required: false,
    type: Number,
    minimum: 1,
    maximum: 1000,
  })
  @ApiQuery({
    name: "pageSize",
    required: false,
    type: Number,
    minimum: 1,
    maximum: 20,
  })
  @ApiResponse({
    status: 200,
    schema: {
      type: "object",
      properties: {
        items: { type: "array", items: summary },
        total: { type: "integer" },
        page: { type: "integer" },
        pageSize: { type: "integer" },
      },
    },
  })
  sent(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    return this.service.list(
      user.id,
      "client",
      parseInput(requestQuerySchema, query),
    );
  }
  @Header("Cache-Control", "no-store")
  @Get("received")
  @ApiOperation({ summary: "Recebidas pela conta prestadora destinatária" })
  @ApiQuery({ name: "status", required: false, enum: REQUEST_STATUSES })
  @ApiQuery({
    name: "page",
    required: false,
    type: Number,
    minimum: 1,
    maximum: 1000,
  })
  @ApiQuery({
    name: "pageSize",
    required: false,
    type: Number,
    minimum: 1,
    maximum: 20,
  })
  @ApiResponse({
    status: 200,
    schema: {
      type: "object",
      properties: {
        items: { type: "array", items: summary },
        total: { type: "integer" },
        page: { type: "integer" },
        pageSize: { type: "integer" },
      },
    },
  })
  received(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    return this.service.list(
      user.id,
      "provider",
      parseInput(requestQuerySchema, query),
    );
  }
  @Header("Cache-Control", "no-store")
  @Get("by-key/:key")
  @ApiOperation({
    summary:
      "Recuperar o próprio envio após resposta de rede incerta; nunca cria solicitação",
  })
  @ApiParam({ name: "key", format: "uuid" })
  @ApiResponse({ status: 200, schema: detail })
  byKey(@CurrentUser() user: AuthUser, @Param("key") key: string) {
    return this.service.byKey(user.id, parseInput(requestIdSchema, key));
  }
  @Header("Cache-Control", "no-store")
  @Get(":id/history")
  @ApiOperation({
    summary: "Histórico imutável, até 20 eventos em ordem de versão por página",
  })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiQuery({
    name: "afterVersion",
    required: false,
    type: Number,
    minimum: 0,
    maximum: 2147483646,
  })
  @ApiResponse({
    status: 200,
    schema: {
      type: "object",
      properties: {
        items: detail.properties.events,
        total: { type: "integer" },
        nextVersion: { type: "integer", nullable: true },
      },
    },
  })
  history(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    const { afterVersion } = parseInput(requestHistoryQuerySchema, query);
    return this.service.history(
      user.id,
      parseInput(requestIdSchema, id),
      afterVersion,
    );
  }
  @Header("Cache-Control", "no-store")
  @Get(":id")
  @ApiParam({ name: "id", format: "uuid" })
  @ApiResponse({ status: 200, schema: detail })
  get(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.service.get(user.id, parseInput(requestIdSchema, id));
  }
  @Header("Cache-Control", "no-store")
  @Post(":id/:action")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Transição autorizada com compare-and-set de estado/versão e recibo idempotente",
    description:
      "cancel: unilateral por ambos após aceite, inclusive em andamento ou aguardando confirmação. Novos cancelamentos pós-aceite exigem reasonCode e confirmed=true; início registrado exige executionContext. OTHER exige reason de 10 a 500 caracteres; outros códigos não aceitam reason livre. Body legado somente em REQUESTED ou para recuperar recibo existente. Motivos dependem do participante original, não do modo escolhido no app.",
  })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiParam({ name: "action", enum: REQUEST_ACTIONS })
  @ApiBody({
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["version", "idempotencyKey"],
      properties: {
        version: { type: "integer", minimum: 1, maximum: 2147483646 },
        idempotencyKey: uuid,
        reasonCode: {
          type: "string",
          enum: [...CANCELLATION_REASON_CODES],
          description:
            "Somente cancel: obrigatório após aceite; único motivo, restrito ao participante.",
        },
        confirmed: {
          type: "boolean",
          enum: [true],
          description:
            "Somente cancel estruturado; confirmação do próprio usuário.",
        },
        executionContext: {
          type: "string",
          enum: [...CANCELLATION_EXECUTION_CONTEXTS],
          description:
            "Somente cancel; obrigatório se iniciado. Informação alegada pelo ator.",
        },
        reason: {
          type: "string",
          maxLength: 500,
          description:
            "Obrigatório e com pelo menos 10 caracteres para reopen.",
        },
      },
    },
  })
  @ApiResponse({ status: 200, schema: detail })
  act(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Param("action") action: string,
    @Body() body: unknown,
  ) {
    const parsedAction = parseInput(actionSchema, action);
    return this.service.act(
      user.id,
      parseInput(requestIdSchema, id),
      parsedAction,
      parsedAction === "cancel"
        ? parseInput(cancellationIntentSchema, body)
        : parseInput(requestActionSchema, body),
    );
  }
}
