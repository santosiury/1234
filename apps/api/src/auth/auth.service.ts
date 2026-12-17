import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { createHash, randomBytes } from "node:crypto";
import type {
  AuthTokens,
  AuthUser,
  ExperienceMode,
  RegisterInput,
  SuspensionNotice,
} from "@omini/shared";
import { municipalityById } from "@omini/shared";
import { ApiError } from "../api-error";
import { AuthRepository, SessionRecord } from "./auth.repository";
import { PasswordService } from "./password.service";
import { SanctionsRepository } from "../sanctions/sanctions.repository";
const APPEAL_AUDIENCE = "omini-suspension-appeal";
export const tokenHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export const expired = () =>
  new ApiError(401, "SESSION_EXPIRED", "Sua sessão expirou. Entre novamente.");
@Injectable()
export class AuthService {
  constructor(
    @Inject(AuthRepository) private readonly repository: AuthRepository,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(SanctionsRepository)
    private readonly sanctions: SanctionsRepository,
  ) {}
  private async database<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(
        503,
        "AUTH_UNAVAILABLE",
        "Autenticação temporariamente indisponível.",
      );
    }
  }
  async register(input: RegisterInput) {
    const hash = await this.passwords.hash(input.password);
    await this.database(() => this.repository.register(input, hash));
    return {
      message:
        "Se os dados puderem ser utilizados, o cadastro foi criado. Entre com seu e-mail e senha.",
    };
  }
  async login(email: string, password: string): Promise<AuthTokens> {
    const credential = await this.database(() =>
      this.repository.credential(email),
    );
    const verifiedHash = credential?.passwordHash;
    const valid = await this.passwords.verify(verifiedHash, password);
    const invalid = () =>
      new ApiError(401, "INVALID_CREDENTIALS", "E-mail ou senha inválidos.");
    if (!valid || !credential) throw invalid();
    if (!credential.active) {
      // Only after a correct password: a suspended account learns why and how
      // long; anything else stays the generic answer (no account enumeration).
      const suspension = await this.database(() =>
        this.sanctions.suspension(credential.user.id),
      );
      if (!suspension) throw invalid();
      if (suspension !== "LIFTED")
        throw await this.suspended(credential.user.id, suspension);
    }
    const token = randomBytes(32).toString("base64url");
    const session = await this.database(() =>
      this.repository.createSession(
        credential.user.id,
        tokenHash(token),
        new Date(),
        verifiedHash,
      ),
    );
    if (!session) throw expired();
    return this.tokens(session, token);
  }
  /** Irreversible self-service account deletion, after password reauthentication. */
  async deleteAccount(user: AuthUser, password: string) {
    const credential = await this.database(() =>
      this.repository.credentialFor(user.id),
    );
    const valid = await this.passwords.verify(credential?.passwordHash, password);
    // 403 (not 401) so the mobile client never mistakes a wrong reauth password
    // for an expired access token and silently logs the person out on retry.
    const wrongPassword = () =>
      new ApiError(403, "INVALID_PASSWORD", "Senha incorreta.");
    if (!valid || !credential) throw wrongPassword();
    const outcome = await this.database(() =>
      this.repository.deleteAccount(user.id, new Date(), credential.passwordHash),
    );
    if (outcome.status === "stale") throw wrongPassword();
    if (outcome.status === "blocked-admin")
      throw new ApiError(
        409,
        "ACCOUNT_DELETE_ADMIN",
        "Revogue o acesso de administrador antes de excluir a conta.",
      );
    if (outcome.status === "blocked-requests")
      throw new ApiError(
        409,
        "ACCOUNT_DELETE_PENDING",
        "Conclua ou cancele as solicitações em andamento antes de excluir a conta.",
      ).withDetails({ pending: outcome.pending });
    return { message: "Sua conta foi excluída." };
  }
  private async suspended(
    userId: string,
    s: Exclude<
      Awaited<ReturnType<SanctionsRepository["suspension"]>>,
      "LIFTED" | null
    >,
  ) {
    const details: SuspensionNotice = {
      reason: s.reason,
      createdAt: s.createdAt.toISOString(),
      endsAt: s.endsAt?.toISOString() ?? null,
      appeal: s.appeal
        ? {
            status: s.appeal.status,
            createdAt: s.appeal.createdAt.toISOString(),
          }
        : null,
      // Short-lived and single-purpose: cannot be used as an access token.
      appealToken: s.appeal
        ? null
        : await this.jwt.signAsync(
            { sub: userId, sanction: s.id },
            {
              secret: this.config.getOrThrow<string>("JWT_ACCESS_SECRET"),
              algorithm: "HS256",
              issuer: "omini-api",
              audience: APPEAL_AUDIENCE,
              expiresIn: "15m",
            },
          ),
    };
    return new ApiError(
      403,
      "ACCOUNT_SUSPENDED",
      s.endsAt
        ? "Sua conta está suspensa temporariamente."
        : "Sua conta está suspensa.",
    ).withDetails(details as unknown as Record<string, unknown>);
  }
  /** Review request of a suspension, authorised by the token from the login answer. */
  async appeal(appealToken: string, message: string) {
    let payload: { sub: string; sanction: string };
    try {
      payload = await this.jwt.verifyAsync(appealToken, {
        secret: this.config.getOrThrow<string>("JWT_ACCESS_SECRET"),
        algorithms: ["HS256"],
        issuer: "omini-api",
        audience: APPEAL_AUDIENCE,
      });
      if (
        typeof payload.sub !== "string" ||
        typeof payload.sanction !== "string"
      )
        throw Error();
    } catch {
      throw new ApiError(
        401,
        "APPEAL_EXPIRED",
        "O prazo para enviar o pedido expirou. Entre novamente para pedir a revisão.",
      );
    }
    const result = await this.database(() =>
      this.sanctions.appeal(payload.sub, payload.sanction, message),
    );
    if (result === "EXISTS")
      throw new ApiError(
        409,
        "APPEAL_EXISTS",
        "Você já pediu a revisão desta suspensão.",
      );
    if (result === "UNAVAILABLE")
      throw new ApiError(
        409,
        "APPEAL_UNAVAILABLE",
        "Esta suspensão não está mais em vigor. Tente entrar novamente.",
      );
    return { status: "OPEN" as const };
  }
  private async tokens(
    session: SessionRecord,
    refreshToken: string,
  ): Promise<AuthTokens> {
    const accessToken = await this.jwt.signAsync(
      { sub: session.user.id, sid: session.id },
      {
        secret: this.config.getOrThrow<string>("JWT_ACCESS_SECRET"),
        algorithm: "HS256",
        issuer: "omini-api",
        audience: "omini-mobile",
        expiresIn: "15m",
      },
    );
    return {
      user: this.expose(session.user),
      accessToken,
      refreshToken,
      accessExpiresAt: new Date(Date.now() + 900000).toISOString(),
      refreshExpiresAt: session.expiresAt.toISOString(),
    };
  }
  async authenticate(token: string): Promise<AuthUser> {
    let payload: { sub: string; sid: string };
    try {
      payload = await this.jwt.verifyAsync(token, {
        secret: this.config.getOrThrow<string>("JWT_ACCESS_SECRET"),
        algorithms: ["HS256"],
        issuer: "omini-api",
        audience: "omini-mobile",
      });
      const guid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!guid.test(payload.sub) || !guid.test(payload.sid)) throw expired();
    } catch {
      throw expired();
    }
    const user = await this.database(() =>
      this.repository.session(payload.sid, payload.sub, new Date()),
    );
    if (!user) throw expired();
    return this.expose(user);
  }
  async refresh(token: string): Promise<AuthTokens> {
    const next = randomBytes(32).toString("base64url");
    const session = await this.database(() =>
      this.repository.rotate(tokenHash(token), tokenHash(next), new Date()),
    );
    if (!session) throw expired();
    return this.tokens(session, next);
  }
  logout(token: string) {
    return this.database(() =>
      this.repository.revoke(tokenHash(token), new Date()),
    );
  }
  async addProfile(userId: string, role: ExperienceMode) {
    const user = await this.database(() =>
      this.repository.addProfile(userId, role),
    );
    if (!user)
      throw new ApiError(403, "PROFILE_UNAVAILABLE", "Perfil indisponível.");
    return this.expose(user);
  }
  async setHomeCity(userId: string, municipalityCode: string) {
    const town = municipalityById(municipalityCode);
    if (!town)
      throw new ApiError(
        400,
        "VALIDATION_ERROR",
        "Selecione sua cidade na lista.",
      );
    const user = await this.database(() =>
      this.repository.setHomeCity(userId, {
        city: town.city,
        state: town.state,
      }),
    );
    if (!user)
      throw new ApiError(
        403,
        "PROFILE_UNAVAILABLE",
        "Ative o perfil de cliente para definir sua cidade.",
      );
    return this.expose(user);
  }
  private expose(user: AuthUser): AuthUser {
    return {
      ...user,
      identityAvailable: this.config.get<boolean>("IDENTITY_ENABLED") === true,
    };
  }
}
