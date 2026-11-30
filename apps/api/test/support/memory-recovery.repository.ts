import {
  RecoveryOutboxRepository,
  type RecoveryJob,
} from "../../src/auth/identity-recovery.repository";
type Row = Omit<RecoveryJob, "leaseToken" | "payload"> & {
  payload: string | null;
  leaseToken: string | null;
  leaseUntil: number;
  createdAt: number;
  expiresAt: number;
  availableAt: number;
  completed: boolean;
  failed: boolean;
};
/** Persistent-state simulation shared across worker instances; tests only. */
export class MemoryRecoveryOutboxRepository extends RecoveryOutboxRepository {
  now = Date.now();
  rows = new Map<string, Row>();
  failWrites = false;
  async enqueue(input: Pick<RecoveryJob, "id" | "payload" | "recipientHash">) {
    if (
      this.failWrites ||
      [...this.rows.values()].filter(
        (r) => !r.completed && !r.failed && r.expiresAt > this.now,
      ).length >= 200
    )
      throw new Error("private storage failure");
    this.rows.set(input.id, {
      ...input,
      leaseToken: null,
      leaseUntil: 0,
      attempts: 0,
      createdAt: this.now,
      expiresAt: this.now + 900000,
      availableAt: this.now,
      completed: false,
      failed: false,
    });
  }
  async claim(): Promise<RecoveryJob | null> {
    for (const r of this.rows.values())
      if (
        !r.completed &&
        !r.failed &&
        (r.expiresAt <= this.now ||
          (r.attempts >= 5 && r.leaseUntil <= this.now))
      ) {
        r.failed = true;
        r.payload = null;
        r.leaseToken = null;
        r.leaseUntil = 0;
      }
    const row = [...this.rows.values()].find(
      (r) =>
        !r.completed &&
        !r.failed &&
        r.expiresAt > this.now &&
        r.availableAt <= this.now &&
        r.leaseUntil <= this.now &&
        r.attempts < 5,
    );
    if (!row?.payload) return null;
    row.attempts++;
    row.leaseToken = `lease-${row.attempts}`;
    row.leaseUntil = this.now + 60000;
    return {
      id: row.id,
      payload: row.payload,
      recipientHash: row.recipientHash,
      leaseToken: row.leaseToken,
      attempts: row.attempts,
    };
  }
  async finish(job: RecoveryJob, success: boolean) {
    const row = this.rows.get(job.id);
    if (
      !row ||
      row.leaseToken !== job.leaseToken ||
      row.failed ||
      row.completed
    )
      return;
    row.leaseToken = null;
    row.leaseUntil = 0;
    if (success || job.attempts >= 5) {
      row.completed = success;
      row.failed = !success;
      row.payload = null;
    } else row.availableAt = this.now + job.attempts * 60000;
  }
  cancel(recipientHash: string) {
    for (const r of this.rows.values())
      if (r.recipientHash === recipientHash && !r.completed && !r.failed) {
        r.failed = true;
        r.payload = null;
        r.leaseToken = null;
        r.leaseUntil = 0;
      }
  }
}
