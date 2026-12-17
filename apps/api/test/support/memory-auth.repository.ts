import { randomUUID } from "node:crypto";
import { ApiError } from "../../src/api-error";
import type {
  AuthUser,
  ContactInput,
  ExperienceMode,
  RegisterInput,
} from "@omini/shared";
import { municipalityById } from "@omini/shared";
import {
  AuthRepository,
  CredentialRecord,
  DeleteAccountOutcome,
  PendingRequestSummary,
  SessionRecord,
  SESSION_LIFETIME_MS,
} from "../../src/auth/auth.repository";
// Test double only: production uses SQL Server through PrismaAuthRepository.
export class MemoryAuthRepository extends AuthRepository {
  contacts = new Map<string, ContactInput>();
  users = new Map<string, CredentialRecord>();
  sessions = new Map<string, SessionRecord & { revoked: boolean }>();
  refreshTokens = new Map<
    string,
    { sessionId: string; consumed: boolean; expires: Date }
  >();
  blocked = new Set<ExperienceMode>();
  // Test hooks for the deletion guards (keyed by userId).
  pending = new Map<string, PendingRequestSummary[]>();
  admins = new Set<string>();
  async register(input: RegisterInput, passwordHash: string) {
    if (this.users.has(input.email)) return;
    const user: AuthUser = {
      contactReady:
        input.profiles.includes("client") && !!input.contact?.shareContact,
      id: randomUUID(),
      email: input.email,
      displayName: input.displayName,
      ...(input.profiles.includes("client")
        ? {
            homeCity: input.homeCity
              ? (() => {
                  const town = municipalityById(
                    input.homeCity.municipalityCode,
                  )!;
                  return { city: town.city, state: town.state };
                })()
              : { city: "Araranguá", state: "SC" },
          }
        : {}),
      profiles: {
        client: input.profiles.includes("client"),
        provider: input.profiles.includes("provider"),
      },
    };
    if (input.contact)
      this.contacts.set(user.id, {
        ...input.contact,
        shareContact:
          input.profiles.includes("client") && input.contact.shareContact,
      });
    this.users.set(input.email, { user, passwordHash, active: true });
  }
  async credential(email: string) {
    return this.users.get(email) ?? null;
  }
  async createSession(
    userId: string,
    hash: string,
    now: Date,
    expectedPasswordHash?: string,
  ) {
    const record = [...this.users.values()].find(
      (value) => value.user.id === userId,
    )!;
    if (
      !record.active ||
      (expectedPasswordHash !== undefined &&
        record.passwordHash !== expectedPasswordHash)
    )
      return null;
    const session = {
      id: randomUUID(),
      user: record.user,
      expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS),
      revoked: false,
    };
    this.sessions.set(session.id, session);
    this.refreshTokens.set(hash, {
      sessionId: session.id,
      consumed: false,
      expires: session.expiresAt,
    });
    return session;
  }
  async session(id: string, userId: string, now: Date) {
    const session = this.sessions.get(id);
    const active = [...this.users.values()].some(
      (value) => value.user.id === userId && value.active,
    );
    return session &&
      !session.revoked &&
      session.user.id === userId &&
      session.expiresAt > now &&
      active
      ? session.user
      : null;
  }
  async rotate(hash: string, nextHash: string, now: Date) {
    const token = this.refreshTokens.get(hash);
    const session = token ? this.sessions.get(token.sessionId) : undefined;
    if (
      !token ||
      !session ||
      session.revoked ||
      token.expires <= now ||
      !(await this.session(session.id, session.user.id, now))
    )
      return null;
    if (token.consumed) {
      session.revoked = true;
      return null;
    }
    token.consumed = true;
    this.refreshTokens.set(nextHash, {
      sessionId: session.id,
      consumed: false,
      expires: session.expiresAt,
    });
    return session;
  }
  async revoke(hash: string) {
    const token = this.refreshTokens.get(hash);
    const session = token ? this.sessions.get(token.sessionId) : undefined;
    if (session) session.revoked = true;
  }
  async addProfile(userId: string, role: ExperienceMode) {
    const record = [...this.users.values()].find(
      (value) => value.user.id === userId && value.active,
    );
    if (!record || this.blocked.has(role)) return null;
    if (role === "client" && !record.user.contactReady)
      throw new ApiError(400, "CONTACT_REQUIRED", "Atualize o contato.");
    record.user.profiles[role] = true;
    if (role === "client" && !record.user.homeCity)
      record.user.homeCity = { city: "Araranguá", state: "SC" };
    return record.user;
  }
  async setHomeCity(userId: string, city: { city: string; state: string }) {
    const record = [...this.users.values()].find(
      (value) => value.user.id === userId && value.active,
    );
    if (!record?.user.profiles.client) return null;
    record.user.homeCity = city;
    return record.user;
  }
  async credentialFor(userId: string) {
    const record = [...this.users.values()].find(
      (value) => value.user.id === userId,
    );
    return record ? { passwordHash: record.passwordHash } : null;
  }
  async deleteAccount(
    userId: string,
    _now: Date,
    expectedPasswordHash: string,
  ): Promise<DeleteAccountOutcome> {
    const entry = [...this.users.entries()].find(
      ([, value]) => value.user.id === userId,
    );
    if (!entry) return { status: "stale" };
    const [email, record] = entry;
    if (record.passwordHash !== expectedPasswordHash) return { status: "stale" };
    if (this.admins.has(userId)) return { status: "blocked-admin" };
    const pending = this.pending.get(userId) ?? [];
    if (pending.length) return { status: "blocked-requests", pending };
    record.active = false;
    record.user.displayName = "Usuário removido";
    record.user.email = `excluido-${userId}@removido.omini.invalid`;
    record.user.profiles = { client: false, provider: false };
    record.user.contactReady = false;
    record.user.hasProviderServices = false;
    delete record.user.homeCity;
    this.contacts.delete(userId);
    for (const session of this.sessions.values())
      if (session.user.id === userId) session.revoked = true;
    // Free the real e-mail so the person can register again later.
    this.users.delete(email);
    this.users.set(record.user.email, record);
    return { status: "done" };
  }
}
