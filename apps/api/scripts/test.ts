import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
// Isolate the suite from developers' .env files and injected database credentials.
const env: NodeJS.ProcessEnv = {
  ...process.env,
  NODE_ENV: "test",
  AUTH_ENABLED: "false",
  PERSISTENCE_ENABLED: "false",
  DB_DIAGNOSTICS_ENABLED: "false",
  REVIEWS_V2_ENABLED: "false",
  FINANCE_ENABLED: "false",
  IDENTITY_ENABLED: "false",
  IDENTITY_EMAIL_TRANSPORT: "disabled",
  IDENTITY_SMS_TRANSPORT: "disabled",
};
delete env.JWT_ACCESS_SECRET;
delete env.DATABASE_URL;
delete env.MIGRATION_DATABASE_URL;
delete env.IDENTITY_CHALLENGE_SECRET;
delete env.IDENTITY_EMAIL_TOKEN;
delete env.IDENTITY_SMS_TOKEN;
delete env.IDENTITY_EMAIL_URL;
delete env.IDENTITY_SMS_URL;
const tests = readdirSync("test")
  .filter((name) => name.endsWith(".test.ts"))
  .sort()
  .map((name) => `test/${name}`);
if (!tests.length) throw new Error("No API tests found");
const result = spawnSync(
  process.execPath,
  ["--import", "tsx", "--test", "--test-concurrency=1", ...tests],
  { env, stdio: "inherit" },
);
process.exitCode = result.status ?? 1;
