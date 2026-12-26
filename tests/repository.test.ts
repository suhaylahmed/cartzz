import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { myntraBagKey, type Item, type Observation } from "../lib/cart";
import { cartTotals } from "../lib/money";
import { applyObservation, approvePairing, dashboard, deviceState, digest, disconnect, enableDefaultStores,
  history, setConsent, startPairing } from "../server/repository";
import { database } from "../server/db";

process.env.CARTFOLIO_DEMO = "1";
process.env.CARTFOLIO_FIXTURES = "1";

const item: Item = {
  key: "lime-01", name: "Weekend Shirt", variant: "Sage · M", quantity: 1, pricePaise: 149900,
  url: "https://www.myntra.com/shirts/brand/weekend-shirt/123456/buy?ref=something",
  delivery: { from: "2026-11-24", to: "2026-11-26" }
};
const firstToken = "a".repeat(64);
const secondToken = "b".repeat(64);
const code = "ABCDEF12";
const first = randomUUID();
const another = randomUUID();

test("recovers the recorded Flipkart link after a text-only cart re-add", async () => {
  const user = randomUUID();
  const token = digest(user);
  const pairing = await startPairing(digest(token), digest(code), "flipkart-link");
  await approvePairing(user, pairing.id, code);
  const { revision } = await setConsent("flipkart", true, { token });
  const url = "https://www.flipkart.com/test-phone/p/itm123?pid=CFBLUE0001";
  const line = { ...item, key: "CFBLUE0001", url };
  let sequence = 0;
  for (const items of [[], [line], [], [{ ...line, url: null }]]) {
    assert.equal((await applyObservation(token, { id: randomUUID(), store: "flipkart", kind: "snapshot", items,
      revision, sequence: ++sequence, documentStartedAt: Date.now(), capturedAt: new Date().toISOString() })).status, "applied");
  }
  assert.equal((await dashboard(user)).carts.find(cart => cart.store === "flipkart")?.items[0].url, url);
  assert.equal((await history(user, "flipkart")).entries[0].item.url, url);
  assert.equal((await history(user, "all")).entries[0].item.url, url);
});

test("paginates all retailers together and retains pauses and account isolation", async () => {
  const user = randomUUID();
  const token = digest(user);
  const pairing = await startPairing(digest(token), digest(code), "all-history");
  await approvePairing(user, pairing.id, code);
  const webStore = "web:aliexpress.com";
  await setConsent(webStore, true, { token });
  const db = await database();
  const stores = ["myntra", "amazon-ca", webStore];
  await db.query("insert into cartfolio.history(user_id, store, observed_at, change) " +
    "select $1, ($2::text[])[1 + n % 3], now(), $3::jsonb from generate_series(0, 34) n order by n",
  [user, stores, JSON.stringify({ kind: "added", item, previousQuantity: null })]);
  await setConsent(webStore, false, { token });
  await disconnect(user, false);

  const page = await history(user, "all");
  assert.equal(page.entries.length, 30);
  assert.equal(page.next, page.entries.at(-1)?.id);
  assert.deepEqual(page.entries.slice(0, 3).map(entry => entry.store), ["amazon-ca", "myntra", webStore]);
  const tail = await history(user, "all", page.next!);
  assert.equal(tail.entries.length, 5);
  assert.equal(tail.next, null);
  const ids = [...page.entries, ...tail.entries].map(entry => BigInt(entry.id));
  assert(ids.every((id, index) => !index || ids[index - 1] > id));
  assert.deepEqual((await history(user, "amazon")).entries.map(entry => entry.store), Array(12).fill("amazon-ca"));
  assert.equal((await history(randomUUID(), "all")).entries.length, 0);
});

test("activates missing defaults for paired profiles and preserves intentional pauses", async () => {
  const user = randomUUID();
  const token = digest(user);
  const pairing = await startPairing(digest(token), digest(code), "defaults-previous-profile");
  await approvePairing(user, pairing.id, code);
  assert.ok((await deviceState(token)).carts.every(cart => cart.enabled));
  const paused = await setConsent("nykaa", false, { token });
  // An older extension never initialized a store the shopper didn't manually enable.
  await (await database()).query("delete from cartfolio.carts where user_id = $1 and store = 'amazon'", [user]);
  assert.equal((await deviceState(token)).defaultsPending, true);
  const results = await enableDefaultStores(token);
  assert.equal(results.defaultsPending, false);
  assert.equal(results.carts.find(cart => cart.store === "amazon")?.enabled, true);
  assert.deepEqual(results.carts.find(cart => cart.store === "nykaa"),
    (await enableDefaultStores(token)).carts.find(cart => cart.store === "nykaa"));
  assert.equal(results.carts.find(cart => cart.store === "nykaa")?.revision, paused.revision);
  assert.equal(results.carts.find(cart => cart.store === "nykaa")?.enabled, false);
});

test("isolates shopping accounts, deduplicates updates, and revokes the capture profile", async () => {
  const pairing = await startPairing(digest(firstToken), digest(code), "test");
  await assert.rejects(approvePairing(first, pairing.id, "12345678"), /incorrect/);
  await approvePairing(first, pairing.id, code);
  await assert.rejects(approvePairing(another, pairing.id, code), /incorrect/);
  const consent = await setConsent("myntra", true, { token: firstToken });
  const frame = { store: "myntra" as const, revision: consent.revision,
    documentStartedAt: Date.now(), capturedAt: new Date().toISOString() };
  const add: Observation = { ...frame, id: randomUUID(), sequence: 1, kind: "add", item };
  assert.equal((await applyObservation(firstToken, add)).status, "applied");
  assert.equal((await applyObservation(firstToken, add)).status, "duplicate");
  const snapshot: Observation = { ...frame, id: randomUUID(), sequence: 2, kind: "snapshot", items: [item] };
  await applyObservation(firstToken, snapshot);
  await applyObservation(firstToken, { ...snapshot, id: randomUUID(), sequence: 3, items: [{ ...item, quantity: 2 }] });
  await applyObservation(firstToken, { ...snapshot, id: randomUUID(), sequence: 4, items: [{ ...item, quantity: 2, delivery: null }] });
  assert.equal((await history(first, "myntra")).entries.length, 2);
  assert.deepEqual((await history(first, "myntra")).entries[1].item.delivery, item.delivery);
  assert.equal((await dashboard(first)).carts[0].items[0].delivery, null);
  assert.equal((await dashboard(another)).carts[0].items.length, 0);
  assert.equal((await history(another, "myntra")).entries.length, 0);
  assert.equal((await applyObservation(firstToken, { ...snapshot, id: randomUUID(), sequence: 5,
    documentStartedAt: frame.documentStartedAt - 1, items: [] })).status, "stale");
  await applyObservation(firstToken, { ...snapshot, id: randomUUID(), sequence: 6, items: [] });
  assert.equal((await history(first, "myntra")).entries[0].kind, "removed");
  await setConsent("myntra", false, { user: first });
  assert.equal((await applyObservation(firstToken, { ...add, sequence: 7 })).status, "paused");
  const replacement = await startPairing(digest(secondToken), digest(code), "test");
  await approvePairing(first, replacement.id, code);
  await assert.rejects(deviceState(firstToken), /Pair this Chrome/);
  assert.equal((await dashboard(first)).carts[0].baseline, false);
  await disconnect(first, true);
  await assert.rejects(deviceState(secondToken), /Pair this Chrome/);
  assert.equal((await history(first, "myntra")).entries.length, 0);
});

test("keeps the last confirmed Myntra quantity and price until the next complete bag read", async () => {
  const user = randomUUID();
  const token = digest(user);
  const pairing = await startPairing(digest(token), digest(code), "myntra-presence");
  await approvePairing(user, pairing.id, code);
  const { revision } = await setConsent("myntra", true, { token });
  const key = myntraBagKey("123456", "M");
  assert(key);
  const line = { ...item, key, variant: "Size M", quantity: 3 };
  const frame = { store: "myntra" as const, revision, capturedAt: new Date().toISOString(), documentStartedAt: Date.now() };
  await applyObservation(token, { ...frame, id: randomUUID(), sequence: 1, kind: "snapshot", items: [line] });
  await applyObservation(token, { ...frame, id: randomUUID(), sequence: 2, kind: "bag-presence",
    documentStartedAt: frame.documentStartedAt + 1, item: { ...line, quantity: 1, pricePaise: 1, delivery: null } });
  const cart = (await dashboard(user)).carts.find(cart => cart.store === "myntra");
  assert.equal(cart?.items[0].quantity, 3);
  assert.equal(cart?.items[0].pricePaise, item.pricePaise);
  assert.deepEqual(cart?.items[0].delivery, item.delivery);
  assert.equal(cart?.attention, true);
  assert.equal((await applyObservation(token, { ...frame, id: randomUUID(), sequence: 3, kind: "snapshot", items: [] })).status, "stale");
  assert.equal((await history(user, "myntra")).entries.length, 0);
});

test("keeps each Temu region's own currency in the one Temu cart", async () => {
  const user = randomUUID();
  const token = digest(user);
  const pairing = await startPairing(digest(token), digest(code), "temu-regions");
  await approvePairing(user, pairing.id, code);
  const { revision } = await setConsent("temu", true, { token });
  const line: Item = { ...item, key: "606767459175942:109548241213606", variant: null, quantity: 1, pricePaise: 266, delivery: null,
    url: "https://www.temu.com/goods.html?goods_id=606767459175942&sku_id=109548241213606" };
  let sequence = 0;
  // The first reading is what an older extension saved for a Canadian cart.
  for (const [priceCurrency, pricePaise] of [["USD", 266], ["CAD", 266], ["KWD", 1250], ["JPY", 398], ["RON", 999]] as const) {
    await applyObservation(token, { id: randomUUID(), store: "temu", revision, sequence: ++sequence, documentStartedAt: 1_000_000 + sequence,
      capturedAt: new Date().toISOString(), kind: "snapshot", items: [{ ...line, priceCurrency, pricePaise }] });
    // These fixtures' dashboard lists only the core stores, so the saved cart is read directly.
    const { rows: [saved] } = await (await database()).query<{ items: Item[] }>("select items from cartfolio.carts where user_id = $1 and store = 'temu'", [user]);
    assert.deepEqual(saved.items.map(item => [item.pricePaise, item.priceCurrency]), [[pricePaise, priceCurrency]]);
    assert.deepEqual(cartTotals([{ store: "temu", items: saved.items }]).subtotal, [{ currency: priceCurrency, amount: pricePaise }]);
  }
  assert.equal((await history(user, "temu")).entries.length, 0);
});

test("adds a product page's delivery estimate to the matching cart line and keeps it", async () => {
  const user = randomUUID();
  const token = digest(user);
  const pairing = await startPairing(digest(token), digest(code), "product-estimate");
  await approvePairing(user, pairing.id, code);
  const { revision } = await setConsent("web:walmart.ca", true, { token });
  const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const line: Item = { ...item, key: "6000200123456", variant: null, priceCurrency: "CAD", url: "https://www.walmart.ca/en/ip/lamp/6000200123456", delivery: null };
  let sequence = 0;
  const frame = () => ({ id: randomUUID(), store: "web:walmart.ca" as const, revision, sequence: ++sequence,
    documentStartedAt: 1_000_000 + sequence, capturedAt: new Date().toISOString() });
  const cart = async () => (await dashboard(user)).carts.find(cart => cart.store === "web:walmart.ca")!;
  await applyObservation(token, { ...frame(), kind: "snapshot", items: [line] });
  const before = await cart();
  const products = (await deviceState(token)).carts.find(cart => cart.store === "web:walmart.ca")!.products;
  assert.equal(products.length, 1);
  const delivery = { from: day(5), to: day(9) };
  assert.equal((await applyObservation(token, { ...frame(), kind: "delivery", product: products[0], delivery })).status, "applied");
  assert.deepEqual((await cart()).items[0].delivery, delivery);
  assert.equal((await cart()).syncedAt, before.syncedAt);
  // The cart page itself prints no date, so its next reading must not erase the estimate.
  await applyObservation(token, { ...frame(), kind: "snapshot", items: [line] });
  assert.deepEqual((await cart()).items[0].delivery, delivery);
  assert.equal((await applyObservation(token, { ...frame(), kind: "delivery", product: "#999999999", delivery })).status, "stale");
  assert.equal((await history(user, "web:walmart.ca")).entries.length, 0);
});

test("dates a Desertcart line that has a size from its product page", async () => {
  const user = randomUUID();
  const token = digest(user);
  const pairing = await startPairing(digest(token), digest(code), "desertcart-size");
  await approvePairing(user, pairing.id, code);
  const store = "web:desertcart.com~ca" as const;
  const { revision } = await setConsent(store, true, { token });
  const line: Item = { ...item, key: "65402086", variant: "Size: 5 Count Pack Of 10", priceCurrency: "CAD", delivery: null,
    url: "https://canada.desertcart.com/products/65402086-kinder-happy-hippo-hazelnut-biscuit-bars-pack-of-10-x" };
  const other: Item = { ...line, key: "65402087", variant: "Size: 5 Count Pack Of 1", url: "https://canada.desertcart.com/products/65402087-kinder-happy-hippo" };
  let sequence = 0;
  const frame = () => ({ id: randomUUID(), store, revision, sequence: ++sequence,
    documentStartedAt: 1_000_000 + sequence, capturedAt: new Date().toISOString() });
  const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const delivery = { from: day(7), to: day(9) };
  await applyObservation(token, { ...frame(), kind: "snapshot", items: [line, other] });
  const { products } = (await deviceState(token)).carts.find(cart => cart.store === store)!;
  assert.deepEqual(products, ["#65402086", "#65402087"]);
  assert.equal((await applyObservation(token, { ...frame(), kind: "delivery", product: "#65402086", delivery })).status, "applied");
  // The cart prints no date, so reading it again keeps the one from the product page.
  await applyObservation(token, { ...frame(), kind: "snapshot", items: [line, other] });
  const cart = (await dashboard(user)).carts.find(cart => cart.store === store)!;
  assert.deepEqual(cart.items.map(line => line.delivery), [delivery, null]);
});

test("keeps saving after the browser restores an older copy of the extension's storage", async () => {
  const user = randomUUID();
  const token = digest(user);
  const pairing = await startPairing(digest(token), digest(code), "restored-storage");
  await approvePairing(user, pairing.id, code);
  const { revision } = await setConsent("amazon", true, { token });
  const line: Item = { ...item, key: "B0TESTSLIP", url: "https://www.amazon.in/dp/B0TESTSLIP", delivery: null };
  const now = Date.now();
  const frame = (sequence: number, offset: number) => ({ id: randomUUID(), store: "amazon" as const, revision, sequence,
    documentStartedAt: now + offset, capturedAt: new Date(now + offset).toISOString() });
  const day = (offset: number) => new Date(now + offset * 86400000).toISOString().slice(0, 10);
  const saved = async () => (await dashboard(user)).carts.find(cart => cart.store === "amazon")!.items;
  await applyObservation(token, { ...frame(107, -5000), kind: "snapshot", items: [line] });
  assert.equal((await deviceState(token)).sequence, 107);
  const delivery = (days: number) => ({ from: day(days), to: day(days) });
  const sent = { ...frame(88, -1000), kind: "delivery" as const, product: "#B0TESTSLIP", delivery: delivery(4) };
  assert.equal((await applyObservation(token, sent)).status, "applied");
  assert.deepEqual((await saved())[0].delivery, delivery(4));
  assert.equal((await applyObservation(token, sent)).status, "duplicate", "a repeat of the same upload");
  // A later look at the product page brings a newer estimate, also once the cart has been read in between.
  assert.equal((await applyObservation(token, { ...frame(89, -900), kind: "snapshot", items: [line] })).status, "applied");
  assert.equal((await applyObservation(token, { ...frame(90, -800), kind: "delivery", product: "#B0TESTSLIP", delivery: delivery(6) })).status, "applied");
  assert.deepEqual((await saved())[0].delivery, delivery(6));
  // Details older than the last cart reading are still a repeat.
  assert.equal((await applyObservation(token, { ...frame(12, -4000), kind: "snapshot", items: [] })).status, "duplicate");
  assert.equal((await saved()).length, 1);
});

test("preserves cart delivery dates and keeps product-page estimates on the selected variant", async () => {
  const user = randomUUID();
  const token = digest(user);
  const pairing = await startPairing(digest(token), digest(code), "product-estimate-variants");
  await approvePairing(user, pairing.id, code);
  const store = "web:walmart.ca" as const;
  const { revision } = await setConsent(store, true, { token });
  const page = "https://www.walmart.ca/en/ip/shirt/6000200123456";
  const cartDate = { from: "2027-01-15", to: "2027-01-16" };
  const productDate = { from: "2027-01-12", to: "2027-01-13" };
  const items = [
    { ...item, key: "small", url: page + "?variant=small", variant: "Small", delivery: null },
    { ...item, key: "medium", url: page + "?variant=medium", variant: "Medium", delivery: cartDate },
    { ...item, key: "large", url: page, variant: "Large", delivery: null },
  ];
  let sequence = 0;
  const frame = () => ({ id: randomUUID(), store, revision, sequence: ++sequence,
    documentStartedAt: Date.now(), capturedAt: new Date().toISOString() });
  await applyObservation(token, { ...frame(), kind: "snapshot", items });
  const { products } = (await deviceState(token)).carts.find(cart => cart.store === store)!;
  assert.deepEqual(products, ["#6000200123456?variant=small", "#6000200123456?variant=medium"]);
  assert.equal((await applyObservation(token, { ...frame(), kind: "delivery", product: "#6000200123456", delivery: productDate })).status, "stale");
  assert.equal((await applyObservation(token, { ...frame(), kind: "delivery", product: products[1], delivery: productDate })).status, "stale");
  assert.equal((await applyObservation(token, { ...frame(), kind: "delivery", product: products[0], delivery: productDate })).status, "applied");
  await applyObservation(token, { ...frame(), kind: "snapshot", items: items.map(line => line.key === "medium"
    ? { ...line, delivery: productDate, deliveryEstimated: true } : line) });
  const cart = (await dashboard(user)).carts.find(cart => cart.store === store)!;
  assert.deepEqual(cart.items.map(line => line.delivery), [productDate, cartDate, null]);
});
