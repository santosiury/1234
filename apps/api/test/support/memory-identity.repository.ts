import type { MemoryRecoveryOutboxRepository } from "./memory-recovery.repository";
import { randomUUID } from "node:crypto";
import {
  IDENTITY_COOLDOWN_MS,
  IDENTITY_MAX_ATTEMPTS,
  IDENTITY_TTL_MS,
  type IdentityPurpose,
} from "@omini/shared";
import {
  IdentityRepository,
  type IdentityProof,
} from "../../src/auth/identity.repository";
import { equalIdentityHash } from "../../src/auth/prisma-identity.repository";
import type { MemoryAuthRepository } from "./memory-auth.repository";
type Challenge = Omit<IdentityProof, "recipient"> & {
  id: string;
  createdAt: number;
  expiresAt: number;
  consumedAt: number | null;
  attempts: number;
  deliveryState: string;
};
/** Test double only. Production never selects this implementation. */
export class MemoryIdentityRepository extends IdentityRepository {
  private clock = Date.now();
  get now() {
    return this.outbox?.now ?? this.clock;
  }
  set now(value: number) {
    this.clock = value;
    if (this.outbox) this.outbox.now = value;
  }
  rows: Challenge[] = [];
  checks = new Map<
    string,
    { purpose: string; recipientHash: string; invalidated: boolean }
  >();
  private tail: Promise<unknown> = Promise.resolve();
  constructor(
    readonly auth: MemoryAuthRepository,
    readonly outbox?: MemoryRecoveryOutboxRepository,
  ) {
    super();
  }
  private exclusive<T>(f: () => Promise<T>) {
    const result = this.tail.then(f, f);
    this.tail = result.catch(() => undefined);
    return result;
  }
  async account(key: { email: string } | { id: string }) {
    const row = [...this.auth.users.values()].find(
      (r) =>
        r.active &&
        ("email" in key ? r.user.email === key.email : r.user.id === key.id),
    );
    return row
      ? {
          id: row.user.id,
          email: row.user.email,
          phone: this.auth.contacts.get(row.user.id)?.phone ?? null,
        }
      : null;
  }
  private async current(p: IdentityProof) {
    const row = await this.account({ id: p.userId });
    return (
      row &&
      (p.purpose === "PHONE_VERIFY" ? row.phone : row.email) === p.recipient
    );
  }
  async recoveryAccount(secretHash: string) {
    const row = this.rows.find(
      (r) =>
        r.purpose === "PASSWORD_RESET" &&
        r.secretHash === secretHash &&
        !r.consumedAt &&
        r.deliveryState === "SENT",
    );
    return row ? this.account({ id: row.userId }) : null;
  }
  issue(p: IdentityProof, operationId?: string) {
    return this.exclusive(async () => {
      if (!(await this.current(p))) return null;
      if (operationId) {
        const existing = this.rows.find((r) => r.id === operationId);
        if (existing) {
          if (
            existing.userId !== p.userId ||
            existing.purpose !== "PASSWORD_RESET" ||
            existing.secretHash !== p.secretHash ||
            existing.recipientHash !== p.recipientHash ||
            existing.consumedAt ||
            existing.expiresAt <= this.now ||
            existing.deliveryState !== "PENDING"
          )
            return null;
          return {
            id: existing.id,
            expiresInSeconds: Math.max(
              1,
              Math.floor((existing.expiresAt - this.now) / 1000),
            ),
          };
        }
      }
      const recent = this.rows
        .filter(
          (r) =>
            r.purpose === p.purpose &&
            r.recipientHash === p.recipientHash &&
            r.createdAt > this.now - 3600000,
        )
        .sort((a, b) => b.createdAt - a.createdAt);
      if (
        recent.length >= 10 ||
        (recent[0] && this.now - recent[0].createdAt < IDENTITY_COOLDOWN_MS)
      )
        return null;
      for (const r of this.rows)
        if (r.userId === p.userId && r.purpose === p.purpose && !r.consumedAt)
          r.consumedAt = this.now;
      const { recipient: _recipient, ...safe } = p;
      void _recipient;
      const row = {
        ...safe,
        id: operationId ?? randomUUID(),
        createdAt: this.now,
        expiresAt: this.now + IDENTITY_TTL_MS,
        consumedAt: null,
        attempts: 0,
        deliveryState: "PENDING",
      };
      this.rows.push(row);
      return { id: row.id, expiresInSeconds: IDENTITY_TTL_MS / 1000 };
    });
  }
  async delivered(id: string, accepted: boolean) {
    const r = this.rows.find(
      (r) => r.id === id && !r.consumedAt && r.deliveryState === "PENDING",
    );
    if (r) r.deliveryState = accepted ? "SENT" : "FAILED";
  }
  consume(p: IdentityProof, hash?: () => Promise<string>) {
    return this.exclusive(async () => {
      if (!(await this.current(p))) return false;
      const r = this.rows
        .filter((r) => r.userId === p.userId && r.purpose === p.purpose)
        .sort((a, b) => b.createdAt - a.createdAt)[0];
      if (
        !r ||
        r.consumedAt ||
        r.expiresAt <= this.now ||
        r.attempts >= IDENTITY_MAX_ATTEMPTS ||
        r.deliveryState !== "SENT"
      )
        return false;
      if (
        !equalIdentityHash(r.secretHash, p.secretHash) ||
        !equalIdentityHash(r.recipientHash, p.recipientHash)
      ) {
        r.attempts++;
        if (r.attempts >= 5) r.consumedAt = this.now;
        return false;
      }
      const next = p.purpose === "PASSWORD_RESET" ? await hash!() : null;
      r.consumedAt = this.now;
      if (next) {
        const credential = [...this.auth.users.values()].find(
          (v) => v.user.id === p.userId,
        )!;
        credential.passwordHash = next;
        this.outbox?.cancel(p.recipientHash);
        for (const s of this.auth.sessions.values())
          if (s.user.id === p.userId) s.revoked = true;
        for (const c of this.rows)
          if (c.userId === p.userId && !c.consumedAt) c.consumedAt = this.now;
      } else
        this.checks.set(p.userId + ":" + p.purpose, {
          purpose: p.purpose,
          recipientHash: p.recipientHash,
          invalidated: false,
        });
      return true;
    });
  }
  async verified(id: string) {
    return [...this.checks]
      .filter(([k, r]) => k.startsWith(id + ":") && !r.invalidated)
      .map(([, r]) => ({ purpose: r.purpose, recipientHash: r.recipientHash }));
  }
  changeContact(id: string, purpose: IdentityPurpose, value: string) {
    const row = [...this.auth.users.values()].find((r) => r.user.id === id)!;
    if (purpose === "PHONE_VERIFY")
      this.auth.contacts.set(id, {
        phone: value,
        hasWhatsapp: true,
        shareContact: false,
      });
    else {
      this.auth.users.delete(row.user.email);
      row.user.email = value;
      this.auth.users.set(value, row);
    }
    for (const r of this.rows)
      if (
        r.userId === id &&
        (r.purpose === purpose ||
          (purpose === "EMAIL_VERIFY" && r.purpose === "PASSWORD_RESET"))
      )
        r.consumedAt = this.now;
    const receipt = this.checks.get(id + ":" + purpose);
    if (receipt) receipt.invalidated = true;
  }
}
