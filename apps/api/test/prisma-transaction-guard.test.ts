import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { PrismaMssql } from "@prisma/adapter-mssql";
import {
  createDatabaseClient,
  guardAdapter,
  TRANSACTION_DEFAULTS,
} from "../src/persistence/prisma.factory";
type Proto = { prototype: Record<string, unknown> };
// The driver instance the pinned adapter uses (mssql ships without types).
const sql = createRequire(require.resolve("@prisma/adapter-mssql"))(
  "mssql",
) as { ConnectionPool: Proto; Transaction: Proto; Request: Proto };
// Real @prisma/adapter-mssql and mssql code; only the network edges are
// replaced, so nothing connects to a database.
function offlineDriver(queryMs: number) {
  const saved = {
    connect: sql.ConnectionPool.prototype.connect,
    release: sql.ConnectionPool.prototype.release,
    begin: sql.Transaction.prototype.begin,
    query: sql.Request.prototype.query,
  };
  const events: string[] = [];
  const pool = sql.ConnectionPool.prototype;
  const transaction = sql.Transaction.prototype;
  const request = sql.Request.prototype;
  pool.connect = async function () {
    return this;
  };
  pool.release = function () {
    return this;
  };
  transaction.begin = async function (this: Record<string, unknown>) {
    this._acquiredConfig = {};
    this._acquiredConnection = {
      removeListener: () => undefined,
      rollbackTransaction: (done: (e?: Error) => void) => {
        events.push("driver rollback");
        done();
      },
      commitTransaction: (done: (e?: Error) => void) => {
        events.push("driver commit");
        done();
      },
    };
    return this;
  };
  request.query = function (this: { parent: Record<string, unknown> }) {
    // What mssql does while a request of the transaction is running.
    const tx = this.parent;
    tx._activeRequest = this;
    events.push("query start");
    return new Promise((done) =>
      setTimeout(() => {
        tx._activeRequest = null;
        events.push("query end");
        done({
          recordset: Object.assign([], { columns: {} }),
          recordsets: [],
          rowsAffected: [0],
        });
      }, queryMs),
    );
  };
  return {
    events,
    restore: () => {
      pool.connect = saved.connect;
      pool.release = saved.release;
      transaction.begin = saved.begin;
      request.query = saved.query;
    },
  };
}
const query = { sql: "SELECT 1", args: [], argTypes: [] };
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
test("without the guard, rolling back during a running query is refused (the crash)", async () => {
  const driver = offlineDriver(150);
  try {
    const adapter = await new PrismaMssql({
      server: "x",
      database: "x",
    }).connect();
    const tx = await adapter.startTransaction();
    const running = tx.queryRaw(query);
    await pause(20);
    await assert.rejects(tx.rollback(), { code: "EREQINPROG" });
    await running;
  } finally {
    driver.restore();
  }
});
test("guarded rollback and commit wait for the running query, then reach the driver", async () => {
  const driver = offlineDriver(150);
  try {
    const factory = guardAdapter(
      new PrismaMssql({ server: "x", database: "x" }),
    );
    assert.equal(factory.provider, "sqlserver");
    const adapter = await factory.connect();
    const tx = await adapter.startTransaction();
    assert.equal(tx.options.usePhantomQuery, true);
    const running = tx.queryRaw(query);
    await pause(20);
    // Same shape as Prisma's timeout: the rollback is started while busy.
    await tx.rollback();
    await running;
    assert.deepEqual(driver.events, [
      "query start",
      "query end",
      "driver rollback",
    ]);
    const second = await adapter.startTransaction();
    const failing = second.executeRaw(query).then(
      () => undefined,
      () => undefined,
    );
    await second.commit();
    await failing;
    assert.deepEqual(driver.events.slice(3), [
      "query start",
      "query end",
      "driver commit",
    ]);
  } finally {
    driver.restore();
  }
});
test("every interactive transaction outlasts a single driver query by default", () => {
  assert.deepEqual(TRANSACTION_DEFAULTS, { maxWait: 5000, timeout: 15000 });
  const client = createDatabaseClient(
    "sqlserver://127.0.0.1:15433;database=OminiDB;user=u;password=p;encrypt=true;trustServerCertificate=true",
  ) as unknown as {
    _engineConfig?: { transactionOptions?: Record<string, unknown> };
  };
  const options = client._engineConfig?.transactionOptions;
  assert.equal(options?.maxWait, 5000);
  assert.equal(options?.timeout, 15000);
});
