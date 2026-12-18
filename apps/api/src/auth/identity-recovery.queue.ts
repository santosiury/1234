import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  RecoveryOutboxRepository,
  type RecoveryJob,
} from "./identity-recovery.repository";
/** SQL-backed outbox. Only an authenticated ciphertext of the email is stored;
 * tokens are derived per job in memory, never persisted for delivery. */
@Injectable()
export class IdentityRecoveryQueue
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(IdentityRecoveryQueue.name);
  private handler?: (email: string, operationId: string) => Promise<void>;
  private timer?: ReturnType<typeof setInterval>;
  private active?: Promise<void>;
  private stopped = false;
  constructor(
    @Inject(RecoveryOutboxRepository)
    private readonly repo: RecoveryOutboxRepository,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}
  register(handler: (email: string, operationId: string) => Promise<void>) {
    this.handler = handler;
  }
  private key() {
    return Buffer.from(
      hkdfSync(
        "sha256",
        this.config.getOrThrow<string>("IDENTITY_CHALLENGE_SECRET"),
        "omini-identity-v1",
        "recovery-outbox-email",
        32,
      ),
    );
  }
  private encrypt(email: string, id: string) {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", this.key(), iv);
    cipher.setAAD(Buffer.from(id));
    const data = Buffer.concat([cipher.update(email, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
  }
  private decrypt(job: RecoveryJob) {
    const raw = Buffer.from(job.payload, "base64url");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.key(),
      raw.subarray(0, 12),
    );
    decipher.setAAD(Buffer.from(job.id));
    decipher.setAuthTag(raw.subarray(12, 28));
    const email = Buffer.concat([
      decipher.update(raw.subarray(28)),
      decipher.final(),
    ]).toString("utf8");
    if (this.recipientHash(email) !== job.recipientHash)
      throw new Error("Invalid recovery envelope");
    return email;
  }
  private recipientHash(email: string) {
    return createHmac(
      "sha256",
      this.config.getOrThrow<string>("IDENTITY_CHALLENGE_SECRET"),
    )
      .update(JSON.stringify(["target", "PASSWORD_RESET", email]))
      .digest("hex");
  }
  async enqueue(email: string) {
    const id = randomUUID();
    const recipientHash = this.recipientHash(email);
    await this.repo.enqueue({
      id,
      payload: this.encrypt(email, id),
      recipientHash,
    });
    // Response means durably accepted for processing, never delivered.
    setImmediate(() => {
      void this.idle();
    });
  }
  onApplicationBootstrap() {
    if (!this.config.get<boolean>("IDENTITY_ENABLED")) return;
    this.timer = setInterval(() => {
      void this.idle();
    }, 2000);
    this.timer.unref();
    void this.idle();
  }
  async onModuleDestroy() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.active;
  }
  idle(): Promise<void> {
    if (this.active) return this.active;
    if (this.stopped || !this.handler) return Promise.resolve();
    const worker = async () => {
      while (!this.stopped) {
        const job = await this.repo.claim();
        if (!job) return;
        try {
          await this.handler!(this.decrypt(job), job.id);
          await this.repo.finish(job, true);
        } catch {
          // Retry with the same operation/token, no raw exception or PII in logs.
          await this.repo.finish(job, false);
          this.logger.warn(
            "Recovery delivery deferred or exhausted; details suppressed.",
          );
        }
      }
    };
    // Wait for both workers even if one fails: Promise.all would release the
    // local concurrency/shutdown guard while its sibling was still running.
    this.active = Promise.allSettled([worker(), worker()])
      .then((results) => {
        if (results.some((result) => result.status === "rejected"))
          this.logger.warn(
            "Recovery storage temporarily unavailable; durable jobs retained.",
          );
      })
      .finally(() => {
        this.active = undefined;
      });
    return this.active;
  }
}
