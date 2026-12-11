import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { type SavedOffer, saveInput } from "../lib/saved";
import { dashboard, deleteList, disconnect, removeSaved, repairSavedProductLink, savedProduct, saveOffer } from "../server/repository";

process.env.CARTFOLIO_DEMO = "1";
process.env.CARTFOLIO_FIXTURES = "1";

const offer: SavedOffer = {
  title: "Samsung Galaxy S25 5G (Navy, 256 GB)", store: "Croma", url: "https://www.croma.com/samsung-galaxy-s25/p/309115",
  imageUrl: "https://media.croma.com/s25.png", pricePaise: 7_699_900, mrpPaise: 8_099_900, condition: "new",
  variant: "Navy, 256 GB", location: null, deliveryText: null, delivery: null,
  checkedAt: new Date().toISOString(), mode: "exact", foundFor: "Samsung Galaxy S25 5G Snapdragon", foundIn: "flipkart",
};

test("keeps saved lists per account, refreshes re-saved items, and erases them with cart data", async () => {
  const owner = randomUUID();
  const stranger = randomUUID();
  const { list, itemId } = await saveOffer(owner, { newList: "Phone options", offer });
  // The same name (any case) reuses the list; the same URL refreshes the snapshot instead of duplicating it.
  const again = await saveOffer(owner, { newList: "phone OPTIONS", offer: { ...offer, pricePaise: 7_499_900 } });
  assert.equal(again.list.id, list.id);
  assert.equal(again.itemId, itemId);
  await saveOffer(owner, { listId: list.id, offer: { ...offer, url: "https://www.olx.in/item/s25-iid-1861084718",
    store: "OLX India", condition: "used", location: "Janakpuri, Delhi", mode: "used" } });

  let saved = (await dashboard(owner)).saved;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].items.length, 2);
  assert.equal(saved[0].items.find(entry => entry.store === "Croma")?.pricePaise, 7_499_900);
  assert.equal((await dashboard(stranger)).saved.length, 0);

  // Another account can't add to, remove from, or delete someone else's list.
  await assert.rejects(saveOffer(stranger, { listId: list.id, offer }), /no longer exists/);
  await removeSaved(stranger, itemId);
  await deleteList(stranger, list.id);
  assert.equal((await dashboard(owner)).saved[0].items.length, 2);

  await removeSaved(owner, itemId);
  saved = (await dashboard(owner)).saved;
  assert.deepEqual(saved[0].items.map(entry => entry.store), ["OLX India"]);

  await disconnect(owner, true);
  assert.equal((await dashboard(owner)).saved.length, 0);
});

test("deletes a list with its items", async () => {
  const owner = randomUUID();
  const { list } = await saveOffer(owner, { newList: "Gifts", offer });
  await deleteList(owner, list.id);
  assert.equal((await dashboard(owner)).saved.length, 0);
});

test("rejects saved items without an HTTPS store link or with invalid fields", () => {
  assert.equal(saveInput.safeParse({ newList: "Phones", offer }).success, true);
  assert.equal(saveInput.safeParse({ newList: "Phones", offer: { ...offer, url: "http://shop.example/p" } }).success, false);
  assert.equal(saveInput.safeParse({ newList: "Phones", offer: { ...offer, url: "https://shop.example/shop/?orderby=rating" } }).success, false);
  for (const url of ["https://shop.example/store/product/R102", "https://shop.example/collections/tees/products/T54",
    "https://classifieds.example/item/used-phone-iid-123456789"]) {
    assert.equal(saveInput.safeParse({ newList: "Products", offer: { ...offer, url } }).success, true);
  }
  assert.equal(saveInput.safeParse({ newList: "Phones", offer: { ...offer, url: offer.url + "?add-to-cart=9" } }).success, false);
  assert.equal(saveInput.safeParse({ newList: "", offer }).success, false);
  assert.equal(saveInput.safeParse({ newList: "x".repeat(61), offer }).success, false);
  assert.equal(saveInput.safeParse({ newList: "Phones", offer: { ...offer, pricePaise: 0 } }).success, false);
  assert.equal(saveInput.safeParse({ listId: "not-a-uuid", offer }).success, false);
});

test("repairs an older saved catalog link without changing its price or sharing it with another account", async () => {
  const owner = randomUUID();
  const catalog = "https://www.croma.com/shop/?orderby=rating";
  const saved = await saveOffer(owner, { newList: "Phones", offer: { ...offer, url: catalog } });
  await assert.rejects(savedProduct(randomUUID(), saved.itemId), /no longer exists/);
  await repairSavedProductLink(owner, saved.itemId, catalog, offer.url);
  assert.deepEqual(await savedProduct(owner, saved.itemId), offer);
  const resaved = await saveOffer(owner, { listId: saved.list.id, offer });
  assert.equal(resaved.itemId, saved.itemId);
});
