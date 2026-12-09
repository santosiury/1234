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
  await validateIdentityMigration(
    await readFile("prisma/history/phase26.prisma.snapshot", "utf8"),
    current,
    await readFile(
      "prisma/migrations/20261129000000_identity_access/migration.sql",
      "utf8",
    ),
  );
  console.log("Identity migration contract passed; SQL was NOT executed.");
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
