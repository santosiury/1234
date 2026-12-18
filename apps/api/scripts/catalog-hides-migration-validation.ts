import assert from "node:assert/strict";
import { getDMMF } from "@prisma/internals";
import { validateInitialMigration } from "./migration-validation";
const TABLES = ["CatalogHide"];
/** Static contract for B6 (catalog hides). SQL is never executed here. */
export async function validateCatalogHidesMigration(
  previous: string,
  current: string,
  sql: string,
) {
  await validateInitialMigration(current, sql, TABLES);
  const [a, b] = await Promise.all([
    getDMMF({ datamodel: previous }),
    getDMMF({ datamodel: current }),
  ]);
  assert.equal(b.datamodel.models.length, a.datamodel.models.length + 1);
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
  assert.match(
    sql,
    /OBJECT_ID\(N'\[dbo\]\.\[AccountSanction\]', N'U'\) IS NULL/,
  );
  assert.doesNotMatch(sql, /^\s*GO\s*$/im);
  assert.doesNotMatch(
    sql,
    /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|GRANT|DENY|REVOKE|ALTER ROLE)\b/im,
  );
  // Existing tables are never altered; only the new table gets foreign keys.
  for (const m of sql.matchAll(/ALTER TABLE \[dbo\]\.\[(\w+)\] ADD (\w+)/g))
    assert.ok(
      TABLES.includes(m[1]) && m[2] === "CONSTRAINT",
      `Unexpected change to ${m[1]}`,
    );
  for (const expected of [
    "CREATE UNIQUE NONCLUSTERED INDEX [CatalogHide_active_provider_key] ON [dbo].[CatalogHide] ([providerId]) WHERE [serviceId] IS NULL AND [liftedAt] IS NULL;",
    "CREATE UNIQUE NONCLUSTERED INDEX [CatalogHide_active_service_key] ON [dbo].[CatalogHide] ([serviceId]) WHERE [serviceId] IS NOT NULL AND [liftedAt] IS NULL;",
    "CONSTRAINT [CatalogHide_note_check] CHECK (LEN([note]) >= 20)",
    "[liftedById] IS NOT NULL AND LEN([liftNote]) >= 20",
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
      ["CatalogHide_NoDelete", "CatalogHide", "INSTEAD OF DELETE"],
      ["CatalogHide_LiftOnce", "CatalogHide", "AFTER UPDATE"],
      ["CatalogHide_ServiceOwner", "CatalogHide", "AFTER INSERT"],
    ],
  );
  for (const guard of [
    "i.[providerId]<>d.[providerId]",
    "i.[actorId]<>d.[actorId]",
    "i.[createdAt]<>d.[createdAt]",
    "d.[liftedAt] IS NOT NULL",
  ])
    assert.ok(batches[1].includes(guard), guard);
  assert.ok(batches[2].includes("s.[providerId]<>i.[providerId]"));
  // Trigger bodies only check and throw; they never write data.
  for (const batch of batches)
    assert.doesNotMatch(
      batch.slice(batch.indexOf(" AS BEGIN ")),
      /\b(?:INSERT|DELETE FROM|UPDATE \[dbo\])\b/,
    );
  assert.ok(
    sql.lastIndexOf("EXEC sys.sp_executesql") <
      sql.indexOf("COMMIT TRANSACTION"),
  );
}
