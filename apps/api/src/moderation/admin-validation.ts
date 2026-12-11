import { z } from "zod";
import {
  APPEAL_STATUSES,
  MODERATION_NOTE_MAX,
  MODERATION_NOTE_MIN,
  REPORT_DECISIONS,
  REPORT_STATUSES,
  SANCTION_KINDS,
  SANCTION_REASONS,
  SUSPENSION_DURATIONS,
} from "@omini/shared";
export const guid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const note = z
  .string()
  .transform((v) => v.normalize("NFC").trim())
  .pipe(
    z
      .string()
      .min(
        MODERATION_NOTE_MIN,
        `Explique a decisão com pelo menos ${MODERATION_NOTE_MIN} caracteres.`,
      )
      .max(MODERATION_NOTE_MAX),
  );
const paging = {
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};
export const reportsQuerySchema = z
  .object({ status: z.enum(REPORT_STATUSES).optional(), ...paging })
  .strict();
export const appealsQuerySchema = z
  .object({ status: z.enum(APPEAL_STATUSES).optional(), ...paging })
  .strict();
const sanction = z
  .object({
    kind: z.enum(SANCTION_KINDS),
    reason: z.enum(SANCTION_REASONS),
    duration: z.enum(SUSPENSION_DURATIONS).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.kind === "SUSPENSION" && !v.duration)
      ctx.addIssue({
        code: "custom",
        path: ["duration"],
        message: "Escolha a duração da suspensão.",
      });
    if (v.kind === "WARNING" && v.duration)
      ctx.addIssue({
        code: "custom",
        path: ["duration"],
        message: "Advertência não tem duração.",
      });
  });
export const decisionSchema = z
  .object({
    outcome: z.enum(REPORT_DECISIONS),
    note,
    sanction: sanction.optional(),
    removeBio: z.boolean().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.outcome === "DISMISSED" && (v.sanction || v.removeBio))
      ctx.addIssue({
        code: "custom",
        path: ["outcome"],
        message: "Denúncia improcedente não aplica sanção nem remove conteúdo.",
      });
  });
export const directSanctionSchema = z
  .object({
    kind: z.enum(SANCTION_KINDS),
    reason: z.enum(SANCTION_REASONS),
    duration: z.enum(SUSPENSION_DURATIONS).optional(),
    note,
  })
  .strict()
  .superRefine((v, ctx) => {
    if ((v.kind === "SUSPENSION") !== !!v.duration)
      ctx.addIssue({
        code: "custom",
        path: ["duration"],
        message:
          v.kind === "SUSPENSION"
            ? "Escolha a duração da suspensão."
            : "Advertência não tem duração.",
      });
  });
export const liftSchema = z.object({ note }).strict();
export const appealDecisionSchema = z
  .object({ accept: z.boolean(), note })
  .strict();
export const userQuerySchema = z
  .object({ email: z.string().trim().email().max(254) })
  .strict();
