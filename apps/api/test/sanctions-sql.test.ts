import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateSanctionsMigration } from "../scripts/sanctions-migration-validation";
import { validParticipantReviews } from "../src/reviews/prisma-protected-reviews.repository";
const MIGRATION = "prisma/migrations/20261212000000_sanctions/migration.sql";
test("sanctions migration only adds four protected tables after reports/blocks", async () => {
  const previous = await readFile(
      "prisma/history/phase30-moderation.prisma.snapshot",
      "utf8",
    ),
    current = await readFile(
      "prisma/history/phase30-sanctions.prisma.snapshot",
      "utf8",
    ),
    sql = await readFile(MIGRATION, "utf8");
  await validateSanctionsMigration(previous, current, sql);
  for (const changed of [
    sql + "\nGO",
    sql.replace("<> 15433 THROW", "<> 1433 THROW"),
    sql.replace("OBJECT_ID(N'[dbo].[Report]', N'U') IS NULL", "1=0"),
    sql + "\nDELETE FROM [dbo].[AccountSanction];",
    sql + "\nUPDATE [dbo].[User] SET [isActive] = 0;",
    sql + "\nGRANT SELECT ON OBJECT::[dbo].[AccountSanction] TO [omini_app];",
    sql.replace(
      " WHERE [kind] = N'SUSPENSION' AND [liftedAt] IS NULL;",
      " WHERE [kind] = N'SUSPENSION';",
    ),
    sql.replace("CHECK (LEN([note]) >= 20)", "CHECK (LEN([note]) >= 1)"),
    sql.replace("CHECK ([actorId]<>[userId])", "CHECK (1=1)"),
    sql.replace(
      "[ReviewExclusion] INSTEAD OF UPDATE, DELETE",
      "[ReviewExclusion] INSTEAD OF DELETE",
    ),
    sql.replace("i.[kind]<>d.[kind] OR ", ""),
    sql.replace(" OR d.[status]<>N''OPEN''", ""),
    sql.replace("ON DELETE NO ACTION", "ON DELETE CASCADE"),
    sql.replace(
      "[note] NVARCHAR(1000) NOT NULL",
      "[note] NVARCHAR(MAX) NOT NULL",
    ),
    sql.replace(
      "ALTER TABLE [dbo].[ProfileContentRemoval] ADD CONSTRAINT",
      "ALTER TABLE [dbo].[ProviderProfile] ADD CONSTRAINT",
    ),
  ])
    await assert.rejects(
      validateSanctionsMigration(previous, current, changed),
    );
});
test("excluded ratings never enter a reputation cohort or aggregate", () => {
  const sql = validParticipantReviews().strings.join("?");
  assert.match(
    sql,
    /NOT EXISTS \(SELECT 1 FROM \[dbo\]\.\[ReviewExclusion\] x WHERE x\.\[requestId\]=v\.\[requestId\] AND x\.\[direction\]=v\.\[direction\]\)/,
  );
});
test("prepared sanctions permissions are port-guarded and keep history undeletable", async () => {
  const sql = await readFile(
    "../../docs/sql/sanctions-runtime-permissions.sql",
    "utf8",
  );
  assert.match(sql, /<> 15433 THROW/);
  for (const table of [
    "AccountSanction",
    "SanctionAppeal",
    "ReviewExclusion",
    "ProfileContentRemoval",
  ])
    assert.match(
      sql,
      new RegExp(
        `^DENY [A-Z, ]*DELETE[A-Z, ]* ON OBJECT::\\[dbo\\]\\.\\[${table}\\] TO \\[omini_app\\];`,
        "m",
      ),
      table,
    );
  // Writable columns are only the moderation-owned ones.
  assert.deepEqual(
    [
      ...sql.matchAll(
        /^GRANT UPDATE \(([^)]*)\) ON OBJECT::\[dbo\]\.\[(\w+)\]/gm,
      ),
    ].map((m) => [m[2], m[1]]),
    [
      ["Report", "[status], [updatedAt], [resolvedAt]"],
      [
        "AccountSanction",
        "[acknowledgedAt], [liftedAt], [liftedById], [liftNote]",
      ],
      [
        "SanctionAppeal",
        "[status], [decidedAt], [decidedById], [decisionNote]",
      ],
    ],
  );
  assert.doesNotMatch(
    sql,
    /ALTER ROLE|sp_addrolemember|GRANT CONTROL|GRANT ALTER/i,
  );
  assert.ok(sql.indexOf("BEGIN TRANSACTION") < sql.indexOf("GRANT "));
});
