import { z } from "zod";
import { recipeSchema, webStoreId, type Recipe, type WebStoreId } from "../lib/web-stores";
import { database } from "./db";
import { activeDevice, HttpError, rateLimit } from "./repository";

/**
 * Learned cart recipes for web stores. A recipe holds CSS selectors only, so one learned from any shopper's
 * masked cart outline is shared with everyone who tracks that store. A recipe that fails for shoppers three
 * times is dropped and learned again.
 */
export const learnInput = z.strictObject({
  store: webStoreId, path: z.string().max(300).regex(/^\//),
  skeleton: z.string().min(40).max(60_000), rows: z.int().min(1).max(150)
});
export const resultInput = z.strictObject({ store: webStoreId, version: z.int().nonnegative(), works: z.boolean() });

type Row = { recipe: Recipe | null; recipe_version: number; recipe_failures: number };
const maxFailures = 3;

function agent() {
  const base = process.env.CARTFOLIO_AGENT_URL;
  const token = process.env.CARTFOLIO_AGENT_TOKEN;
  if (!base || !token || token.length < 32) return null;
  try {
    const url = new URL(base);
    const local = url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return { url: new URL("/cart-recipe", url), token };
  } catch { return null; }
}

async function stored(store: WebStoreId) {
  const db = await database();
  const { rows: [row] } = await db.query<Row>(
    "select recipe, recipe_version, recipe_failures from cartfolio.web_stores where store = $1", [store]);
  return row;
}

function usable(row: Row | undefined) {
  const parsed = recipeSchema.safeParse(row?.recipe);
  return parsed.success && (row?.recipe_failures ?? 0) < maxFailures ? parsed.data : null;
}

export async function recipeFor(token: string, store: WebStoreId) {
  const db = await database();
  await activeDevice(db, token);
  const row = await stored(store);
  return { recipe: usable(row), version: row?.recipe_version ?? 0 };
}

export async function learnRecipe(token: string, input: z.infer<typeof learnInput>) {
  const db = await database();
  const device = await activeDevice(db, token);
  const { rows: [tracked] } = await db.query<{ enabled: boolean }>(
    "select enabled from cartfolio.carts where user_id = $1 and store = $2", [device.user_id, input.store]);
  if (!tracked?.enabled) throw new HttpError(409, "Turn this store on first.");
  const existing = await stored(input.store);
  const current = usable(existing);
  if (current) return { recipe: current, version: existing!.recipe_version };
  const config = agent();
  if (!config) throw new HttpError(503, "Recipe learning is not configured.");
  await rateLimit(db, "recipe-learn-device", device.id, 6, 3_600_000);
  await rateLimit(db, "recipe-learn-store", input.store, 4, 3_600_000);
  await rateLimit(db, "recipe-learn-day", "global", Number(process.env.CARTFOLIO_RECIPE_DAILY_LIMIT ?? "200") || 200, 86_400_000);
  const response = await fetch(config.url, {
    method: "POST", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.token },
    body: JSON.stringify({ domain: input.store.slice(4), path: input.path, skeleton: input.skeleton }),
    signal: AbortSignal.timeout(45_000)
  }).catch(() => null);
  if (!response?.ok) throw new HttpError(503, "A recipe could not be learned for this store yet.");
  const parsed = recipeSchema.safeParse((await response.json().catch(() => null))?.recipe);
  if (!parsed.success) throw new HttpError(503, "A recipe could not be learned for this store yet.");
  const { rows: [row] } = await db.query<{ recipe_version: number }>(
    "update cartfolio.web_stores set recipe = $2, recipe_version = recipe_version + 1, recipe_failures = 0, " +
    "recipe_updated_at = now() where store = $1 returning recipe_version", [input.store, JSON.stringify(parsed.data)]);
  if (!row) throw new HttpError(404, "This store is not tracked.");
  return { recipe: parsed.data, version: row.recipe_version };
}

export async function recordRecipeResult(token: string, input: z.infer<typeof resultInput>) {
  const db = await database();
  const device = await activeDevice(db, token);
  await rateLimit(db, "recipe-result", device.id + ":" + input.store, 20, 3_600_000);
  if (input.works) {
    await db.query("update cartfolio.web_stores set recipe_failures = 0 where store = $1 and recipe_version = $2", [input.store, input.version]);
  } else {
    await db.query("update cartfolio.web_stores set recipe_failures = recipe_failures + 1 where store = $1 and recipe_version = $2",
      [input.store, input.version]);
  }
  return { ok: true };
}
