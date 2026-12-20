import { strict as assert } from "node:assert";

export interface MigrationFile {
  name: string;
  sql: string;
}

/**
 * SQL Server keeps tables, constraints and triggers in one name space per
 * schema, so a migration that reuses a name only fails when it runs. Walks the
 * migrations in order (drops free a name again) and rejects any reuse before
 * the SQL reaches a database. Names compare case-insensitively, like the
 * server's default collation. Nothing is executed.
 */
export function validateUniqueObjectNames(files: MigrationFile[]) {
  const owner = new Map<string, string>();
  const ordered = [...files].sort((a, b) => a.name.localeCompare(b.name));
  for (const file of ordered) {
    // Statements inside sp_executesql use doubled quotes; names never contain quotes.
    const sql = file.sql.replace(/^\s*--.*$/gm, "");
    const events = [
      ...[...sql.matchAll(/\bDROP CONSTRAINT \[(\w+)\]/gi)].map((m) => ({ at: m.index!, name: m[1], drop: true })),
      ...[...sql.matchAll(/\bDROP (?:TABLE|TRIGGER) (?:\[dbo\]\.)?\[(\w+)\]/gi)].map((m) => ({ at: m.index!, name: m[1], drop: true })),
      ...[...sql.matchAll(/\bCONSTRAINT \[(\w+)\]/gi)]
        // "DROP CONSTRAINT" frees a name; "[NO]CHECK CONSTRAINT" only re-checks an existing one.
        .filter((m) => !/\b(?:DROP|CHECK|NOCHECK)\s+$/i.test(sql.slice(Math.max(0, m.index! - 9), m.index!)))
        .map((m) => ({ at: m.index!, name: m[1], drop: false })),
      ...[...sql.matchAll(/\bCREATE (?:TABLE|TRIGGER) (?:\[dbo\]\.)?\[(\w+)\]/gi)].map((m) => ({ at: m.index!, name: m[1], drop: false })),
    ].sort((a, b) => a.at - b.at);
    for (const event of events) {
      const key = event.name.toLowerCase();
      if (event.drop) {
        owner.delete(key);
        continue;
      }
      const first = owner.get(key);
      assert.ok(
        first === undefined,
        `${file.name} creates [${event.name}], a name already used by ${first}`,
      );
      owner.set(key, file.name);
    }
  }
  return owner.size;
}
