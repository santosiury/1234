import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { IdentityPurpose } from "@omini/shared";
import {
  codeEmail,
  noticeEmail,
  type IdentityEmail,
  type IdentityNoticeKind,
} from "./identity-email";
export type IdentityChannel = "EMAIL" | "SMS";
export interface IdentityMessage {
  channel: IdentityChannel;
  destination: string;
  purpose: IdentityPurpose;
  secret: string;
  expiresInSeconds?: number;
  deliveryId?: string;
}
export interface IdentityNotice {
  destination: string;
  kind: IdentityNoticeKind;
}
export const RESEND_EMAILS_URL = "https://api.resend.com/emails";
export abstract class IdentityDelivery {
  abstract available(channel: IdentityChannel): boolean;
  /** Resolve only after the configured service explicitly accepts this delivery. */
  abstract send(message: IdentityMessage): Promise<void>;
  /** Informative e-mail with no secret. Resolves without sending when e-mail
   * goes through the relay, which only carries codes. */
  abstract notify(notice: IdentityNotice): Promise<void>;
}
@Injectable()
export class HttpsIdentityDelivery extends IdentityDelivery {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {
    super();
  }
  private transport(channel: IdentityChannel) {
    return this.config.get<string>(`IDENTITY_${channel}_TRANSPORT`);
  }
  available(channel: IdentityChannel) {
    const mode = this.transport(channel);
    return mode === "https" || (channel === "EMAIL" && mode === "resend");
  }
  async send(message: IdentityMessage) {
    if (!this.available(message.channel))
      throw new Error("Delivery unavailable");
    try {
      if (this.transport(message.channel) === "resend")
        return await this.resend(
          message.destination,
          codeEmail(
            message.purpose,
            message.secret,
            message.expiresInSeconds ?? 900,
          ),
          message.deliveryId,
        );
      const response = await fetch(
        this.config.getOrThrow<string>(`IDENTITY_${message.channel}_URL`),
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(5000),
          headers: {
            "Content-Type": "application/json",
            ...(message.deliveryId
              ? { "Idempotency-Key": message.deliveryId }
              : {}),
            Authorization: `Bearer ${this.config.getOrThrow<string>(`IDENTITY_${message.channel}_TOKEN`)}`,
          },
          body: JSON.stringify({
            channel: message.channel,
            destination: message.destination,
            purpose: message.purpose,
            secret: message.secret,
            expiresInSeconds: message.expiresInSeconds ?? 900,
          }),
        },
      );
      if (![200, 202].includes(response.status)) throw new Error();
      const result: unknown = await response.json();
      if (
        !result ||
        typeof result !== "object" ||
        !("accepted" in result) ||
        result.accepted !== true
      )
        throw new Error();
    } catch {
      throw new Error("Delivery unavailable");
    }
  }
  async notify(notice: IdentityNotice) {
    if (this.transport("EMAIL") !== "resend") return;
    try {
      await this.resend(notice.destination, noticeEmail(notice.kind));
    } catch {
      throw new Error("Delivery unavailable");
    }
  }
  /** Resend accepts with 200 and an e-mail ID. The idempotency key makes a
   * retried recovery job return the first acceptance instead of a 2nd e-mail. */
  private async resend(to: string, email: IdentityEmail, deliveryId?: string) {
    const response = await fetch(RESEND_EMAILS_URL, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.getOrThrow<string>("RESEND_API_KEY")}`,
        ...(deliveryId ? { "Idempotency-Key": `identity/${deliveryId}` } : {}),
      },
      body: JSON.stringify({
        from: this.config.getOrThrow<string>("IDENTITY_EMAIL_FROM"),
        to: [to],
        subject: email.subject,
        html: email.html,
        text: email.text,
      }),
    });
    if (response.status !== 200) throw new Error();
    const result: unknown = await response.json();
    if (
      !result ||
      typeof result !== "object" ||
      !("id" in result) ||
      typeof result.id !== "string" ||
      !result.id
    )
      throw new Error();
  }
}
