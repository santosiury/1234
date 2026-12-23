export const IDENTITY_PURPOSES = [
  "PASSWORD_RESET",
  "EMAIL_VERIFY",
  "PHONE_VERIFY",
] as const;
export type IdentityPurpose = (typeof IDENTITY_PURPOSES)[number];
export interface IdentityStatus {
  emailVerified: boolean;
  phoneVerified: boolean;
  emailDeliveryAvailable: boolean;
  smsDeliveryAvailable: boolean;
}
export const RECOVERY_MESSAGE =
  "Se existir uma conta associada a este e-mail e o envio puder ser realizado, você receberá um código de 6 números para criar uma nova senha.";
export const IDENTITY_TTL_MS = 15 * 60 * 1000;
export const IDENTITY_COOLDOWN_MS = 60 * 1000;
export const IDENTITY_MAX_ATTEMPTS = 5;
/** Codes per recipient and purpose in 24 hours. */
export const IDENTITY_DAILY_MAX = 20;
// Same ASCII/dot-atom policy as the existing Zod email validator; shared with UI.
const accountEmail =
  /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;
export function normalizeAccountEmail(value: string): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && accountEmail.test(email) ? email : null;
}
