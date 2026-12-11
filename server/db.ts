import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { Pool, type QueryResultRow } from "pg";

type Query = { query<T extends QueryResultRow>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> };
type Database = Query & { transaction<T>(fn: (db: Query) => Promise<T>): Promise<T> };
export type { Query };

const runtime = globalThis as typeof globalThis & { cartfolioDb?: Promise<Database> };

export function demoMode() {
  return process.env.CARTFOLIO_DEMO === "1" && !process.env.VERCEL
    && /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(appOrigin());
}

export function fixtureMode() {
  return demoMode() && process.env.CARTFOLIO_FIXTURES === "1";
}

export function appOrigin() {
  return process.env.NEXT_PUBLIC_APP_ORIGIN || "http://127.0.0.1:3000";
}

async function openDatabase(): Promise<Database> {
  if (demoMode()) {
    const db = new PGlite(process.env.CARTFOLIO_DEMO_DATA || undefined);
    await db.exec(await readFile("supabase/migrations/001_cartfolio.sql", "utf8"));
    await db.exec(await readFile("supabase/migrations/002_saved_lists.sql", "utf8"));
    await db.exec(await readFile("supabase/migrations/003_myntra_wishlist.sql", "utf8"));
    // The store registry migration is cumulative so local restarts use the current constraint.
    await db.exec(await readFile("supabase/migrations/007_web_stores.sql", "utf8"));
    if (!fixtureMode()) await db.exec(await readFile("supabase/local_amazon_pilot.sql", "utf8"));
    return db as Database;
  }
  if (!process.env.DATABASE_URL || !appOrigin().startsWith("https://")) {
    throw new Error("Configure DATABASE_URL and the HTTPS application origin.");
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3,
    connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000 });
  pool.on("error", () => console.error(JSON.stringify({ event: "database_idle_error" })));
  return {
    query: (sql, params) => pool.query(sql, params),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const value = await fn({ query: (sql, params) => client.query(sql, params) });
        await client.query("commit");
        return value;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    }
  };
}

export function database() {
  return runtime.cartfolioDb ??= openDatabase().catch(error => {
    runtime.cartfolioDb = undefined;
    throw error;
  });
}
