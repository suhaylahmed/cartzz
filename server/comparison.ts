import { comparisonProductUrl, comparisonResult, isCatalogUrl, type ComparisonInput, type ComparisonResult } from "@/lib/comparison";
import type { Item } from "@/lib/cart";
import { database } from "./db";
import { dashboard, HttpError, rateLimit, repairSavedProductLink, savedProduct } from "./repository";

const active = new Map<string, Promise<ComparisonResult>>();

function settings() {
  const base = process.env.CARTFOLIO_AGENT_URL;
  const token = process.env.CARTFOLIO_AGENT_TOKEN;
  if (process.env.CARTFOLIO_COMPARE_ENABLED !== "1" || !base || !token || token.length < 32) return null;
  try {
    const url = new URL(base);
    const local = url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || url.username || url.password || url.pathname !== "/" ||
        url.search || url.hash) return null;
    return { url: new URL("/compare", url), token };
  } catch { return null; }
}

export async function compareCartItem(userId: string, input: ComparisonInput, signal: AbortSignal, streaming = false, offersOnly = false) {
  const config = settings();
  if (!config) throw new HttpError(503, "The price comparison service is not configured.");
  const { carts } = await dashboard(userId);
  const cart = carts.find(cart => cart.store === input.store);
  const item = cart?.items.find(entry => entry.key === input.itemKey)
    ?? cart?.wishlisted.find(entry => entry.key === input.itemKey);
  if (!item) throw new HttpError(404, "This item is no longer available.");
  if (streaming) return lookup(config, userId, input, item, signal, true, offersOnly);

  // Do not charge a second search when the same shopper reopens a card while its search is running.
  const key = JSON.stringify([userId, input.store, item.key, item.name, item.variant, item.url, offersOnly]);
  const pending = active.get(key);
  if (pending) return pending;
  const job = lookup(config, userId, input, item, undefined, false, offersOnly)
    .then(value => {
      if (value instanceof Response) throw new HttpError(503, "The price result could not be read.");
      return value;
    }).finally(() => active.delete(key));
  active.set(key, job);
  return job;
}

export async function openSavedProduct(userId: string, itemId: string, signal: AbortSignal) {
  const item = await savedProduct(userId, itemId);
  const existing = comparisonProductUrl.safeParse(item.url);
  if (existing.success) return existing.data;
  const unavailable = "The seller’s product page could not be verified.";
  const config = settings();
  if (!config || !isCatalogUrl(item.url)) throw new HttpError(404, unavailable);
  await rateLimit(await database(), "saved-product-link", userId, 8, 60_000);
  const target = await fetch(new URL("/product-link", config.url), {
    method: "POST", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.token },
    body: JSON.stringify({ url: item.url, title: item.title }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(18_000)]),
  }).then(response => response.ok ? response.json() : null).catch(() => null);
  const verified = comparisonProductUrl.safeParse(target?.url);
  if (!verified.success || new URL(verified.data).hostname !== new URL(item.url).hostname) {
    throw new HttpError(404, unavailable);
  }
  await repairSavedProductLink(userId, itemId, item.url, verified.data);
  return verified.data;
}

async function lookup(config: NonNullable<ReturnType<typeof settings>>, userId: string, input: ComparisonInput,
  item: Item, signal: AbortSignal | undefined, streaming: boolean, offersOnly: boolean) {
  const db = await database();
  const limit = Number(process.env.CARTFOLIO_COMPARE_DAILY_LIMIT ?? "100");
  const dailyCap = Number.isSafeInteger(limit) && limit > 0 ? limit : 100;
  await db.transaction(async tx => {
    await tx.query("delete from cartfolio.rate_buckets where expires_at < now()");
    const perMinute = Number(process.env.CARTFOLIO_COMPARE_MINUTE_LIMIT ?? "8");
    await rateLimit(tx, "compare-account-minute", userId, Number.isSafeInteger(perMinute) && perMinute > 0 ? perMinute : 8, 60_000);
    await rateLimit(tx, "compare-day", "global", dailyCap, 86_400_000);
  });
  try {
    const response = await fetch(config.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: streaming ? "application/x-ndjson" : "application/json",
        ...(offersOnly ? { "X-Cartfolio-Results": "offers-only" } : {}),
        Authorization: "Bearer " + config.token },
      body: JSON.stringify({ store: input.store, name: item.name, variant: item.variant, url: item.url,
        ...(streaming ? { mode: input.mode ?? "exact", ...(input.query ? { query: input.query } : {}),
          ...(input.fresh ? { fresh: true } : {}) } : {}) }),
      // The live agent streams for up to ~90 s while it opens store pages; the JSON path stays short.
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(streaming ? 105_000 : 25_000)])
        : AbortSignal.timeout(25_000),
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) {
      const payload = response.status === 503 ? await response.json().catch(() => null) : null;
      if (typeof payload?.detail === "string" && payload.detail.length < 180) throw new HttpError(503, payload.detail);
      throw new Error("Agent unavailable");
    }
    if (streaming && response.body && response.headers.get("content-type")?.includes("application/x-ndjson")) {
      return new Response(response.body, {
        headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform" },
      });
    }
    return comparisonResult.parse(await response.json());
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, "Price check unavailable. Try again in a moment.");
  }
}

