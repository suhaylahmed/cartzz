import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { storeIds } from "../lib/cart";
import { allWebStorefronts, catalogStoreId } from "../lib/web-stores";
import { approvePairing, deviceState, digest, enableDefaultStores, setConsent, startPairing } from "../server/repository";

process.env.CARTFOLIO_DEMO = "1";
process.env.CARTFOLIO_FIXTURES = "0";
process.env.CARTFOLIO_DEMO_DATA = await mkdtemp(join(tmpdir(), "cartzz-flags-"));

// The local dashboard ignores these flags, so only a production-style install shows a store left switched off.
test("a hosted database has every listed store switched on", async () => {
  const db = new PGlite();
  const directory = new URL("../supabase/migrations/", import.meta.url);
  for (const name of (await readdir(directory)).filter(name => /^\d+_.+\.sql$/.test(name)).sort()) {
    await db.exec(await readFile(new URL(name, directory), "utf8"));
  }
  const { rows } = await db.query<{ store: string }>("select store from cartfolio.store_flags where live_enabled");
  const on = new Set(rows.map(row => row.store));
  assert.deepEqual([...storeIds, "web"].filter(store => !on.has(store)), []);
  await db.close();
});

test("only an extension that knows the newer storefronts gets them by default", async () => {
  const user = randomUUID();
  const token = digest(user);
  const code = "ABCDEF12";
  const pairing = await startPairing(digest(token), digest(code), "older-extension");
  await approvePairing(user, pairing.id, code);
  const listed = (state: Awaited<ReturnType<typeof deviceState>>) => new Set(state.carts.map(cart => cart.store));
  const older = await deviceState(token);
  assert.equal(older.defaultsPending, false);
  for (const store of ["web:walmart.ca", "web:bestbuy.com", "web:adidas.com", "web:adidas.ca", "web:adidas.co.uk"] as const) assert.ok(listed(older).has(store), store);
  assert.ok(!listed(older).has("web:adidas.de") && !listed(older).has("web:sephora.fr"));

  // A shopper can still track one by hand, and it stays paused if they turned it off before updating.
  await setConsent("web:adidas.de", true, { token });
  await setConsent("web:adidas.de", false, { token });
  assert.ok(listed(await deviceState(token)).has("web:adidas.de"));

  assert.equal((await deviceState(token, true)).defaultsPending, true);
  const newer = await enableDefaultStores(token, true);
  assert.equal(newer.defaultsPending, false);
  assert.ok(allWebStorefronts.every(entry => listed(newer).has(catalogStoreId(entry))));
  assert.equal(newer.carts.find(cart => cart.store === "web:adidas.de")?.enabled, false);
  assert.equal(newer.carts.find(cart => cart.store === "web:sephora.fr")?.enabled, true);
});
