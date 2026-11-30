// Offline integrity gate. Never loads .env, Prisma, application modules or network clients.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const hash = (text) =>
  createHash("sha256")
    .update(text.replace(/\r\n/g, "\n"), "utf8")
    .digest("hex");
export function verifyPhase28Release(
  root = projectRoot,
  git = (...args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim(),
) {
  const manifest = JSON.parse(
    readFileSync(
      path.join(root, "docs/releases/fase-2-8-manifest.json"),
      "utf8",
    ),
  );
  if (git("branch", "--show-current") !== manifest.branch)
    throw Error("Wrong branch.");
  git("merge-base", "--is-ancestor", manifest.baseCommit, "HEAD");
  if (
    manifest.implementationFiles.length !== 70 ||
    manifest.historicalMigrations.length !== 7
  )
    throw Error("Unexpected baseline inventory.");
  const entries = [
    ...manifest.implementationFiles,
    ...manifest.preparationFiles,
  ];
  const expected = new Set([
    "docs/releases/fase-2-8-manifest.json",
    ...entries.map((e) => e.path),
  ]);
  if (expected.size !== entries.length + 1)
    throw Error("Duplicate file in inventory.");
  for (const e of [
    ...entries,
    ...manifest.historicalMigrations,
    ...manifest.protectedBaseFiles,
  ]) {
    if (path.isAbsolute(e.path) || e.path.split(/[\\/]/).includes(".."))
      throw Error("Invalid inventory path.");
    if (
      hash(readFileSync(path.join(root, e.path), "utf8")) !== e.sha256_lf_utf8
    )
      throw Error(`File changed: ${e.path}`);
  }
  const changed = new Set(
    [
      ...git("diff", "--name-only", manifest.baseCommit, "--").split("\n"),
      ...git("ls-files", "--others", "--exclude-standard").split("\n"),
    ].filter(Boolean),
  );
  if (
    changed.size !== expected.size ||
    [...changed].some((p) => !expected.has(p))
  )
    throw Error(
      "Delivery differs from reviewed inventory; inspect git status.",
    );
  if (
    readFileSync(
      path.join(root, "apps/api/prisma/schema.prisma"),
      "utf8",
    ).includes('provider = "sqlserver"') !== true ||
    !readFileSync(
      path.join(root, "apps/api/prisma/migrations/migration_lock.toml"),
      "utf8",
    ).includes('provider = "mssql"')
  )
    throw Error("Provider changed.");
  for (const p of changed)
    if (/(^|\/)\.env(?:\.|$)/.test(p) && p !== "apps/api/.env.example")
      throw Error("Local environment file in delivery.");
  for (const p of manifest.readOnlySqlArtifacts) {
    const sql = readFileSync(path.join(root, p), "utf8");
    if (
      !sql.includes("<> 15433 THROW") ||
      !sql.includes("<> N'OminiDB' THROW") ||
      !sql.includes("<> N'127.0.0.1' THROW")
    )
      throw Error("Missing test destination guards.");
    // Supplemental source review only. This does not parse or execute T-SQL.
    if (
      /^\s*(?:INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|DENY|BACKUP|RESTORE)\b/im.test(
        sql,
      )
    )
      throw Error("Unexpected write statement in read-only artifact.");
  }
  return {
    implementationCount: manifest.implementationFiles.length,
    preparationCount: manifest.preparationFiles.length + 1,
    branch: manifest.branch,
    head: git("rev-parse", "HEAD"),
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const result = verifyPhase28Release();
    console.log(
      `Verified ${result.implementationCount} implementation files and ${result.preparationCount} preparation artifacts; seven historical migrations preserved.`,
    );
    console.log(`Branch: ${result.branch}; HEAD: ${result.head}`);
    console.log(
      "Offline source integrity only. No SQL, environment files, credentials or network accessed.",
    );
  } catch (error) {
    console.error(
      error instanceof Error && error.message.startsWith("File changed:")
        ? error.message
        : "Phase 2.8 release integrity failed; inspect branch, inventory and hashes locally.",
    );
    process.exitCode = 1;
  }
}
