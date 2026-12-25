import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { storeLogo } from "../lib/cart.ts";
import { formatSample, regionCurrency, sampleItems, samplePrice, sampleTotal, worldStore, worldStores } from "../app/ui/showcase.ts";

test("landing samples use bundled photos and logos", () => {
  for (const item of sampleItems) {
    assert(existsSync(`public/products/${item.photo}.webp`), item.photo);
    assert(worldStore(item.store), item.store);
  }
  for (const store of worldStores) assert(existsSync("public" + storeLogo(store.id)), store.name);
});

test("landing prices follow the visitor's region", () => {
  for (const [zone, currency] of [["Asia/Kolkata", "INR"], ["Asia/Calcutta", "INR"], ["Europe/London", "GBP"], ["Europe/Paris", "EUR"],
    ["America/New_York", "USD"], ["America/Toronto", "CAD"], ["Australia/Sydney", "AUD"], ["Asia/Dubai", "AED"], ["Africa/Lagos", "USD"], ["UTC", "USD"]])
    assert.equal(regionCurrency(zone), currency, zone);
  assert.equal(formatSample(samplePrice(129, "INR"), "INR"), "₹10,999");
  assert.equal(formatSample(samplePrice(129, "USD"), "USD"), "$129");
  assert.equal(sampleTotal(sampleItems, "USD"), 574);
});
