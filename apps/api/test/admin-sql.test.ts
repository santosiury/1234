import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateAdminMigration } from "../scripts/admin-migration-validation";
const MIGRATION =
  "prisma/migrations/20261210000000_admin_foundation/migration.sql";
test("admin migration only adds two protected tables with append-only and revoke-only triggers", async () => {
  const previous = await readFile(
      "prisma/history/phase29.prisma.snapshot",
      "utf8",
    ),
    // Schema right after B1; later blocks are checked by their own contracts.
    current = await readFile(
      "prisma/history/phase30-admin.prisma.snapshot",
      "utf8",
    ),
    sql = await readFile(MIGRATION, "utf8");
  await validateAdminMigration(previous, current, sql);
  for (const changed of [
    sql + "\nGO",
    sql.replace("<> 15433 THROW", "<> 1433 THROW"),
    sql +
      "\nINSERT INTO [dbo].[AdminGrant] ([userId],[reason]) VALUES (NULL,N'x');",
    sql + "\nGRANT SELECT ON OBJECT::[dbo].[AdminGrant] TO [omini_app];",
    sql.replace(" WHERE [revokedAt] IS NULL;", ";"),
    sql.replace("INSTEAD OF UPDATE, DELETE", "INSTEAD OF DELETE"),
    sql.replace("i.[grantedAt]<>d.[grantedAt] OR ", ""),
    sql.replace("ON DELETE NO ACTION", "ON DELETE CASCADE"),
    sql.replace("[reason] NVARCHAR(1000) NULL", "[reason] NVARCHAR(4000) NULL"),
  ])
    await assert.rejects(validateAdminMigration(previous, current, changed));
});
test("prepared admin permissions are port-guarded and never let the runtime write grants or edit the audit", async () => {
  const sql = await readFile(
    "../../docs/sql/admin-runtime-permissions.sql",
    "utf8",
  );
  assert.match(sql, /<> 15433 THROW/);
  assert.match(
    sql,
    /GRANT SELECT ON OBJECT::\[dbo\]\.\[AdminGrant\] TO \[omini_app\];/,
  );
  assert.match(
    sql,
    /GRANT SELECT, INSERT ON OBJECT::\[dbo\]\.\[AdminAuditLog\] TO \[omini_app\];/,
  );
  assert.match(
    sql,
    /DENY INSERT, UPDATE, DELETE ON OBJECT::\[dbo\]\.\[AdminGrant\]/,
  );
  assert.match(
    sql,
    /DENY UPDATE, DELETE ON OBJECT::\[dbo\]\.\[AdminAuditLog\]/,
  );
  assert.doesNotMatch(
    sql,
    /GRANT[^;]*(?:UPDATE|DELETE|CONTROL|ALTER)[^;]*Admin/i,
  );
  assert.doesNotMatch(sql, /ALTER ROLE|sp_addrolemember/i);
});
test("owner grant script is guarded, placeholder-only and never deletes", async () => {
  const sql = await readFile("../../docs/sql/admin-grant.sql", "utf8");
  assert.match(sql, /<> 15433 THROW/);
  assert.match(sql, /DECLARE @email NVARCHAR\(254\) = N'<e-mail da conta>';/);
  assert.match(sql, /IF @email LIKE N'<%' OR @reason LIKE N'<%'/);
  assert.match(sql, /\[isActive\] = 1/);
  assert.doesNotMatch(sql, /\bDELETE\b|\bTRUNCATE\b|\bDROP\b/i);
  assert.doesNotMatch(sql, /@[a-z0-9.-]+\.[a-z]{2,}/i);
});
