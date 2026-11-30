import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateReviewWindow7dMigration } from "../scripts/review-window-7d-migration-validation";

test("review-window migration preserves old rows and only permits 7/14-day windows", async () => {
  const sql = await readFile("prisma/migrations/20261129000000_review_window_7_days/migration.sql", "utf8");
  validateReviewWindow7dMigration(sql);
  for (const invalid of [
    sql.replace("<>15433 THROW", "<>1433 THROW"),
    sql.replace("DATEADD(DAY,7,[completedAt])", "DATEADD(DAY,8,[completedAt])"),
    sql.replace(" OR [closesAt]=DATEADD(DAY,14,[completedAt])", ""),
    sql.replace("WITH CHECK ADD CONSTRAINT", "WITH NOCHECK ADD CONSTRAINT"),
    sql + "\nUPDATE [dbo].[ReviewWindow] SET closesAt=DATEADD(DAY,7,completedAt);",
  ]) assert.throws(() => validateReviewWindow7dMigration(invalid));
});
