import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import type { AuthUser } from "@omini/shared";
import { AccessGuard, CurrentUser } from "./auth.guard";
import { AuthRateGuard } from "./auth-rate.guard";
import { parseInput } from "./auth.validation";
import { IdentityService } from "./identity.service";
import {
  emptyIdentitySchema,
  recoveryRequestSchema,
  resetPasswordSchema,
  verificationCodeSchema,
} from "./identity.validation";
const emailBody = {
  type: "object",
  additionalProperties: false,
  required: ["email"],
  properties: { email: { type: "string", format: "email", maxLength: 254 } },
} as const;
const codeBody = {
  type: "object",
  additionalProperties: false,
  required: ["code"],
  properties: {
    code: { type: "string", pattern: "^\\d{6}$", writeOnly: true },
  },
} as const;
@ApiTags("identity")
@Controller("auth")
@UseGuards(AuthRateGuard)
export class IdentityController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
  ) {}
  @Header("Cache-Control", "no-store")
  @Post("password/forgot")
  @HttpCode(202)
  @ApiOperation({
    summary:
      "Recuperação neutra, sem revelar existência da conta. Requer transporte habilitado; não retorna credencial.",
  })
  @ApiBody({ schema: { ...emailBody, required: ["email"] } })
  @ApiResponse({
    status: 202,
    description:
      "Pedido persistido para processamento; não confirma envio. Resposta idêntica para conta existente, desconhecida, inativa, cooldown ou falha individual de entrega.",
  })
  @ApiResponse({
    status: 503,
    description: "Recurso/transporte global indisponível para todas as contas.",
  })
  requestPasswordReset(@Body() body: unknown) {
    return this.identity.requestRecovery(
      parseInput(recoveryRequestSchema, body).email,
    );
  }
  @Header("Cache-Control", "no-store")
  @Post("password/reset")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Código de 6 dígitos enviado por e-mail, até 15 minutos, uso único e até 5 tentativas; troca Argon2id, revoga todas as sessões atomicamente e avisa por e-mail. Não autentica automaticamente.",
  })
  @ApiBody({
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["email", "code", "password"],
      properties: {
        email: { type: "string", format: "email" },
        code: {
          type: "string",
          writeOnly: true,
          pattern: "^\\d{6}$",
        },
        password: {
          type: "string",
          writeOnly: true,
          minLength: 8,
          maxLength: 128,
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description:
      "Dados ou prova inválidos/expirados/consumidos; sem identificação da conta.",
  })
  resetPassword(@Body() body: unknown) {
    const v = parseInput(resetPasswordSchema, body);
    return this.identity.reset(v.email, v.code, v.password);
  }
  @Header("Cache-Control", "no-store")
  @Get("identity")
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Estado privado dos contatos atuais, sem códigos, hashes ou metadados de terceiros.",
  })
  identityStatus(@CurrentUser() u: AuthUser) {
    return this.identity.status(u.id);
  }
  @Header("Cache-Control", "no-store")
  @Post("email/verification/request")
  @HttpCode(202)
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Solicitar código para o próprio e-mail atual; cooldown 60 segundos; entrega precisa ser aceita.",
  })
  requestEmailVerification(@CurrentUser() u: AuthUser, @Body() b: unknown) {
    parseInput(emptyIdentitySchema, b);
    return this.identity.requestVerification(u.id, "EMAIL_VERIFY");
  }
  @Header("Cache-Control", "no-store")
  @Post("email/verification/confirm")
  @HttpCode(200)
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @ApiBody({ schema: { ...codeBody, required: ["code"] } })
  @ApiOperation({
    summary:
      "Confirmar posse do próprio e-mail com código exclusivo de seis dígitos; cinco tentativas; até 15 minutos.",
  })
  confirmEmailVerification(@CurrentUser() u: AuthUser, @Body() b: unknown) {
    return this.identity.confirm(
      u.id,
      "EMAIL_VERIFY",
      parseInput(verificationCodeSchema, b).code,
    );
  }
  @Header("Cache-Control", "no-store")
  @Post("phone/verification/request")
  @HttpCode(202)
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "SMS para o próprio telefone atual. Indisponível sem fornecedor; WhatsApp declarado não comprova titularidade.",
  })
  requestPhoneVerification(@CurrentUser() u: AuthUser, @Body() b: unknown) {
    parseInput(emptyIdentitySchema, b);
    return this.identity.requestVerification(u.id, "PHONE_VERIFY");
  }
  @Header("Cache-Control", "no-store")
  @Post("phone/verification/confirm")
  @HttpCode(200)
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @ApiBody({ schema: { ...codeBody, required: ["code"] } })
  @ApiOperation({
    summary:
      "Confirmar apenas o próprio telefone atual. Trocar contato invalida a prova anterior, mesmo se restaurar o valor antigo.",
  })
  confirmPhoneVerification(@CurrentUser() u: AuthUser, @Body() b: unknown) {
    return this.identity.confirm(
      u.id,
      "PHONE_VERIFY",
      parseInput(verificationCodeSchema, b).code,
    );
  }
}
