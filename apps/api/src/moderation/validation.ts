import { z } from "zod";
import {
  REPORT_DETAILS_MAX,
  REPORT_DETAILS_MIN,
  REPORT_DETAILS_REQUIRED,
  REPORT_REASONS,
  REPORT_REASONS_BY_TARGET,
  REPORT_TARGETS,
} from "@omini/shared";
const guid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
export const reportSchema = z
  .object({
    targetType: z.enum(REPORT_TARGETS),
    targetId: guid,
    reason: z.enum(REPORT_REASONS),
    details: z
      .string()
      .transform((v) => v.normalize("NFC").trim())
      .pipe(z.string().max(REPORT_DETAILS_MAX))
      .optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!REPORT_REASONS_BY_TARGET[v.targetType].includes(v.reason))
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Motivo não disponível para este tipo de denúncia.",
      });
    if (
      REPORT_DETAILS_REQUIRED.includes(v.reason) &&
      (v.details?.length ?? 0) < REPORT_DETAILS_MIN
    )
      ctx.addIssue({
        code: "custom",
        path: ["details"],
        message: `Explique o motivo com pelo menos ${REPORT_DETAILS_MIN} caracteres.`,
      });
  });
export const blockSchema = z.union([
  z.object({ providerId: guid }).strict(),
  z.object({ requestId: guid }).strict(),
]);
export const blockIdSchema = guid;
export const pageSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
