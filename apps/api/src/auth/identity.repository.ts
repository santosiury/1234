import type { IdentityPurpose } from "@omini/shared";
export interface IdentityAccount {
  id: string;
  email: string;
  phone: string | null;
}
export interface IdentityProof {
  userId: string;
  purpose: IdentityPurpose;
  recipient: string;
  recipientHash: string;
  secretHash: string;
}
export abstract class IdentityRepository {
  abstract account(
    key: { email: string } | { id: string },
  ): Promise<IdentityAccount | null>;
  abstract recoveryAccount(secretHash: string): Promise<IdentityAccount | null>;
  abstract issue(
    input: IdentityProof,
    operationId?: string,
  ): Promise<{ id: string; expiresInSeconds: number } | null>;
  abstract delivered(id: string, accepted: boolean): Promise<void>;
  abstract consume(
    input: IdentityProof,
    passwordHash?: () => Promise<string>,
  ): Promise<boolean>;
  abstract verified(
    userId: string,
  ): Promise<{ purpose: string; recipientHash: string }[]>;
}
