import { validateCatalogHidesMigration } from "./catalog-hides-migration-validation";
import { validateAccountDeletionMigration } from "./account-deletion-migration-validation";
import { validateSanctionsMigration } from "./sanctions-migration-validation";
import { validateModerationMigration } from "./moderation-migration-validation";
import { validateAdminMigration } from "./admin-migration-validation";
import { validateProtectedReviewsMigration } from "./protected-reviews-migration-validation";
import { validateIdentityMigration } from "./identity-migration-validation";
import { readFile } from "node:fs/promises";
import { validateCancellationMigration } from "./cancellation-migration-validation";
import { validateInitialMigration } from "./migration-validation";
async function main() {
  const schema = await readFile(
    "prisma/history/phase21.prisma.snapshot",
    "utf8",
  );
  const sql = await readFile(
    "prisma/migrations/20261109000000_persistence_foundation/migration.sql",
    "utf8",
  );
  await validateInitialMigration(schema, sql);
  const previous = await readFile(
    "prisma/history/phase25.prisma.snapshot",
    "utf8",
  );
  const current = await readFile("prisma/schema.prisma", "utf8");
  const authSql = await readFile(
    "prisma/migrations/20261110000000_authentication/migration.sql",
    "utf8",
  );
  await validateInitialMigration(current, authSql, [
    "AuthCredential",
    "AuthSession",
    "RefreshToken",
  ]);
  await validateInitialMigration(
    previous,
    await readFile(
      "prisma/migrations/20261112000000_service_requests/migration.sql",
      "utf8",
    ),
    ["ServiceRequest", "ServiceRequestEvent"],
  );
  await validateInitialMigration(
    current,
    await readFile(
      "prisma/migrations/20261115010000_service_reviews/migration.sql",
      "utf8",
    ),
    ["ServiceReview"],
  );
  await validateCancellationMigration(
    previous,
    await readFile(
      "prisma/history/phase26-cancellation.prisma.snapshot",
      "utf8",
    ),
    await readFile(
      "prisma/migrations/20261112000000_service_requests/migration.sql",
      "utf8",
    ),
    await readFile(
      "prisma/migrations/20261123000000_unilateral_cancellation/migration.sql",
      "utf8",
    ),
  );
  await validateProtectedReviewsMigration(
    await readFile(
      "prisma/history/phase26-cancellation.prisma.snapshot",
      "utf8",
    ),
    await readFile("prisma/history/phase26.prisma.snapshot", "utf8"),
    await readFile(
      "prisma/migrations/20261124000000_bidirectional_reviews/migration.sql",
      "utf8",
    ),
  );
  const phase29 = await readFile(
    "prisma/history/phase29.prisma.snapshot",
    "utf8",
  );
  await validateIdentityMigration(
    await readFile("prisma/history/phase26.prisma.snapshot", "utf8"),
    phase29,
    await readFile(
      "prisma/migrations/20261129000000_identity_access/migration.sql",
      "utf8",
    ),
  );
  console.log("Identity migration contract passed; SQL was NOT executed.");
  const phase30Admin = await readFile(
    "prisma/history/phase30-admin.prisma.snapshot",
    "utf8",
  );
  await validateAdminMigration(
    phase29,
    phase30Admin,
    await readFile(
      "prisma/migrations/20261210000000_admin_foundation/migration.sql",
      "utf8",
    ),
  );
  console.log(
    "Admin foundation migration contract passed (grants + append-only audit); SQL was NOT executed.",
  );
  const phase30Moderation = await readFile(
    "prisma/history/phase30-moderation.prisma.snapshot",
    "utf8",
  );
  await validateModerationMigration(
    phase30Admin,
    phase30Moderation,
    await readFile(
      "prisma/migrations/20261211000000_reports_blocks/migration.sql",
      "utf8",
    ),
  );
  console.log(
    "Reports and blocks migration contract passed (append-only history); SQL was NOT executed.",
  );
  const phase30Sanctions = await readFile(
    "prisma/history/phase30-sanctions.prisma.snapshot",
    "utf8",
  );
  await validateSanctionsMigration(
    phase30Moderation,
    phase30Sanctions,
    await readFile(
      "prisma/migrations/20261212000000_sanctions/migration.sql",
      "utf8",
    ),
  );
  console.log(
    "Sanctions migration contract passed (set-once sanctions, decided-once appeals, append-only exclusions); SQL was NOT executed.",
  );
  const phase30CatalogHides = await readFile(
    "prisma/history/phase30-catalog-hides.prisma.snapshot",
    "utf8",
  );
  await validateCatalogHidesMigration(
    phase30Sanctions,
    phase30CatalogHides,
    await readFile(
      "prisma/migrations/20261213000000_catalog_hides/migration.sql",
      "utf8",
    ),
  );
  console.log(
    "Catalog hides migration contract passed (lift-once hides, one active per target); SQL was NOT executed.",
  );
  await validateAccountDeletionMigration(
    phase30CatalogHides,
    current,
    await readFile(
      "prisma/migrations/20261214000000_account_deletion/migration.sql",
      "utf8",
    ),
  );
  console.log(
    "Account deletion migration contract passed (additive deletedAt column only); SQL was NOT executed.",
  );
  console.log(
    "Protected review migration contract passed; SQL was NOT executed.",
  );
  console.log(
    "Unilateral cancellation migration contract passed; no SQL was executed.",
  );
  const contactSql = await readFile(
    "prisma/migrations/20261115000000_customer_contact/migration.sql",
    "utf8",
  );
  if (
    !/ALTER TABLE \[dbo\]\.\[User\] ADD \[hasWhatsapp\] BIT NOT NULL/.test(
      contactSql,
    ) ||
    !/\[phoneShareConsentedAt\] DATETIME2 NULL/.test(contactSql) ||
    /(?:DROP|DELETE|TRUNCATE|UPDATE|INSERT|MERGE)\s+(?:INTO |FROM )?\[dbo\]/i.test(
      contactSql,
    )
  )
    throw Error("Contact migration must remain additive");
  console.log("Contact and review SQL contracts passed; no SQL was executed.");
  const retiredSql = await readFile(
    "prisma/migrations/20261208000000_deactivate_categories/migration.sql",
    "utf8",
  );
  const retiredCode = retiredSql.replace(/^--.*$/gm, "");
  const writes = [
    ...retiredCode.matchAll(
      /\b(CREATE|ALTER|DROP|DELETE|TRUNCATE|INSERT|MERGE|UPDATE)\b\s+(?:INTO |FROM )?(\[dbo\]\.\[\w+\])?/gi,
    ),
  ];
  if (
    writes.length !== 1 ||
    writes[0][1].toUpperCase() !== "UPDATE" ||
    writes[0][2] !== "[dbo].[ServiceCategory]" ||
    !/SET \[isActive\] = 0, \[updatedAt\] = SYSUTCDATETIME\(\)/.test(
      retiredCode,
    ) ||
    !/WHERE \[slug\] IN \(N'alvenaria', N'pintura', N'limpeza', N'montagem', N'informatica'\)\s+AND \[isActive\] = 1;/.test(
      retiredCode,
    )
  )
    throw Error("Category retirement must stay a single soft-deactivation");
  console.log(
    "Category retirement SQL contract passed: data-only soft deactivation; no SQL was executed.",
  );
  console.log("Incremental requests SQL contract passed; no SQL was executed.");
  console.log(
    "Incremental authentication SQL contract passed; no SQL was executed.",
  );
  console.log(
    "Static migration checks passed: columns, types, defaults, uniqueness, indexes, FK actions and additive guards. SQL was NOT executed.",
  );
}
main().catch(() => {
  console.error(
    "Static migration contract check failed. Review schema and SQL together.",
  );
  process.exitCode = 1;
});
