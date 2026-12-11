import assert from "node:assert/strict";
import { test } from "node:test";
import type { LiveOffer } from "../lib/comparison";
import { byRating, landedPaise, rankDeals, unusuallyLow } from "../lib/deals";

function offer(id: string, rupees: number, changes: Partial<LiveOffer> = {}): LiveOffer {
  return {
    id, store: id, host: id + ".example", title: "Acme Phone X", url: `https://${id}.example/p/1`, imageUrl: null,
    pricePaise: rupees * 100, priceCurrency: "INR", mrpPaise: null, stock: "in_stock", delivery: null,
    deliveryText: null, via: "http", cartStore: false, checkedAt: "2026-11-29T10:00:00Z", condition: "new",
    variant: null, location: null, offerPricePaise: null, offerText: null, shippingPaise: null, shippingText: null,
    rating: null, seller: null,
    ...changes,
  };
}

test("ranks offers by what the shopper pays, including a stated delivery charge", () => {
  const withDelivery = offer("a", 999, { shippingPaise: 9_900 });
  const free = offer("b", 1_049, { shippingPaise: 0 });
  const unknown = offer("c", 1_059);
  assert.equal(landedPaise(withDelivery), 109_800);
  const { sorted, cheapest } = rankDeals([withDelivery, unknown, free], 105_000 * 100, "exact");
  assert.deepEqual(sorted.map(entry => entry.id), ["b", "c", "a"]);
  assert.equal(cheapest?.id, "b");
});

test("a far lower price than every other store is flagged and never called the cheapest", () => {
  const offers = [offer("fake", 19_999), offer("a", 74_999), offer("b", 77_999), offer("c", 79_999)];
  const { sorted, suspicious, cheapest } = rankDeals(offers, 79_999 * 100, "exact");
  assert.deepEqual([...suspicious], ["fake"]);
  assert.equal(cheapest?.id, "a");
  assert.deepEqual(sorted.map(entry => entry.id), ["a", "b", "c", "fake"]);
});

test("ordinary discounts, similar products and second-hand listings are not flagged", () => {
  assert.equal(unusuallyLow([offer("sale", 52_000), offer("a", 77_999), offer("b", 79_999)], 79_999 * 100, "exact").size, 0);
  const varied = [offer("cheap", 500), offer("a", 4_000), offer("b", 5_000)];
  assert.equal(unusuallyLow(varied, 4_500 * 100, "similar").size, 0);
  assert.equal(unusuallyLow(varied, 4_500 * 100, "used").size, 0);
});

test("with only the cart price to compare, only a very deep cut is flagged", () => {
  assert.equal(unusuallyLow([offer("a", 45_000)], 100_000 * 100, "exact").size, 0);
  assert.deepEqual([...unusuallyLow([offer("a", 35_000)], 100_000 * 100, "exact")], ["a"]);
  assert.equal(unusuallyLow([offer("a", 35_000)], null, "exact").size, 0);
});

test("out-of-stock offers are listed but not chosen as the cheapest", () => {
  const { cheapest } = rankDeals([offer("gone", 900, { stock: "out_of_stock" }), offer("a", 1_000)], null, "exact");
  assert.equal(cheapest?.id, "a");
});

test("top rated trusts ratings with many reviews over a few perfect ones, and puts unrated offers last", () => {
  const few = offer("few", 900, { rating: { value: 4.9, count: 3 } });
  const many = offer("many", 1_000, { rating: { value: 4.4, count: 10_000 } });
  const solid = offer("solid", 950, { rating: { value: 4.4, count: 10_000 } });
  const none = offer("none", 800);
  assert.deepEqual([few, none, many, solid].sort(byRating).map(entry => entry.id), ["solid", "many", "few", "none"]);
});
