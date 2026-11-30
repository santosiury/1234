import assert from "node:assert/strict";

/** Static validation only: does not access SQL Server. */
export function validateReviewWindow7dMigration(sql: string) {
  for (const required of [
    "DB_NAME()<>N'OminiDB'",
    "CONNECTIONPROPERTY('local_tcp_port')",
    "<>15433 THROW",
    "20261124000000_bidirectional_reviews",
    "is_disabled=0 AND is_not_trusted=0",
    "closesAt<>DATEADD(DAY,14,completedAt)",
    "ALTER TABLE [dbo].[ReviewWindow] DROP CONSTRAINT [ReviewWindow_dates_check]",
    "ALTER TABLE [dbo].[ReviewWindow] WITH CHECK ADD CONSTRAINT [ReviewWindow_dates_check]",
    "[closesAt]=DATEADD(DAY,7,[completedAt]) OR [closesAt]=DATEADD(DAY,14,[completedAt])",
    "[releasedAt] IS NULL OR [releasedAt]>=[completedAt]",
    "BEGIN TRANSACTION",
    "ROLLBACK TRANSACTION",
  ]) assert.ok(sql.includes(required), `Missing migration safeguard: ${required}`);
  assert.doesNotMatch(sql, /^\s*GO\s*$/im);
  assert.doesNotMatch(sql, /(?:DELETE|INSERT|UPDATE|MERGE|TRUNCATE)\s+(?:FROM |INTO )?\[?dbo\]?/i);
  assert.equal(sql.split("DROP CONSTRAINT [ReviewWindow_dates_check]").length - 1, 1);
}
