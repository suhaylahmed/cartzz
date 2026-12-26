import { mkdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { Pool, type QueryResultRow } from "pg";

type Query = { query<T extends QueryResultRow>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> };
type Database = Query & { transaction<T>(fn: (db: Query) => Promise<T>): Promise<T> };
export type { Query };

const runtime = globalThis as typeof globalThis & { cartfolioDb?: Promise<Database> };

export function loopbackApp() {
  return !process.env.VERCEL && !process.env.RAILWAY_ENVIRONMENT_ID &&
    /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(appOrigin());
}

export function demoMode() {
  return process.env.CARTFOLIO_DEMO === "1" && loopbackApp();
}

/** Local dashboard without a hosted database. Carts, pairing, and history use the embedded database. */
export function localDataMode() {
  return loopbackApp() && !process.env.DATABASE_URL;
}

/** Password sign-in for this machine. It creates a normal account, with the same dashboard features as Google sign-in. */
export function adminAuthEnabled() {
  return loopbackApp() && process.env.CARTFOLIO_ADMIN !== "0";
}

export function fixtureMode() {
  return demoMode() && process.env.CARTFOLIO_FIXTURES === "1";
}

export function appOrigin() {
  return process.env.NEXT_PUBLIC_APP_ORIGIN || "http://127.0.0.1:3000";
}

async function openDatabase(): Promise<Database> {
  if (demoMode() || localDataMode()) {
    const embeddedPath = process.env.CARTFOLIO_DEMO_DATA || (fixtureMode() ? undefined : ".demo-data/postgres");
    if (embeddedPath) await mkdir(embeddedPath, { recursive: true });
    const db = new PGlite(embeddedPath);
    await db.exec(await readFile("supabase/migrations/001_cartfolio.sql", "utf8"));
    await db.exec(await readFile("supabase/migrations/002_saved_lists.sql", "utf8"));
    await db.exec(await readFile("supabase/migrations/003_myntra_wishlist.sql", "utf8"));
    const { rows: [registry] } = await db.query<{ installed: boolean }>(
      "select to_regclass('cartfolio.web_stores') is not null as installed");
    if (!registry.installed) await db.exec(await readFile("supabase/migrations/007_web_stores.sql", "utf8"));
    await db.exec(await readFile("supabase/migrations/008_amazon_canada.sql", "utf8"));
    await db.exec(await readFile("supabase/migrations/009_regional_web_storefronts.sql", "utf8"));
    await db.exec(await readFile("supabase/migrations/010_all_cart_history.sql", "utf8"));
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
