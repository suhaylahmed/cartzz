import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { myntraBagKey, type Item, type Observation } from "../lib/cart";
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
