import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateCatalogHidesMigration } from "../scripts/catalog-hides-migration-validation";
import { catalogWhere } from "../src/marketplace/catalog-query";
const MIGRATION =
  "prisma/migrations/20261213000000_catalog_hides/migration.sql";

test("catalog hides migration only adds one protected table after sanctions", async () => {
  const previous = await readFile(
      "prisma/history/phase30-sanctions.prisma.snapshot",
      "utf8",
    ),
    current = await readFile(
      "prisma/history/phase30-catalog-hides.prisma.snapshot",
      "utf8",
    ),
    sql = await readFile(MIGRATION, "utf8");
  await validateCatalogHidesMigration(previous, current, sql);
  for (const changed of [
    sql + "\nGO",
    sql.replace("<> 15433 THROW", "<> 1433 THROW"),
    sql.replace("OBJECT_ID(N'[dbo].[AccountSanction]', N'U') IS NULL", "1=0"),
    sql + "\nDELETE FROM [dbo].[CatalogHide];",
    sql + "\nUPDATE [dbo].[ProviderProfile] SET [isActive] = 0;",
    sql + "\nGRANT SELECT ON OBJECT::[dbo].[CatalogHide] TO [omini_app];",
    sql.replace(
      " WHERE [serviceId] IS NULL AND [liftedAt] IS NULL;",
      " WHERE [serviceId] IS NULL;",
    ),
    sql.replace(
      " WHERE [serviceId] IS NOT NULL AND [liftedAt] IS NULL;",
      " WHERE [serviceId] IS NOT NULL;",
    ),
    sql.replace("CHECK (LEN([note]) >= 20)", "CHECK (LEN([note]) >= 1)"),
    sql.replace(
      "[CatalogHide] INSTEAD OF DELETE",
      "[CatalogHide] AFTER DELETE",
    ),
    sql.replace("i.[actorId]<>d.[actorId] OR ", ""),
    sql.replace(" OR d.[liftedAt] IS NOT NULL)", ")"),
    sql.replace("s.[providerId]<>i.[providerId]", "1=0"),
    sql.replace("ON DELETE NO ACTION", "ON DELETE CASCADE"),
    sql.replace(
      "[note] NVARCHAR(1000) NOT NULL",
      "[note] NVARCHAR(MAX) NOT NULL",
    ),
    sql.replace(
      "ALTER TABLE [dbo].[CatalogHide] ADD CONSTRAINT [CatalogHide_actorId_fkey]",
      "ALTER TABLE [dbo].[ProviderProfile] ADD CONSTRAINT [CatalogHide_actorId_fkey]",
    ),
  ])
    await assert.rejects(
      validateCatalogHidesMigration(previous, current, changed),
    );
});

test("the public catalog search skips hidden providers and hidden services", () => {
  for (const query of [
    { page: 1, pageSize: 20 },
    {
      q: "tomada",
      categoryId: "c",
      city: "Araranguá",
      state: "SC",
      page: 1,
      pageSize: 20,
    },
  ]) {
    const sql = catalogWhere(
      query as Parameters<typeof catalogWhere>[0],
    ).strings.join("?");
    assert.ok(
      sql.includes(
        "NOT EXISTS (SELECT 1 FROM [dbo].[CatalogHide] hp WHERE hp.[providerId] = p.[id] AND hp.[serviceId] IS NULL AND hp.[liftedAt] IS NULL)",
      ),
    );
    // Every service that can qualify a provider must not be hidden.
    const services = sql.match(/FROM \[dbo\]\.\[ProviderService\] s /g) ?? [];
    const guarded =
      sql.match(
        /NOT EXISTS \(SELECT 1 FROM \[dbo\]\.\[CatalogHide\] hs WHERE hs\.\[serviceId\] = s\.\[id\] AND hs\.\[liftedAt\] IS NULL\)/g,
      ) ?? [];
    assert.ok(services.length > 0);
    assert.equal(guarded.length, services.length);
  }
});

test("prepared catalog hide permissions are port-guarded and keep history undeletable", async () => {
  const sql = await readFile(
    "../../docs/sql/catalog-hides-runtime-permissions.sql",
    "utf8",
  );
  assert.match(sql, /<> 15433 THROW/);
  assert.match(
    sql,
    /^GRANT SELECT, INSERT ON OBJECT::\[dbo\]\.\[CatalogHide\] TO \[omini_app\];$/m,
  );
  assert.match(
    sql,
    /^DENY DELETE ON OBJECT::\[dbo\]\.\[CatalogHide\] TO \[omini_app\];$/m,
  );
  assert.deepEqual(
    [
      ...sql.matchAll(
        /^GRANT UPDATE \(([^)]*)\) ON OBJECT::\[dbo\]\.\[(\w+)\]/gm,
      ),
    ].map((m) => [m[2], m[1]]),
    [["CatalogHide", "[liftedAt], [liftedById], [liftNote]"]],
  );
  assert.match(
    sql,
    /^DENY UPDATE \(\[id\],\[providerId\],\[serviceId\],\[note\],\[actorId\],\[createdAt\]\) ON OBJECT::\[dbo\]\.\[CatalogHide\] TO \[omini_app\];$/m,
  );
  assert.doesNotMatch(
    sql,
    /ALTER ROLE|sp_addrolemember|GRANT CONTROL|GRANT ALTER/i,
  );
  assert.ok(sql.indexOf("BEGIN TRANSACTION") < sql.indexOf("GRANT "));
});
