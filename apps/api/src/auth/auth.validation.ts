import { z } from "zod";
import {
  APPEAL_MESSAGE_MAX,
  APPEAL_MESSAGE_MIN,
  municipalityById,
  normalizeBrazilMobile,
  normalizeAccountEmail,
} from "@omini/shared";
export const contactSchema = z
  .object({
    phone: z.string().transform((v, ctx) => {
      const n = normalizeBrazilMobile(v);
      if (!n) {
        ctx.addIssue({ code: "custom", message: "Celular inválido." });
        return z.NEVER;
      }
      return n;
    }),
    hasWhatsapp: z.boolean(),
    shareContact: z.boolean(),
  })
  .strict();
import { ApiError } from "../api-error";
import { newPasswordProblem } from "./password-policy";
export const emailSchema = z.string().transform((value, ctx) => {
  const email = normalizeAccountEmail(value);
  if (!email) {
    ctx.addIssue({ code: "custom", message: "E-mail inválido." });
    return z.NEVER;
  }
  return email;
});
export const homeCitySchema = z
  .object({
    municipalityCode: z
      .string()
      .regex(/^\d{7}$/)
      .refine((code) => !!municipalityById(code), {
        message: "Selecione sua cidade na lista.",
      }),
  })
  .strict();
export const roleSchema = z.enum(["client", "provider"]);
export const profileSchema = z.object({ role: roleSchema }).strict();
export const passwordSchema = z.string().superRefine((value, ctx) => {
  const problem = newPasswordProblem(value);
  if (problem) ctx.addIssue({ code: "custom", message: problem });
});
export const registerSchema = z
  .object({
    registrationVersion: z.literal(2).optional(),
    contact: contactSchema.optional(),
    homeCity: homeCitySchema.optional(),
    displayName: z.string().trim().min(2).max(120),
    email: emailSchema,
    password: passwordSchema,
    profiles: z
      .array(roleSchema)
      .min(1)
      .max(2)
      .refine((roles) => new Set(roles).size === roles.length)
      .default(["client"]),
  })
  .strict()
  .refine((v) => v.registrationVersion !== 2 || !!v.contact, {
    path: ["contact"],
    message: "Informe seu celular com DDD.",
  })
  .refine(
    (v) => !v.profiles.includes("client") || v.contact?.shareContact === true,
    {
      path: ["contact"],
      message: "Informe o contato e autorize o compartilhamento após o aceite.",
    },
  )
  .superRefine((v, ctx) =>
    personalPassword(v.password, [v.email, v.displayName], ctx),
  );
/** The password alone was already checked; this adds the person's own e-mail
 * and name, which the field check cannot see. */
export function personalPassword(
  password: string,
  context: string[],
  ctx: z.RefinementCtx,
) {
  const problem = newPasswordProblem(password, context);
  if (problem)
    ctx.addIssue({ code: "custom", path: ["password"], message: problem });
}
export const loginSchema = z
  .object({ email: emailSchema, password: z.string().min(1).max(128) })
  .strict();
export const appealSchema = z
  .object({
    appealToken: z
      .string()
      .min(20)
      .max(2048)
      .regex(/^[A-Za-z0-9._-]+$/),
    message: z
      .string()
      .transform((v) => v.normalize("NFC").trim())
      .pipe(z.string().min(APPEAL_MESSAGE_MIN).max(APPEAL_MESSAGE_MAX)),
  })
  .strict();
export const refreshSchema = z
  .object({ refreshToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
  .strict();
// Reauthentication before an irreversible account deletion: accept the current
// password as-is (never the new-password policy, which would reject valid ones).
export const deleteAccountSchema = z
  .object({ password: z.string().min(1).max(128) })
  .strict();
export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      "Confira os dados informados.",
      [
        ...new Set(
          result.error.issues.map((issue) => String(issue.path[0] ?? "form")),
        ),
      ],
    );
  return result.data;
}
