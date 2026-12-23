import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHmac, randomInt } from "node:crypto";
import {
  RECOVERY_MESSAGE,
  type IdentityPurpose,
  type IdentityStatus,
} from "@omini/shared";
import { ApiError } from "../api-error";
import { PasswordService } from "./password.service";
import {
  IdentityRepository,
  type IdentityAccount,
} from "./identity.repository";
import { IdentityDelivery } from "./identity.delivery";
import { IdentityRecoveryQueue } from "./identity-recovery.queue";
export function identityDigest(key: string, ...parts: string[]) {
  return createHmac("sha256", key).update(JSON.stringify(parts)).digest("hex");
}
const invalid = () =>
  new ApiError(
    400,
    "IDENTITY_PROOF_INVALID",
    "Código inválido, expirado ou indisponível. Solicite outro código.",
  );
/** 6 digits from an HMAC; the modulo bias over 48 bits is negligible. */
export function recoveryCode(key: string, operationId: string) {
  const digest = identityDigest(key, "recovery-delivery-code", operationId);
  return String(parseInt(digest.slice(0, 12), 16) % 1000000).padStart(6, "0");
}
@Injectable()
export class IdentityService {
  private readonly logger = new Logger(IdentityService.name);
  constructor(
    @Inject(IdentityRepository) private readonly repo: IdentityRepository,
    @Inject(IdentityDelivery) private readonly delivery: IdentityDelivery,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(IdentityRecoveryQueue)
    private readonly recovery: IdentityRecoveryQueue,
  ) {
    this.recovery.register(async (email, operationId) => {
      const account = await this.repo.account({ email });
      if (account) await this.issue(account, "PASSWORD_RESET", operationId);
    });
  }
  private enabled() {
    if (!this.config.get<boolean>("IDENTITY_ENABLED"))
      throw new ApiError(
        503,
        "IDENTITY_UNAVAILABLE",
        "Recuperação e verificação de contatos ainda não estão disponíveis.",
      );
  }
  private async run<T>(fn: () => Promise<T>) {
    this.enabled();
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(
        503,
        "IDENTITY_UNAVAILABLE",
        "Não foi possível concluir. Tente novamente mais tarde.",
      );
    }
  }
  private target(account: IdentityAccount, purpose: IdentityPurpose) {
    return purpose === "PHONE_VERIFY"
      ? account.phone
      : account.email.trim().toLowerCase();
  }
  private proof(
    account: IdentityAccount,
    purpose: IdentityPurpose,
    secret: string,
  ) {
    const recipient = this.target(account, purpose);
    if (!recipient) throw invalid();
    const key = this.config.getOrThrow<string>("IDENTITY_CHALLENGE_SECRET");
    const recipientHash = identityDigest(key, "target", purpose, recipient);
    return {
      userId: account.id,
      purpose,
      recipient,
      recipientHash,
      // Every proof is a 6-digit code bound to the user and the recipient.
      // Guessing is bounded by attempts per code and codes per recipient.
      secretHash: identityDigest(
        key,
        "proof",
        purpose,
        account.id,
        recipientHash,
        secret,
      ),
    };
  }
  requestRecovery(email: string) {
    return this.run(async () => {
      // Check global transport availability before account lookup: this response
      // must never distinguish an existing/disabled/unknown account.
      if (!this.delivery.available("EMAIL"))
        throw new ApiError(
          503,
          "IDENTITY_DELIVERY_UNAVAILABLE",
          "O envio de e-mail está indisponível. Tente novamente mais tarde.",
        );
      await this.recovery.enqueue(email);
      return { message: RECOVERY_MESSAGE };
    });
  }
  private async issue(
    account: IdentityAccount,
    purpose: IdentityPurpose,
    operationId?: string,
  ) {
    const channel = purpose === "PHONE_VERIFY" ? "SMS" : "EMAIL";
    if (!this.delivery.available(channel))
      throw new ApiError(
        503,
        "IDENTITY_DELIVERY_UNAVAILABLE",
        `O envio de ${channel === "SMS" ? "SMS" : "e-mail"} está indisponível.`,
      );
    // Lease retries of one recovery job must resend the same code, so it is
    // derived from the job ID instead of being stored.
    const secret = operationId
      ? recoveryCode(
          this.config.getOrThrow<string>("IDENTITY_CHALLENGE_SECRET"),
          operationId,
        )
      : String(randomInt(1000000)).padStart(6, "0");
    const proof = this.proof(account, purpose, secret);
    const issued = await this.repo.issue(proof, operationId);
    if (!issued) {
      if (operationId) return;
      throw new ApiError(
        429,
        "IDENTITY_COOLDOWN",
        "Aguarde um minuto antes de solicitar outro código.",
        [],
        60,
      );
    }
    try {
      await this.delivery.send({
        channel,
        destination: proof.recipient,
        purpose,
        secret,
        expiresInSeconds: issued.expiresInSeconds,
        ...(operationId ? { deliveryId: operationId } : {}),
      });
    } catch {
      if (!operationId) await this.repo.delivered(issued.id, false);
      throw new ApiError(
        503,
        "IDENTITY_DELIVERY_UNAVAILABLE",
        "O serviço não confirmou o envio. Tente novamente mais tarde.",
      );
    }
    await this.repo.delivered(issued.id, true);
  }
  reset(email: string, code: string, password: string) {
    return this.run(async () => {
      const account = await this.repo.account({ email });
      if (
        !account ||
        !(await this.repo.consume(
          this.proof(account, "PASSWORD_RESET", code),
          () => this.passwords.hash(password),
        ))
      )
        throw invalid();
      // The new password is already saved; a failed notice must not undo it.
      await this.delivery
        .notify({
          destination: account.email.trim().toLowerCase(),
          kind: "PASSWORD_CHANGED",
        })
        .catch(() =>
          this.logger.warn("Aviso de senha alterada não foi aceito."),
        );
      return { message: "Senha redefinida. Entre novamente com a nova senha." };
    });
  }
  requestVerification(
    userId: string,
    purpose: "EMAIL_VERIFY" | "PHONE_VERIFY",
  ) {
    return this.run(async () => {
      const account = await this.repo.account({ id: userId });
      if (!account) throw invalid();
      await this.issue(account, purpose);
      return {
        message:
          "Código aceito pelo serviço de envio. Confira sua caixa de entrada.",
        retryAfterSeconds: 60,
      };
    });
  }
  confirm(
    userId: string,
    purpose: "EMAIL_VERIFY" | "PHONE_VERIFY",
    code: string,
  ) {
    return this.run(async () => {
      const account = await this.repo.account({ id: userId });
      if (
        !account ||
        !(await this.repo.consume(this.proof(account, purpose, code)))
      )
        throw invalid();
      return this.status(userId);
    });
  }
  status(userId: string): Promise<IdentityStatus> {
    return this.run(async () => {
      const account = await this.repo.account({ id: userId });
      if (!account) throw invalid();
      const rows = await this.repo.verified(userId);
      const match = (purpose: "EMAIL_VERIFY" | "PHONE_VERIFY") => {
        if (!this.target(account, purpose)) return false;
        return rows.some(
          (r) =>
            r.purpose === purpose &&
            r.recipientHash === this.proof(account, purpose, "").recipientHash,
        );
      };
      return {
        emailVerified: match("EMAIL_VERIFY"),
        phoneVerified: match("PHONE_VERIFY"),
        emailDeliveryAvailable: this.delivery.available("EMAIL"),
        smsDeliveryAvailable: this.delivery.available("SMS"),
      };
    });
  }
}
