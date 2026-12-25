import { readdir, readFile } from "node:fs/promises";
import { Client } from "pg";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");

const directory = new URL("../supabase/migrations/", import.meta.url);
const files = (await readdir(directory)).filter(name => /^\d+_.+\.sql$/.test(name)).sort();
const db = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000 });

try {
  await db.connect();
  await db.query("begin");
  await db.query("select pg_advisory_xact_lock(627085308194710623::bigint)");
  await db.query("create schema if not exists cartfolio");
  await db.query("revoke all on schema cartfolio from public");
  await db.query("create table if not exists cartfolio.schema_migrations (name text primary key)");
  const { rows } = await db.query("select name from cartfolio.schema_migrations");
  const installed = new Set(rows.map(row => row.name));
  const pending = files.filter(name => !installed.has(name));
  for (const name of pending) {
    const sql = (await readFile(new URL(name, directory), "utf8"))
      // Some files wrap themselves in a transaction for manual installation.
      .replace(/^begin;\s*$/im, "").replace(/^commit;\s*$/im, "");
    await db.query(sql);
    await db.query("insert into cartfolio.schema_migrations (name) values ($1)", [name]);
  }
  await db.query("commit");
  console.log(`Cartfolio schema is up to date (${pending.length} migrations applied).`);
} finally {
  await db.end();
}
