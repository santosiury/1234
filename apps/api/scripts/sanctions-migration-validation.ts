import assert from "node:assert/strict";
import { getDMMF } from "@prisma/internals";
import { validateInitialMigration } from "./migration-validation";
const TABLES = [
  "AccountSanction",
  "SanctionAppeal",
  "ReviewExclusion",
  "ProfileContentRemoval",
];
/** Static contract for B4 (sanctions, appeals, exclusions). SQL is never executed here. */
export async function validateSanctionsMigration(
  previous: string,
  current: string,
  sql: string,
) {
  await validateInitialMigration(current, sql, TABLES);
  const [a, b] = await Promise.all([
    getDMMF({ datamodel: previous }),
    getDMMF({ datamodel: current }),
  ]);
  assert.equal(b.datamodel.models.length, a.datamodel.models.length + 4);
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
  assert.match(sql, /OBJECT_ID\(N'\[dbo\]\.\[Report\]', N'U'\) IS NULL/);
  assert.doesNotMatch(sql, /^\s*GO\s*$/im);
  assert.doesNotMatch(
    sql,
    /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|GRANT|DENY|REVOKE|ALTER ROLE)\b/im,
  );
  // Existing tables are never altered except by adding foreign keys to the new ones.
  for (const m of sql.matchAll(/ALTER TABLE \[dbo\]\.\[(\w+)\] ADD (\w+)/g))
    assert.ok(
      TABLES.includes(m[1]) && m[2] === "CONSTRAINT",
      `Unexpected change to ${m[1]}`,
    );
  for (const expected of [
    "CREATE UNIQUE NONCLUSTERED INDEX [AccountSanction_active_suspension_key] ON [dbo].[AccountSanction] ([userId]) WHERE [kind] = N'SUSPENSION' AND [liftedAt] IS NULL;",
    "CONSTRAINT [AccountSanction_note_check] CHECK (LEN([note]) >= 20)",
    "CONSTRAINT [AccountSanction_self_check] CHECK ([actorId]<>[userId])",
    "[AccountSanction_shape_check]",
    "[AccountSanction_lift_check]",
    "CONSTRAINT [SanctionAppeal_message_check] CHECK (LEN([message]) >= 20)",
    "[SanctionAppeal_status_check]",
    "CONSTRAINT [ReviewExclusion_requestId_direction_key] UNIQUE NONCLUSTERED ([requestId], [direction])",
    "CONSTRAINT [ProfileContentRemoval_note_check] CHECK (LEN([note]) >= 20)",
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
      ["AccountSanction_NoDelete", "AccountSanction", "INSTEAD OF DELETE"],
      ["AccountSanction_SetOnce", "AccountSanction", "AFTER UPDATE"],
      ["SanctionAppeal_NoDelete", "SanctionAppeal", "INSTEAD OF DELETE"],
      ["SanctionAppeal_DecideOnce", "SanctionAppeal", "AFTER UPDATE"],
      [
        "ReviewExclusion_AppendOnly",
        "ReviewExclusion",
        "INSTEAD OF UPDATE, DELETE",
      ],
      [
        "ProfileContentRemoval_AppendOnly",
        "ProfileContentRemoval",
        "INSTEAD OF UPDATE, DELETE",
      ],
    ],
  );
  for (const guard of [
    "i.[userId]<>d.[userId]",
    "i.[kind]<>d.[kind]",
    "i.[actorId]<>d.[actorId]",
    "d.[acknowledgedAt] IS NOT NULL AND (i.[acknowledgedAt] IS NULL",
    "d.[liftedAt] IS NOT NULL AND (i.[liftedAt] IS NULL",
  ])
    assert.ok(batches[1].includes(guard), guard);
  for (const guard of ["i.[userId]<>d.[userId]", "d.[status]<>N'OPEN'"])
    assert.ok(batches[3].includes(guard), guard);
  for (const batch of batches)
    assert.doesNotMatch(batch, /\b(?:INSERT|DELETE FROM|UPDATE \[dbo\])\b/);
  assert.ok(
    sql.lastIndexOf("EXEC sys.sp_executesql") <
      sql.indexOf("COMMIT TRANSACTION"),
  );
}
