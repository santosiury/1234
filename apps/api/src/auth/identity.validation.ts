import { z } from "zod";
import { emailSchema, passwordSchema } from "./auth.validation";
export const recoveryRequestSchema = z.object({ email: emailSchema }).strict();
export const resetPasswordSchema = z
  .object({
    email: emailSchema,
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    password: passwordSchema,
  })
  .strict();
export const verificationCodeSchema = z
  .object({ code: z.string().regex(/^\d{6}$/) })
  .strict();
export const emptyIdentitySchema = z.object({}).strict();
