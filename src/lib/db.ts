import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

/**
 * Postgres via `DATABASE_URL`. Without it, development uses an embedded PGlite in
 * `.pglite/` and tests use an in-memory one; both apply `migrations/` on start.
 * Tests never use `DATABASE_URL`, so they cannot touch a real database.
 */
const test = process.env.NODE_ENV === "test";
const databaseUrl = test ? "" : (process.env.DATABASE_URL?.trim() ?? "");

// Shared on globalThis because the Next.js dev server loads this module more than once.
const cache = globalThis as unknown as { dbPool?: pg.Pool; dbLocal?: Promise<PGlite> };

export type Sql = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;

function pool(): pg.Pool {
  cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
  return cache.dbPool;
}

function local(): Promise<PGlite> {
  const building = process.env.NEXT_PHASE === "phase-production-build";
  if (process.env.NODE_ENV === "production" && !building) {
    throw new Error("DATABASE_URL is not set");
  }
  cache.dbLocal ??= startLocal().catch((error: unknown) => {
    cache.dbLocal = undefined;
    throw error;
  });
  return cache.dbLocal;
}

export async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  if (databaseUrl !== "") return (await pool().query(text, params)).rows as T[];
  return (await (await local()).query<T>(text, params)).rows;
}

export async function withTransaction<T>(fn: (q: Sql) => Promise<T>): Promise<T> {
  if (databaseUrl !== "") {
    const client = await pool().connect();
    try {
      await client.query("begin");
      const result = await fn(async (text, params = []) => (await client.query(text, params)).rows as never);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }
  return (await local()).transaction((tx) => fn(async (text, params = []) => (await tx.query(text, params)).rows as never));
}

async function startLocal(): Promise<PGlite> {
  const db = new PGlite(test ? undefined : ".pglite");
  try {
    await db.exec("create table if not exists schema_migrations (name text primary key)");
    const done = new Set((await db.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name));
    const files = (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files.filter((f) => !done.has(f))) {
      const migration = await readFile(`migrations/${file}`, "utf8");
      await db.transaction(async (tx) => {
        await tx.exec(migration);
        await tx.query("insert into schema_migrations (name) values ($1)", [file]);
      });
    }
    return db;
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
}

/** Test-only: empties every table so each case starts clean. */
export async function emptyDatabaseForTests(): Promise<void> {
  await sql("truncate table reconciliation_log, amboss_tx_claims, properties restart identity");
}
