import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { IdentityPurpose } from "@omini/shared";
export type IdentityChannel = "EMAIL" | "SMS";
export interface IdentityMessage {
  channel: IdentityChannel;
  destination: string;
  purpose: IdentityPurpose;
  secret: string;
  expiresInSeconds?: number;
  deliveryId?: string;
}
export abstract class IdentityDelivery {
  abstract available(channel: IdentityChannel): boolean;
  /** Resolve only after the configured service explicitly accepts this delivery. */
  abstract send(message: IdentityMessage): Promise<void>;
}
@Injectable()
export class HttpsIdentityDelivery extends IdentityDelivery {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {
    super();
  }
  available(channel: IdentityChannel) {
    return this.config.get(`IDENTITY_${channel}_TRANSPORT`) === "https";
  }
  async send(message: IdentityMessage) {
    if (!this.available(message.channel))
      throw new Error("Delivery unavailable");
    try {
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
}
