import type {
  AuthUser,
  ExperienceMode,
  RegisterInput,
  RequestStatus,
} from "@omini/shared";
export interface CredentialRecord {
  user: AuthUser;
  passwordHash: string;
  active: boolean;
}
/** A non-final request that keeps an account from being deleted. */
export interface PendingRequestSummary {
  id: string;
  status: RequestStatus;
  counterpart: string;
}
export type DeleteAccountOutcome =
  | { status: "done" }
  /** The password changed between reauthentication and the transaction. */
  | { status: "stale" }
  /** The account still holds an active administrative grant. */
  | { status: "blocked-admin" }
  /** The account has requests that are neither completed nor cancelled. */
  | { status: "blocked-requests"; pending: PendingRequestSummary[] };
export interface SessionRecord {
  id: string;
  expiresAt: Date;
  user: AuthUser;
}
export abstract class AuthRepository {
  abstract register(input: RegisterInput, passwordHash: string): Promise<void>;
  abstract credential(email: string): Promise<CredentialRecord | null>;
  abstract createSession(
    userId: string,
    hash: string,
    now: Date,
    expectedPasswordHash?: string,
  ): Promise<SessionRecord | null>;
  abstract session(
    id: string,
    userId: string,
    now: Date,
  ): Promise<AuthUser | null>;
  abstract rotate(
    hash: string,
    nextHash: string,
    now: Date,
  ): Promise<SessionRecord | null>;
  abstract revoke(hash: string, now: Date): Promise<void>;
  abstract addProfile(
    userId: string,
    role: ExperienceMode,
  ): Promise<AuthUser | null>;
  /** Updates the active client profile city; null when there is none. */
  abstract setHomeCity(
    userId: string,
    city: { city: string; state: string },
  ): Promise<AuthUser | null>;
  /** Current password hash for reauthentication; null when there is none. */
  abstract credentialFor(
    userId: string,
  ): Promise<{ passwordHash: string } | null>;
  /**
   * Irreversibly deletes the account: anonymises personal data, drops the
   * credential and revokes every session. Refuses when the account is an active
   * administrator or still has non-final requests. `expectedPasswordHash` is
   * re-checked inside the transaction so a concurrent password change aborts it.
   */
  abstract deleteAccount(
    userId: string,
    now: Date,
    expectedPasswordHash: string,
  ): Promise<DeleteAccountOutcome>;
}
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
