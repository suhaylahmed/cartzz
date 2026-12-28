import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { type Cart, type CartStore, type Change, type History, type HistoryPage, type HistoryScope, type Item, type Observation, type StoreId,
  amazonStoreIds, cartPrintsDelivery, coreStoreIds, deliveryProductIdentity, isAmazonStore, isWebStore, myntraBagKey, productImageUrl, productUrl, reconcile, storeCurrency, storeIds } from "../lib/cart";
import { allWebStorefronts, catalogStoreId, cleanStoreName, defaultWebStores, maxWebStores, retailerRegions, webDomain,
  type RegionalRetailer } from "../lib/web-stores";
import type { z } from "zod";
import { type SavedList, type SavedOffer, saveInput, savedLimits } from "../lib/saved";
import { appOrigin, database, demoMode, fixtureMode, localDataMode, type Query } from "./db";

type CartRow = Omit<Cart, "available" | "syncedAt"> & {
  synced_at: Date | string | null; last_sequence: string | number; last_document: string | number;
};
type Device = { id: string; user_id: string; created_at: Date | string };
type Flag = { store: CartStore | "web"; live_enabled: boolean };
const defaultCartStores = [...storeIds, ...defaultWebStores];
/**
 * Storefronts that version 0.7.13, the first on the Chrome Web Store, doesn't know. It would list each country as a
 * separate paused row, so they turn on by default only for an extension that sends its version, as later ones do.
 */
const laterStorefronts = new Set([...retailerRegions("adidas"), ...retailerRegions("sephora")]
  .filter(entry => !["adidas.com", "adidas.ca", "adidas.co.uk"].includes(entry.domain)).map(catalogStoreId));
const defaultStorefronts = (listsAll: boolean) =>
  listsAll ? allWebStorefronts : allWebStorefronts.filter(entry => !laterStorefronts.has(catalogStoreId(entry)));
/** A web store needs both its own flag and the global 'web' switch. */
function available(flag?: Flag, web?: Flag) {
  if (demoMode() || localDataMode()) return true;
  return !!flag?.live_enabled && (!isWebStore(flag.store) || !!web?.live_enabled);
}

async function storeFlags(db: Query, store: CartStore) {
  const { rows } = await db.query<Flag>(
    "select * from cartfolio.store_flags where store = $1 or store = 'web' order by store for share", [store]);
  return available(rows.find(row => row.store === store), rows.find(row => row.store === "web"));
}
export class HttpError extends Error {
  constructor(public status: number, message: string, public retryAfter?: number) { super(message); }
}

export const digest = (text: string) => createHash("sha256").update(text).digest("hex");

async function accountLock(db: Query, user: string) {
  await db.query("insert into cartfolio.accounts values ($1) on conflict do nothing", [user]);
  await db.query("select id from cartfolio.accounts where id = $1 for update", [user]);
}

export async function activeDevice(db: Query, token: string) {
  const { rows: [device] } = await db.query<Device>(
    "select id, user_id, created_at from cartfolio.devices where digest = $1", [digest(token)]
  );
  if (!device) throw new HttpError(401, "Pair this Chrome profile to continue.");
  return device;
}

function publicCart(store: CartStore, available: boolean, row?: CartRow): Cart {
  return {
    store, available, enabled: row?.enabled ?? false, revision: row?.revision ?? 0,
    baseline: row?.baseline ?? false, attention: row?.attention ?? false,
    syncedAt: row?.synced_at ? new Date(row.synced_at).toISOString() : null, items: row?.items ?? [],
    wishlisted: row?.wishlisted ?? []
  };
}

async function readCarts(db: Query, user: string, listsAll = false) {
  const [{ rows: flags }, { rows }] = await Promise.all([
    db.query<Flag>("select * from cartfolio.store_flags"),
    db.query<CartRow>("select * from cartfolio.carts where user_id = $1", [user])
  ]);
  const web = flags.find(flag => flag.store === "web");
  const byStore = new Map(rows.map(row => [row.store, row]));
  const byFlag = new Map(flags.map(flag => [flag.store, flag]));
  const known = (fixtureMode() ? coreStoreIds : storeIds).map(store => publicCart(store, available(byFlag.get(store)), byStore.get(store)));
  const webCarts = rows.filter(row => isWebStore(row.store)).map(row =>
    publicCart(row.store, available(byFlag.get(row.store), web), row));
  const defaultsPending = known.some(cart => cart.available && !byStore.has(cart.store)) ||
    (!fixtureMode() && (demoMode() || localDataMode() || web?.live_enabled) && defaultStorefronts(listsAll).map(catalogStoreId).some(store =>
      !byStore.has(store) && byFlag.get(store)?.live_enabled !== false));
  return { carts: [...known, ...webCarts], defaultsPending: !!defaultsPending, webAvailable: available({ store: "web", live_enabled: !!web?.live_enabled }) };
}

async function ensureDefaultStores(db: Query, user: string, listsAll: boolean) {
  const local = demoMode() || localDataMode();
  const { rows: [web] } = await db.query<Flag>("select * from cartfolio.store_flags where store = 'web' for share");
  const catalog = !fixtureMode() && (local || web?.live_enabled) ? defaultStorefronts(listsAll) : [];
  const ids = catalog.map(catalogStoreId);
  if (ids.length) {
    await db.query("insert into cartfolio.store_flags(store, live_enabled) select unnest($1::text[]), true on conflict do nothing", [ids]);
    await db.query("insert into cartfolio.web_stores(store, name) select * from unnest($1::text[], $2::text[]) on conflict do nothing",
      [ids, catalog.map(entry => entry.name)]);
  }
  await db.query(
    "insert into cartfolio.carts(user_id, store, enabled, revision) " +
    "select $1, store, true, 1 from cartfolio.store_flags where store = any($2::text[]) and (live_enabled or $3) " +
    "on conflict (user_id, store) do nothing", [user, [...(fixtureMode() ? coreStoreIds : storeIds), ...ids], local]);
}

export async function rateLimit(db: Query, scope: string, source: string, limit: number, windowMs = 300_000) {
  const bucket = Math.floor(Date.now() / windowMs);
  const key = digest(scope + ":" + source) + ":" + bucket;
  const { rows: [row] } = await db.query<{ attempts: number }>(
    "insert into cartfolio.rate_buckets(key, attempts, expires_at) values ($1, 1, $2) " +
    "on conflict(key) do update set attempts = cartfolio.rate_buckets.attempts + 1 returning attempts",
    [key, new Date((bucket + 1) * windowMs + 300_000).toISOString()]
  );
  if (row.attempts > limit) throw new HttpError(429, "Too many attempts.",
    Math.max(1, Math.ceil(((bucket + 1) * windowMs - Date.now()) / 1000)));
}

export async function startPairing(tokenDigest: string, codeDigest: string, source: string) {
  const db = await database();
  await rateLimit(db, "start", source, 20);
  await db.query("delete from cartfolio.pairings where expires_at < now()");
  await db.query("delete from cartfolio.rate_buckets where expires_at < now()");
  const id = randomUUID();
  const { rows: [row] } = await db.query<{ expires_at: Date }>(
    "insert into cartfolio.pairings values ($1, $2, $3, now() + interval '10 minutes') returning expires_at",
    [id, tokenDigest, codeDigest]
  );
  return { id, expiresAt: new Date(row.expires_at).toISOString() };
}

export async function approvePairing(user: string, id: string, code: string) {
  const db = await database();
  await rateLimit(db, "approve", user, 15);
  await db.transaction(async db => {
    await accountLock(db, user);
    const { rows: [request] } = await db.query<{ token_digest: string; code_digest: string }>(
      "select token_digest, code_digest from cartfolio.pairings where id = $1 and expires_at > now() for update", [id]
    );
    if (!request || !timingSafeEqual(Buffer.from(request.code_digest), Buffer.from(digest(code)))) {
      throw new HttpError(400, "This pairing code is incorrect or has expired.");
    }
    await db.query("delete from cartfolio.pairings where id = $1", [id]);
    await db.query("delete from cartfolio.devices where user_id = $1", [user]);
    await db.query("insert into cartfolio.devices(id, user_id, digest) values ($1, $2, $3)",
      [id, user, request.token_digest]);
    await db.query("update cartfolio.carts set enabled = enabled and store = any($2::text[]), revision = revision + 1, baseline = false, " +
      "attention = synced_at is not null, last_sequence = 0, last_document = 0 where user_id = $1", [user, defaultCartStores]);
    // The dashboard approves the pairing, so the extension's version is unknown here. It asks for the rest itself.
    await ensureDefaultStores(db, user, false);
  });
}

async function restoreFlipkartLinks(db: Query, user: string, items: Item[]) {
  const missing = items.filter(item => !item.url);
  if (!missing.length) return;
  const keys = [...new Set(missing.map(item => item.key))];
  const { rows } = await db.query<{ key: string; url: string }>(
    "select distinct on (change->'item'->>'key') change->'item'->>'key' as key, " +
    "change->'item'->>'url' as url from cartfolio.history where user_id = $1 and store = 'flipkart' " +
    "and change->'item'->>'key' = any($2::text[]) and change->'item'->>'url' is not null " +
    "order by change->'item'->>'key', id desc", [user, keys]
  );
  const links = new Map(rows.map(row => [row.key, productUrl(row.url, "flipkart")]));
  for (const item of missing) item.url = links.get(item.key) ?? null;
}

export async function dashboard(user: string) {
  const db = await database();
  // Independent reads: no transaction round trips on the dashboard's hot path.
  const [{ rows: [device] }, { carts }, saved] = await Promise.all([
    db.query<Pick<Device, "created_at">>("select created_at from cartfolio.devices where user_id = $1", [user]),
    readCarts(db, user),
    readSaved(db, user)
  ]);
  await restoreFlipkartLinks(db, user, carts.find(cart => cart.store === "flipkart")?.items ?? []);
  return { device: device ? { pairedAt: device.created_at } : null,
    carts: device ? carts : carts.map(cart => ({ ...cart, enabled: false })), saved, demo: demoMode() };
}

export async function deviceState(token: string, listsAll = false) {
  const db = await database();
  const device = await activeDevice(db, token);
  const { carts, defaultsPending, webAvailable } = await readCarts(db, device.user_id, listsAll);
  const { rows: [{ sequence }] } = await db.query<{ sequence: string | number }>(
    "select coalesce(max(last_sequence), 0) as sequence from cartfolio.carts where user_id = $1", [device.user_id]);
  return { defaultsPending, webAvailable, sequence: Number(sequence), carts: carts.map(({ store, enabled, available, revision, baseline, attention, items, wishlisted }) =>
    // The extension sends a product page's delivery date only for products already in the cart.
    ({ store, enabled, available, revision, baseline, attention,
      products: [...new Set([...items, ...wishlisted].map(item => deliveryProductIdentity(item.url, store, item.variant)).filter(id => id !== null))] })) };
}

export async function enableDefaultStores(token: string, listsAll = false) {
  const db = await database();
  const { user_id: user } = await activeDevice(db, token);
  await db.transaction(async tx => {
    await accountLock(tx, user);
    await activeDevice(tx, token);
    await ensureDefaultStores(tx, user, listsAll);
  });
  return deviceState(token, listsAll);
}

export async function setRetailerConsent(token: string, retailer: RegionalRetailer, enabled: boolean) {
  const db = await database();
  const { user_id: user } = await activeDevice(db, token);
  await db.transaction(async tx => {
    await accountLock(tx, user);
    await activeDevice(tx, token);
    const ids = retailerRegions(retailer).map(catalogStoreId);
    const { rows } = await tx.query<Flag>(
      "select * from cartfolio.store_flags where store = any($1::text[]) or store = 'web' order by store for share", [ids]);
    const web = rows.find(row => row.store === "web");
    const regions = rows.filter(row => row.store !== "web");
    if (!regions.length || (enabled && !regions.some(region => available(region, web)))) {
      throw new HttpError(409, "This retailer is unavailable.");
    }
    await tx.query("insert into cartfolio.carts(user_id, store, enabled, revision) " +
      "select $1, unnest($2::text[]), $3, 1 on conflict (user_id, store) do update " +
      "set enabled = excluded.enabled, revision = cartfolio.carts.revision + 1, attention = cartfolio.carts.synced_at is not null " +
      "where cartfolio.carts.enabled <> excluded.enabled", [user, regions.map(region => region.store), enabled]);
  });
  return deviceState(token);
}

export async function setConsent(store: CartStore, enabled: boolean, identity: { token: string } | { user: string }, name?: string) {
  const db = await database();
  const user = "user" in identity ? identity.user : (await activeDevice(db, identity.token)).user_id;
  return db.transaction(async db => {
    await accountLock(db, user);
    if ("token" in identity) await activeDevice(db, identity.token);
    if (enabled && isWebStore(store)) {
      if (!defaultWebStores.includes(store)) {
        const { rows: [{ count }] } = await db.query<{ count: string }>(
          "select count(*) from cartfolio.carts where user_id = $1 and store like 'web:%' and store <> $2 and not (store = any($3::text[]))",
          [user, store, defaultWebStores]);
        if (Number(count) >= maxWebStores) throw new HttpError(409, `You can track up to ${maxWebStores} other stores.`);
      }
      // A web store's own flag starts on; the global 'web' switch still governs all of them.
      await db.query("insert into cartfolio.store_flags(store, live_enabled) values ($1, true) on conflict do nothing", [store]);
      await db.query("insert into cartfolio.web_stores(store, name) values ($1, $2) on conflict (store) do nothing",
        [store, cleanStoreName(name, webDomain(store))]);
    }
    if (enabled && !await storeFlags(db, store)) throw new HttpError(409, "This store is unavailable.");
    await db.query("insert into cartfolio.carts(user_id, store, enabled, revision) values ($1, $2, $3, 1) " +
      "on conflict (user_id, store) do update set enabled = excluded.enabled, revision = cartfolio.carts.revision + 1, " +
      "attention = cartfolio.carts.synced_at is not null " +
      "where cartfolio.carts.enabled <> excluded.enabled", [user, store, enabled]);
    const { rows: [row] } = await db.query<CartRow>("select * from cartfolio.carts where user_id = $1 and store = $2", [user, store]);
    return { enabled: row.enabled, revision: row.revision };
  });
}

export async function applyObservation(token: string, observation: Observation) {
  const db = await database();
  const { user_id: user } = await activeDevice(db, token);
  const { store, sequence, revision, documentStartedAt, capturedAt } = observation;
  return db.transaction(async db => {
    await accountLock(db, user);
    await activeDevice(db, token);
    const live = await storeFlags(db, store);
    const { rows: [row] } = await db.query<CartRow>("select * from cartfolio.carts where user_id = $1 and store = $2", [user, store]);
    if (!live || !row?.enabled || revision !== row.revision) {
      return { status: "paused" as const };
    }
    // Uploads are sent one at a time, so a repeat carries the last number again. A lower number with newer details means
    // the browser restored an older copy of the extension's storage, and everything it sent would be ignored for good.
    const last = Number(row.last_sequence);
    const restored = sequence < last && Date.parse(capturedAt) > (row.synced_at ? new Date(row.synced_at).getTime() : 0);
    if (sequence <= last && !restored) return { status: "duplicate" as const };
    if (observation.kind === "wishlist") {
      const url = productUrl(observation.item.url, "myntra");
      const style = url?.match(/\/(\d+)\/buy\/?$/)?.[1];
      if (!style || !url) throw new HttpError(400, "A Myntra product link is required.");
      const key = "style:" + style;
      const items = (row.wishlisted ?? []).filter(item => item.key !== key);
      if (observation.saved) items.unshift({
        ...observation.item, key, url, quantity: 1, variant: null, delivery: null,
        imageUrl: productImageUrl(observation.item.imageUrl, "myntra")
      });
      await db.query("update cartfolio.carts set wishlisted = $3, last_sequence = $4 where user_id = $1 and store = $2",
        [user, store, JSON.stringify(items), sequence]);
      return { status: "applied" as const };
    }
    const day = new Intl.DateTimeFormat("en-CA", {
      // The earliest calendar day anywhere, so an estimate for today is kept wherever the shopper is.
      timeZone: "Etc/GMT+12", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(new Date());
    // A date printed in the cart wins over one from the product page. Between two product-page dates, the newer wins.
    const printed = (line: Item) => !!line.delivery && line.delivery.to >= day && !line.deliveryEstimated;
    if (observation.kind === "delivery") {
      let matched = false;
      const dated = (items: Item[]) => {
        const matches = items.filter(item => deliveryProductIdentity(item.url, store, item.variant) === observation.product);
        const [line] = matches;
        if (matches.length !== 1 || printed(line)) return items;
        matched = true;
        return items.map(item => item === line ? { ...item, delivery: observation.delivery, deliveryEstimated: true as const } : item);
      };
      const items = dated(row.items), wishlisted = dated(row.wishlisted ?? []);
      if (!matched) return { status: "stale" as const };
      // The cart itself was not read, so its sync time, history and confirmation stay as they are.
      await db.query("update cartfolio.carts set items = $3, wishlisted = $4, last_sequence = $5 where user_id = $1 and store = $2",
        [user, store, JSON.stringify(items), row.wishlisted ? JSON.stringify(wishlisted) : null, sequence]);
      return { status: "applied" as const };
    }
    if (documentStartedAt < Number(row.last_document)) return { status: "stale" as const };
    const reconnecting = row.synced_at && !row.baseline && Number(row.last_document) === 0;
    const presence = observation.kind === "bag-presence" || observation.kind === "amazon-presence";
    if (observation.kind === "attention" || ((observation.kind === "add" || presence) && reconnecting)) {
      await db.query("update cartfolio.carts set attention = true, last_sequence = $3 where user_id = $1 and store = $2",
        [user, store, sequence]);
      if (observation.kind === "attention") console.info(JSON.stringify({ event: "cart_confirmation_needed", store }));
      return { status: "attention" as const };
    }
    const currency = storeCurrency(store);
    const validDates = (items: Item[]) => new Map(items.filter(item => item.delivery && item.delivery.to >= day)
      .map(item => [item.key, item]));
    const cartDates = validDates(row.items);
    const savedDates = validDates(row.wishlisted ?? []);
    const printedDate = (line: Item | undefined) => line && printed(line) ? line.delivery : null;
    const estimated = new Set((observation.kind === "snapshot" ? [...observation.items, ...observation.saved ?? []] : [observation.item])
      .filter(line => line.deliveryEstimated).map(line => line.key));
    /** Keeps the note that a stored date came from the product page, for as long as that date stays. */
    const noted = (line: Item, dates = cartDates): Item => {
      const previous = dates.get(line.key);
      const { delivery } = line;
      const fromPage = delivery && (estimated.has(line.key) ? !printedDate(previous) : previous?.deliveryEstimated &&
        previous.delivery?.from === delivery.from && previous.delivery.to === delivery.to);
      return fromPage ? { ...line, deliveryEstimated: true } : line;
    };
    // Amazon's overseas stores show prices in the shopper's own currency when they browse from abroad (an Indian
    // shopper on Amazon UK sees INR), so a line that states its currency keeps it.
    // Temu has one cart for all its regions.
    const ownCurrency = isWebStore(store) || store === "temu" || (isAmazonStore(store) && store !== "amazon");
    const clean = ({ deliveryEstimated, ...line }: Item, dates = cartDates) => ownCurrency ? {
      // A web store states each line's currency, which can differ by region (for example noon in AED or SAR).
      ...line, url: productUrl(line.url, store), imageUrl: productImageUrl(line.imageUrl, store),
      priceCurrency: line.priceCurrency ?? currency,
      delivery: (deliveryEstimated && printedDate(dates.get(line.key))) || line.delivery
    } : {
      ...line, url: productUrl(line.url, store, fixtureMode() ? appOrigin() : undefined),
      imageUrl: productImageUrl(line.imageUrl, store),
      pricePaise: (line.priceCurrency ?? "INR") === currency ? line.pricePaise : null,
      priceCurrency: currency === "INR" ? undefined : currency,
      delivery: (deliveryEstimated && printedDate(dates.get(line.key))) || line.delivery
    };
    const reading = observation.kind === "snapshot" ? { kind: "snapshot" as const, items: observation.items.map(line => clean(line)),
      confirmedAddedKey: isWebStore(store) && !reconnecting ? observation.confirmedAddedKey : undefined }
      : { kind: "add" as const, item: clean(observation.item) };
    if (observation.kind === "bag-presence" && reading.kind === "add") {
      const style = reading.item.url?.match(/\/(\d+)\/buy\/?$/)?.[1];
      const size = reading.item.variant?.match(/^Size (.+)$/)?.[1];
      if (myntraBagKey(style, size) !== reading.item.key) throw new HttpError(400, "A matching Myntra product and size are required.");
    }
    if (observation.kind === "amazon-presence" && reading.kind === "add" &&
        reading.item.url?.match(/\/dp\/([A-Z0-9]{10})$/)?.[1] !== reading.item.key) {
      throw new HttpError(400, "A matching Amazon product link is required.");
    }
    if (presence && reading.kind === "add") {
      const previous = row.items.find(item => item.key === reading.item.key);
      // A storefront confirmation establishes presence. A complete cart read establishes total quantity.
      reading.item.quantity = previous?.quantity ?? 1;
      reading.item.pricePaise = previous?.pricePaise ?? reading.item.pricePaise;
    }
    const next = reconcile(row.items, row.baseline, reading, cartPrintsDelivery(store) ? undefined : day);
    const time = new Date(Math.min(Date.parse(capturedAt), Date.now())).toISOString();
    await db.query("update cartfolio.carts set baseline = $3, attention = $4, synced_at = $5, items = $6, " +
      "last_sequence = $7, last_document = $8, wishlisted = coalesce($9::jsonb, wishlisted) where user_id = $1 and store = $2",
    [user, store, next.baseline, presence || (observation.kind === "add" && (row.attention || !next.baseline)), time,
      JSON.stringify(next.items.map(line => noted(line))), sequence, documentStartedAt,
    observation.kind === "snapshot" && observation.saved ? JSON.stringify(observation.saved.map(line => clean(line, savedDates))
        .map(item => noted({ ...item, delivery: item.delivery ?? savedDates.get(item.key)?.delivery ?? null }, savedDates))) : null]);
    if (next.changes.length) {
      await db.query("insert into cartfolio.history(user_id, store, observed_at, change) " +
        "select $1, $2, $3, value from jsonb_array_elements($4::jsonb)",
      [user, store, time, JSON.stringify(next.changes)]);
    }
    if (process.env.CARTFOLIO_DEMO === "1" && reading.kind === "snapshot" &&
        (!row.baseline || row.attention || next.changes.length)) {
      console.info(JSON.stringify({ event: "cart_snapshot_applied", store, lines: next.items.length }));
    }
    return { status: "applied" as const };
  });
}

export async function history(user: string, scope: HistoryScope, before?: string): Promise<HistoryPage> {
  const db = await database();
  const sources = scope === "amazon" ? [...amazonStoreIds] : [scope];
  const scopeFilter = scope === "all" ? "" : " and store = any($3::text[])";
  const { rows } = await db.query<{ id: string; store: CartStore; observed_at: Date | string; change: Change }>(
    "select id, store, observed_at, change from cartfolio.history where user_id = $1 " +
    "and ($2::bigint is null or id < $2::bigint)" + scopeFilter + " order by id desc limit 31",
    scope === "all" ? [user, before ?? null] : [user, before ?? null, sources]
  );
  const page: History[] = rows.slice(0, 30).map(row => ({
    id: String(row.id), store: row.store, observedAt: new Date(row.observed_at).toISOString(), ...row.change
  }));
  await restoreFlipkartLinks(db, user, page.filter(entry => entry.store === "flipkart").map(entry => entry.item));
  return { entries: page, next: rows.length > 30 ? page.at(-1)!.id : null };
}

type SavedRow = { list_id: string; name: string; created_at: Date | string;
  item_id: string | null; item: SavedOffer | null; saved_at: Date | string | null };

async function readSaved(db: Query, user: string): Promise<SavedList[]> {
  const { rows } = await db.query<SavedRow>(
    "select l.id as list_id, l.name, l.created_at, i.id as item_id, i.item, i.saved_at " +
    "from cartfolio.saved_lists l left join cartfolio.saved_items i on i.list_id = l.id " +
    "where l.user_id = $1 order by l.created_at, i.saved_at desc", [user]);
  const lists = new Map<string, SavedList>();
  for (const row of rows) {
    let list = lists.get(row.list_id);
    if (!list) {
      list = { id: row.list_id, name: row.name, createdAt: new Date(row.created_at).toISOString(), items: [] };
      lists.set(row.list_id, list);
    }
    if (row.item_id && row.item && row.saved_at) {
      list.items.push({ ...row.item, id: row.item_id, savedAt: new Date(row.saved_at).toISOString() });
    }
  }
  return [...lists.values()];
}

export async function saveOffer(user: string, input: z.infer<typeof saveInput>) {
  const db = await database();
  await rateLimit(db, "saved-write", user, 120, 60_000);
  return db.transaction(async db => {
    await accountLock(db, user);
    let list: { id: string; name: string } | undefined;
    if ("listId" in input) {
      ({ rows: [list] } = await db.query<{ id: string; name: string }>(
        "select id, name from cartfolio.saved_lists where id = $1 and user_id = $2", [input.listId, user]));
      if (!list) throw new HttpError(404, "That list no longer exists.");
    } else {
      ({ rows: [list] } = await db.query<{ id: string; name: string }>(
        "select id, name from cartfolio.saved_lists where user_id = $1 and lower(name) = lower($2)", [user, input.newList]));
      if (!list) {
        const { rows: [{ count }] } = await db.query<{ count: string }>(
          "select count(*) from cartfolio.saved_lists where user_id = $1", [user]);
        if (Number(count) >= savedLimits.lists) throw new HttpError(409, `You can keep up to ${savedLimits.lists} lists.`);
        ({ rows: [list] } = await db.query<{ id: string; name: string }>(
          "insert into cartfolio.saved_lists(id, user_id, name) values ($1, $2, $3) returning id, name",
          [randomUUID(), user, input.newList]));
      }
    }
    const { rows: [{ count }] } = await db.query<{ count: string }>(
      "select count(*) from cartfolio.saved_items where list_id = $1 and url <> $2", [list.id, input.offer.url]);
    if (Number(count) >= savedLimits.itemsPerList) {
      throw new HttpError(409, `A list can hold up to ${savedLimits.itemsPerList} items.`);
    }
    // Saving the same listing again refreshes its snapshot instead of adding a duplicate.
    const { rows: [saved] } = await db.query<{ id: string }>(
      "insert into cartfolio.saved_items(id, list_id, user_id, url, item) values ($1, $2, $3, $4, $5) " +
      "on conflict (list_id, url) do update set item = excluded.item, saved_at = now() returning id",
      [randomUUID(), list.id, user, input.offer.url, JSON.stringify(input.offer)]);
    return { list, itemId: saved.id };
  });
}

export async function savedProduct(user: string, itemId: string) {
  const db = await database();
  const { rows: [row] } = await db.query<{ item: SavedOffer }>(
    "select item from cartfolio.saved_items where id = $1 and user_id = $2", [itemId, user]);
  if (!row) throw new HttpError(404, "This saved product no longer exists.");
  return row.item;
}

export async function repairSavedProductLink(user: string, itemId: string, previous: string, url: string) {
  const db = await database();
  await db.transaction(async tx => {
    await accountLock(tx, user);
    await tx.query("update cartfolio.saved_items as item set url = $4, item = jsonb_set(item.item, '{url}', to_jsonb($4::text)) " +
      "where item.id = $1 and item.user_id = $2 and item.url = $3 and not exists (select 1 from cartfolio.saved_items " +
      "where list_id = item.list_id and url = $4)", [itemId, user, previous, url]);
  });
}

export async function removeSaved(user: string, itemId: string) {
  const db = await database();
  await db.query("delete from cartfolio.saved_items where id = $1 and user_id = $2", [itemId, user]);
}

export async function deleteList(user: string, listId: string) {
  const db = await database();
  await db.query("delete from cartfolio.saved_lists where id = $1 and user_id = $2", [listId, user]);
}

export async function disconnect(user: string, erase: boolean) {
  const db = await database();
  await db.transaction(async db => {
    await accountLock(db, user);
    await db.query("delete from cartfolio.devices where user_id = $1", [user]);
    if (erase) {
      await db.query("delete from cartfolio.saved_items where user_id = $1", [user]);
      await db.query("delete from cartfolio.saved_lists where user_id = $1", [user]);
      await db.query("delete from cartfolio.history where user_id = $1", [user]);
      await db.query("delete from cartfolio.carts where user_id = $1", [user]);
    } else {
      await db.query("update cartfolio.carts set enabled = enabled and store = any($2::text[]), revision = revision + 1, baseline = false, " +
        "attention = synced_at is not null where user_id = $1", [user, defaultCartStores]);
    }
  });
}
