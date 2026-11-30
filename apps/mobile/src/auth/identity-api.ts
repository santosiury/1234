import type { IdentityStatus } from "@omini/shared";
import { AuthApi, AuthFailure } from "./api";
import type { SessionManager } from "./session-manager";
export type VerificationKind = "email" | "phone";
function status(value: unknown): IdentityStatus {
  if (
    !value ||
    typeof value !== "object" ||
    ![
      "emailVerified",
      "phoneVerified",
      "emailDeliveryAvailable",
      "smsDeliveryAvailable",
    ].every(
      (k) =>
        k in value &&
        typeof (value as Record<string, unknown>)[k] === "boolean",
    )
  )
    throw new AuthFailure(
      502,
      "INVALID_RESPONSE",
      "Resposta inesperada da API.",
    );
  return value as IdentityStatus;
}
export class IdentityApi {
  private readonly owner: string;
  constructor(
    private readonly manager: SessionManager,
    private readonly api = new AuthApi(),
  ) {
    this.owner = `${manager.state.user?.id ?? "guest"}:${manager.state.entryRevision ?? 0}`;
  }
  static recover(email: string) {
    return new AuthApi().request("password/forgot", {
      email: email.trim().toLowerCase(),
    });
  }
  static reset(email: string, token: string, password: string) {
    return new AuthApi().request("password/reset", {
      email: email.trim().toLowerCase(),
      token,
      password,
    });
  }
  private own<T>(operation: (access: string) => Promise<T>) {
    const check = () => {
      if (
        !this.manager.state.user ||
        `${this.manager.state.user.id}:${this.manager.state.entryRevision ?? 0}` !==
          this.owner
      )
        throw new AuthFailure(
          409,
          "IDENTITY_CHANGED",
          "A conta mudou. Abra a tela novamente.",
        );
    };
    return this.manager.request(async (access) => {
      check();
      const result = await operation(access);
      check();
      return result;
    });
  }
  async status() {
    return this.own(async (access) =>
      status(await this.api.request("identity", undefined, access)),
    );
  }
  request(kind: VerificationKind) {
    return this.own((access) =>
      this.api.request(`${kind}/verification/request`, {}, access),
    );
  }
  confirm(kind: VerificationKind, code: string) {
    return this.own(async (access) =>
      status(
        await this.api.request(
          `${kind}/verification/confirm`,
          { code },
          access,
        ),
      ),
    );
  }
}
