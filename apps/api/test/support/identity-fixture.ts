import { MemoryRecoveryOutboxRepository } from "./memory-recovery.repository";
import { randomBytes } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { IdentityService } from "../../src/auth/identity.service";
import {
  IdentityDelivery,
  type IdentityMessage,
  type IdentityNotice,
  type IdentityChannel,
} from "../../src/auth/identity.delivery";
import { IdentityRecoveryQueue } from "../../src/auth/identity-recovery.queue";
import { PasswordService } from "../../src/auth/password.service";
import { MemoryAuthRepository } from "./memory-auth.repository";
import { MemoryIdentityRepository } from "./memory-identity.repository";
export class RecordingDelivery extends IdentityDelivery {
  sent: IdentityMessage[] = [];
  enabled = true;
  fail = false;
  disabled = new Set<IdentityChannel>();
  available(channel: IdentityChannel) {
    return this.enabled && !this.disabled.has(channel);
  }
  notices: IdentityNotice[] = [];
  failNotice = false;
  async send(m: IdentityMessage) {
    if (this.fail) throw new Error("private provider credentials");
    this.sent.push(m);
  }
  async notify(n: IdentityNotice) {
    if (this.failNotice) throw new Error("private provider credentials");
    this.notices.push(n);
  }
}
export const registration = {
  displayName: "Pessoa teste",
  email: "pessoa@example.test",
  password: "uma senha inicial segura",
  profiles: ["client" as const, "provider" as const],
  contact: { phone: "+5548998765432", hasWhatsapp: true, shareContact: true },
};
export const passwords = new PasswordService(),
  seedHash = passwords.hash(registration.password);
export async function identityFixture() {
  const auth = new MemoryAuthRepository();
  await auth.register(registration, await seedHash);
  const outbox = new MemoryRecoveryOutboxRepository();
  const repo = new MemoryIdentityRepository(auth, outbox),
    delivery = new RecordingDelivery();
  const config = new ConfigService({
    IDENTITY_ENABLED: true,
    IDENTITY_CHALLENGE_SECRET: randomBytes(64).toString("hex"),
  });
  const queue = new IdentityRecoveryQueue(outbox, config);
  const service = new IdentityService(repo, delivery, passwords, config, queue);
  return {
    auth,
    repo,
    delivery,
    queue,
    outbox,
    config,
    service,
    id: auth.users.get(registration.email)!.user.id,
  };
}
