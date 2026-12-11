import type {
  AccountNotice,
  AppealStatus,
  SanctionReason,
} from "@omini/shared";
export interface ActiveSuspension {
  id: string;
  reason: SanctionReason;
  createdAt: Date;
  endsAt: Date | null;
  appeal: { status: AppealStatus; createdAt: Date } | null;
}
/** Account-facing side of B4 sanctions (login, appeal, warnings). */
export abstract class SanctionsRepository {
  /**
   * Suspension in force for the account. One whose end date has passed is
   * lifted and the account reactivated in the same transaction ("LIFTED").
   */
  abstract suspension(
    userId: string,
  ): Promise<ActiveSuspension | "LIFTED" | null>;
  /** One appeal per suspension, only while it is in force. */
  abstract appeal(
    userId: string,
    sanctionId: string,
    message: string,
  ): Promise<"CREATED" | "EXISTS" | "UNAVAILABLE">;
  /** Warnings the account has not acknowledged yet. */
  abstract notices(userId: string): Promise<AccountNotice[]>;
  /** Sets acknowledgedAt once on the caller's own warning. */
  abstract acknowledge(userId: string, sanctionId: string): Promise<boolean>;
}
