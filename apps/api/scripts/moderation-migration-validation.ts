import assert from "node:assert/strict";
import { getDMMF } from "@prisma/internals";
import { validateInitialMigration } from "./migration-validation";
const TABLES = ["Report", "ReportEvent", "UserBlock"];
/** Static contract for B2/B3 (reports + blocks). SQL is never executed here. */
export async function validateModerationMigration(
  previous: string,
  current: string,
  sql: string,
) {
  await validateInitialMigration(current, sql, TABLES);
  const [a, b] = await Promise.all([
    getDMMF({ datamodel: previous }),
    getDMMF({ datamodel: current }),
  ]);
  assert.equal(b.datamodel.models.length, a.datamodel.models.length + 3);
  for (const model of a.datamodel.models) {
    const next = b.datamodel.models.find((m) => m.name === model.name)!;
    // Only back-relation lists may be added to existing models.
    for (const field of model.fields)
      assert.deepEqual(
        next.fields.find((f) => f.name === field.name),
        field,
        model.name + "." + field.name,
      );
    for (const field of next.fields.filter(
      (f) => !model.fields.some((old) => old.name === f.name),
    ))
      assert.ok(
        field.kind === "object" &&
          field.isList &&
          TABLES.includes(field.type) &&
          !field.relationFromFields?.length,
        `Only back-relations may be added: ${model.name}.${field.name}`,
      );
    assert.deepEqual(
      b.datamodel.indexes.filter((i) => i.model === model.name),
      a.datamodel.indexes.filter((i) => i.model === model.name),
    );
  }
  assert.match(sql, /<> 15433 THROW/);
  assert.match(sql, /OBJECT_ID\(N'\[dbo\]\.\[AdminAuditLog\]', N'U'\) IS NULL/);
  assert.doesNotMatch(sql, /^\s*GO\s*$/im);
  assert.doesNotMatch(
    sql,
    /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|GRANT|DENY|REVOKE|ALTER ROLE)\b/im,
  );
  for (const expected of [
    "CREATE UNIQUE NONCLUSTERED INDEX [Report_open_reporter_target_key] ON [dbo].[Report] ([reporterId], [targetType], [targetId]) WHERE [status] IN (N'OPEN', N'IN_REVIEW');",
    "CREATE UNIQUE NONCLUSTERED INDEX [UserBlock_active_pair_key] ON [dbo].[UserBlock] ([blockerId], [blockedId]) WHERE [removedAt] IS NULL;",
    "CONSTRAINT [Report_self_check] CHECK ([reporterId]<>[subjectUserId])",
    "CONSTRAINT [UserBlock_self_check] CHECK ([blockerId]<>[blockedId])",
    "[Report_status_check]",
    "[Report_dispute_check]",
  ])
    assert.ok(sql.includes(expected), expected);
  const batches = [
    ...sql.matchAll(/EXEC sys\.sp_executesql N'((?:''|[^'])*)';/g),
  ].map((m) => m[1].replaceAll("''", "'"));
  assert.deepEqual(
    batches.map((batch) =>
      batch
        .match(
          /^CREATE TRIGGER \[dbo\]\.\[(\w+)\] ON \[dbo\]\.\[(\w+)\] ([A-Z ,]+?) AS BEGIN SET NOCOUNT ON; /,
        )
        ?.slice(1),
    ),
    [
      ["Report_NoDelete", "Report", "INSTEAD OF DELETE"],
      ["ReportEvent_AppendOnly", "ReportEvent", "INSTEAD OF UPDATE, DELETE"],
      ["UserBlock_NoDelete", "UserBlock", "INSTEAD OF DELETE"],
      ["UserBlock_RemoveOnly", "UserBlock", "AFTER UPDATE"],
    ],
  );
  for (const guard of [
    "i.[blockerId]<>d.[blockerId]",
    "i.[blockedId]<>d.[blockedId]",
    "d.[removedAt] IS NOT NULL AND (i.[removedAt] IS NULL",
  ])
    assert.ok(batches[3].includes(guard), guard);
  for (const batch of batches)
    assert.doesNotMatch(batch, /\b(?:INSERT|DELETE FROM|UPDATE \[dbo\])\b/);
  assert.ok(
    sql.lastIndexOf("EXEC sys.sp_executesql") <
      sql.indexOf("COMMIT TRANSACTION"),
  );
}
