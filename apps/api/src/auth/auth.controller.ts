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
  ApiTags,
  ApiBody,
  ApiOperation,
  ApiResponse,
} from "@nestjs/swagger";
import type { AuthUser } from "@omini/shared";
import { AuthService } from "./auth.service";
import { AccessGuard, CurrentUser } from "./auth.guard";
import { AuthRateGuard } from "./auth-rate.guard";
import {
  appealSchema,
  deleteAccountSchema,
  loginSchema,
  parseInput,
  refreshSchema,
  registerSchema,
  profileSchema,
  homeCitySchema,
} from "./auth.validation";
@ApiTags("auth")
@UseGuards(AuthRateGuard)
@Controller("auth")
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}
  @ApiBody({
    schema: {
      type: "object",
      required: ["displayName", "email", "password"],
      additionalProperties: false,
      properties: {
        registrationVersion: {
          type: "integer",
          enum: [2],
          description:
            "Versão 2 exige contato também para prestador; versão ausente preserva clientes antigos.",
        },
        displayName: { type: "string", minLength: 2, maxLength: 120 },
        email: { type: "string", format: "email", maxLength: 254 },
        password: {
          type: "string",
          format: "password",
          writeOnly: true,
          minLength: 8,
          maxLength: 128,
        },
        homeCity: {
          type: "object",
          description:
            "Cidade onde o cliente mora (código IBGE). Usada como cidade padrão de busca; sem ela, o perfil cliente começa em Araranguá/SC.",
          required: ["municipalityCode"],
          additionalProperties: false,
          properties: {
            municipalityCode: { type: "string", pattern: "^\d{7}$" },
          },
        },
        contact: {
          type: "object",
          description:
            "Versão 2: obrigatório para todos os perfis. Cliente exige shareContact=true; prestador exclusivo permanece privado. Versão ausente preserva o contrato legado.",
          required: ["phone", "hasWhatsapp", "shareContact"],
          additionalProperties: false,
          properties: {
            phone: { type: "string" },
            hasWhatsapp: { type: "boolean" },
            shareContact: { type: "boolean" },
          },
        },
        profiles: {
          type: "array",
          minItems: 1,
          maxItems: 2,
          uniqueItems: true,
          items: { type: "string", enum: ["client", "provider"] },
        },
      },
    },
  })
  @ApiResponse({
    status: 202,
    description: "Same generic response for a new or unavailable email.",
  })
  @Post("register")
  @HttpCode(202)
  @Header("Cache-Control", "no-store")
  register(@Body() body: unknown) {
    return this.auth.register(parseInput(registerSchema, body));
  }
  @ApiBody({
    schema: {
      type: "object",
      required: ["email", "password"],
      additionalProperties: false,
      properties: {
        email: { type: "string", format: "email" },
        password: {
          type: "string",
          format: "password",
          writeOnly: true,
          maxLength: 128,
        },
      },
    },
  })
  @Post("login")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  login(@Body() body: unknown) {
    const input = parseInput(loginSchema, body);
    return this.auth.login(input.email, input.password);
  }
  @ApiOperation({
    summary: "Pedido de revisão de uma suspensão",
    description:
      "Usa o appealToken devolvido junto com 403 ACCOUNT_SUSPENDED no login (vale 15 minutos e só serve para isto). Um pedido por suspensão.",
  })
  @ApiBody({
    schema: {
      type: "object",
      required: ["appealToken", "message"],
      additionalProperties: false,
      properties: {
        appealToken: { type: "string", writeOnly: true },
        message: { type: "string", minLength: 20, maxLength: 1000 },
      },
    },
  })
  @Post("suspension/appeal")
  @HttpCode(201)
  @Header("Cache-Control", "no-store")
  appeal(@Body() body: unknown) {
    const input = parseInput(appealSchema, body);
    return this.auth.appeal(input.appealToken, input.message);
  }
  @ApiBody({
    schema: {
      type: "object",
      required: ["refreshToken"],
      additionalProperties: false,
      properties: {
        refreshToken: {
          type: "string",
          format: "password",
          writeOnly: true,
          minLength: 43,
          maxLength: 43,
        },
      },
    },
  })
  @Post("refresh")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  refresh(@Body() body: unknown) {
    return this.auth.refresh(parseInput(refreshSchema, body).refreshToken);
  }
  @ApiBody({
    schema: {
      type: "object",
      required: ["refreshToken"],
      additionalProperties: false,
      properties: {
        refreshToken: {
          type: "string",
          format: "password",
          writeOnly: true,
          minLength: 43,
          maxLength: 43,
        },
      },
    },
  })
  @Post("logout")
  @HttpCode(204)
  @Header("Cache-Control", "no-store")
  logout(@Body() body: unknown) {
    return this.auth.logout(parseInput(refreshSchema, body).refreshToken);
  }
  @Get("me")
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @Header("Cache-Control", "no-store")
  me(@CurrentUser() user: AuthUser) {
    return user;
  }
  @ApiBody({
    schema: {
      type: "object",
      required: ["password"],
      additionalProperties: false,
      properties: {
        password: {
          type: "string",
          format: "password",
          writeOnly: true,
          minLength: 1,
          maxLength: 128,
          description: "Senha atual, para reautenticar antes de excluir.",
        },
      },
    },
  })
  @ApiOperation({
    summary:
      "Exclui a própria conta de forma definitiva: anonimiza os dados e encerra o acesso.",
  })
  @ApiResponse({
    status: 409,
    description:
      "Há solicitações em andamento ou acesso administrativo ativo que impedem a exclusão.",
  })
  @Post("me/delete")
  @UseGuards(AccessGuard)
  @HttpCode(200)
  deleteAccount(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.auth.deleteAccount(
      user,
      parseInput(deleteAccountSchema, body).password,
    );
  }
  @ApiBody({
    schema: {
      type: "object",
      required: ["role"],
      additionalProperties: false,
      properties: { role: { type: "string", enum: ["client", "provider"] } },
    },
  })
  @Post("profiles")
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  addProfile(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.auth.addProfile(user.id, parseInput(profileSchema, body).role);
  }
  @ApiOperation({
    summary: "Cidade onde o cliente mora (padrão de busca e solicitações)",
  })
  @ApiBody({
    schema: {
      type: "object",
      required: ["municipalityCode"],
      additionalProperties: false,
      properties: {
        municipalityCode: {
          type: "string",
          pattern: "^\\d{7}$",
          description: "Código IBGE do município",
        },
      },
    },
  })
  @Post("home-city")
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  setHomeCity(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.auth.setHomeCity(
      user.id,
      parseInput(homeCitySchema, body).municipalityCode,
    );
  }
}
