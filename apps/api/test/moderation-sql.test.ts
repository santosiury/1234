import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateModerationMigration } from "../scripts/moderation-migration-validation";
const MIGRATION =
  "prisma/migrations/20261211000000_reports_blocks/migration.sql";
test("reports/blocks migration only adds three protected tables after the admin foundation", async () => {
  const previous = await readFile(
      "prisma/history/phase30-admin.prisma.snapshot",
      "utf8",
    ),
    current = await readFile(
      "prisma/history/phase30-moderation.prisma.snapshot",
      "utf8",
    ),
    sql = await readFile(MIGRATION, "utf8");
  await validateModerationMigration(previous, current, sql);
  for (const changed of [
    sql + "\nGO",
    sql.replace("<> 15433 THROW", "<> 1433 THROW"),
    sql.replace("OBJECT_ID(N'[dbo].[AdminAuditLog]', N'U') IS NULL", "1=0"),
    sql + "\nDELETE FROM [dbo].[UserBlock];",
    sql + "\nGRANT SELECT ON OBJECT::[dbo].[Report] TO [omini_app];",
    sql.replace(" WHERE [removedAt] IS NULL;", ";"),
    sql.replace(" WHERE [status] IN (N'OPEN', N'IN_REVIEW');", ";"),
    sql.replace("CHECK ([reporterId]<>[subjectUserId])", "CHECK (1=1)"),
    sql.replace("CHECK ([blockerId]<>[blockedId])", "CHECK (1=1)"),
    sql.replace(
      "[ReportEvent] INSTEAD OF UPDATE, DELETE",
      "[ReportEvent] INSTEAD OF DELETE",
    ),
    sql.replace("i.[blockedId]<>d.[blockedId] OR ", ""),
    sql.replace("ON DELETE NO ACTION", "ON DELETE CASCADE"),
    sql.replace(
      "[details] NVARCHAR(1000) NULL",
      "[details] NVARCHAR(MAX) NULL",
    ),
  ])
    await assert.rejects(
      validateModerationMigration(previous, current, changed),
    );
});
test("prepared reports/blocks permissions are port-guarded and keep history undeletable", async () => {
  const sql = await readFile(
    "../../docs/sql/reports-blocks-runtime-permissions.sql",
    "utf8",
  );
  assert.match(sql, /<> 15433 THROW/);
  assert.match(
    sql,
    /DENY DELETE ON OBJECT::\[dbo\]\.\[Report\] TO \[omini_app\];/,
  );
  assert.match(
    sql,
    /DENY UPDATE, DELETE ON OBJECT::\[dbo\]\.\[ReportEvent\] TO \[omini_app\];/,
  );
  assert.match(
    sql,
    /DENY DELETE ON OBJECT::\[dbo\]\.\[UserBlock\] TO \[omini_app\];/,
  );
  // The only writable column of a block is its removal timestamp.
  assert.deepEqual(
    [
      ...sql.matchAll(
        /^GRANT UPDATE \(([^)]*)\) ON OBJECT::\[dbo\]\.\[(\w+)\]/gm,
      ),
    ].map((m) => [m[2], m[1]]),
    [["UserBlock", "[removedAt]"]],
  );
  const reportDeny = sql.match(
    /^DENY UPDATE \(([^)]*)\) ON OBJECT::\[dbo\]\.\[Report\]/m,
  )?.[1];
  for (const column of ["reporterId", "subjectUserId", "reason", "details"])
    assert.ok(reportDeny?.includes(`[${column}]`), column);
  assert.doesNotMatch(
    sql,
    /ALTER ROLE|sp_addrolemember|GRANT CONTROL|GRANT ALTER/i,
  );
  assert.ok(sql.indexOf("BEGIN TRANSACTION") < sql.indexOf("GRANT "));
});
