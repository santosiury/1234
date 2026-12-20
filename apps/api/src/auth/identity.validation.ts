import { z } from "zod";
import {
  emailSchema,
  passwordSchema,
  personalPassword,
} from "./auth.validation";
export const recoveryRequestSchema = z.object({ email: emailSchema }).strict();
export const resetPasswordSchema = z
  .object({
    email: emailSchema,
    code: z.string().regex(/^\d{6}$/),
    password: passwordSchema,
  })
  .strict()
  .superRefine((v, ctx) => personalPassword(v.password, [v.email], ctx));
export const verificationCodeSchema = z
  .object({ code: z.string().regex(/^\d{6}$/) })
  .strict();
export const emptyIdentitySchema = z.object({}).strict();
