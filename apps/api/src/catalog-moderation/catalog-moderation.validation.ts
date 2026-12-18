import { z } from "zod";
import { liftSchema } from "../moderation/admin-validation";
/** Same written reason rule as every moderation decision (20 to 1000). */
export const noteSchema = liftSchema;
export const categoryStatusSchema = z
  .object({ active: z.boolean(), note: liftSchema.shape.note })
  .strict();
export const providersQuerySchema = z
  .object({
    q: z
      .string()
      .transform((v) => v.normalize("NFC").trim())
      .pipe(z.string().min(2).max(120))
      .optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
