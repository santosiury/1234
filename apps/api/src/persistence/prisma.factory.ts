import { PrismaClient } from "@prisma/client";
import { parseSqlServerUrl } from "./sqlserver-url";
import { PrismaMssql } from "@prisma/adapter-mssql";
export type DatabaseClient = PrismaClient;
export type DatabaseClientFactory = (url: string) => DatabaseClient;
export const DATABASE_CLIENT_FACTORY = Symbol("DATABASE_CLIENT_FACTORY");
type Adapter = Awaited<ReturnType<PrismaMssql["connect"]>>;
type Transaction = Awaited<ReturnType<Adapter["startTransaction"]>>;
/**
 * Default for every interactive transaction. A single query is capped at 5 s
 * by the driver (requestTimeout), so a slow query fails as a normal error
 * before the transaction itself runs out of time.
 */
export const TRANSACTION_DEFAULTS = { maxWait: 5000, timeout: 15000 } as const;
/** Proxy that keeps the target's own `this` (the adapter uses #private fields). */
function withOverrides<T extends object>(target: T, overrides: Partial<T>): T {
  return new Proxy(target, {
    get(t, key) {
      if (Object.prototype.hasOwnProperty.call(overrides, key))
        return overrides[key as keyof T];
      const value: unknown = Reflect.get(t, key, t);
      return typeof value === "function" ? value.bind(t) : value;
    },
  });
}
/**
 * When a transaction times out, Prisma 6.19 rolls it back from a timer that
 * nobody awaits. @prisma/adapter-mssql then calls the driver while a query of
 * that transaction is still running; mssql refuses with EREQINPROG and the
 * unhandled rejection ends the whole process. Ending the transaction only
 * after its queries settle (at most requestTimeout) removes that race.
 */
export function guardTransaction(tx: Transaction): Transaction {
  let running: Promise<unknown> = Promise.resolve();
  const track = <R>(query: Promise<R>) => {
    running = Promise.allSettled([running, query]);
    return query;
  };
  return withOverrides(tx, {
    queryRaw: (query) => track(tx.queryRaw(query)),
    executeRaw: (query) => track(tx.executeRaw(query)),
    commit: async () => {
      await running;
      return tx.commit();
    },
    rollback: async () => {
      await running;
      return tx.rollback();
    },
  });
}
export function guardAdapter(factory: PrismaMssql): PrismaMssql {
  return withOverrides(factory, {
    connect: async () => {
      const adapter = await factory.connect();
      return withOverrides(adapter, {
        startTransaction: async (isolationLevel) =>
          guardTransaction(await adapter.startTransaction(isolationLevel)),
      });
    },
  });
}
export const createDatabaseClient: DatabaseClientFactory = (url) => {
  const config = parseSqlServerUrl(url);
  return new PrismaClient({
    adapter: guardAdapter(
      new PrismaMssql({
        ...config,
        options: {
          ...config.options,
          // Node 26 rejects IP addresses as TLS server names. This DNS name is
          // only for TLS; keep the isolated test TCP address and port unchanged.
          ...(config.server === "127.0.0.1" && config.port === 15433
            ? { serverName: "localhost" }
            : {}),
        },
      }),
    ),
    transactionOptions: TRANSACTION_DEFAULTS,
    log: [],
  });
};
