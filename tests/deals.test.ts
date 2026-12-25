import assert from "node:assert/strict";
import { test } from "node:test";
import type { LiveOffer } from "../lib/comparison";
import { byRating, landedPaise, rankDeals, unusuallyLow } from "../lib/deals";

function offer(id: string, rupees: number, changes: Partial<LiveOffer> = {}): LiveOffer {
  return {
    id, match: "confirmed", store: id, host: id + ".example", title: "Acme Phone X", url: `https://${id}.example/p/1`, imageUrl: null,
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

test("eligibility excludes uncertain evidence and non-purchasable inventory across all recommendations", () => {
  const options = [
    offer("unknown", 810, { stock: "unknown" }), offer("not-new", 820, { condition: "unknown" }),
    offer("ambiguous", 830, { match: "needs_confirmation" }), offer("pre", 840, { stock: "preorder" }),
    offer("back", 850, { stock: "backorder" }), offer("old", 860, { match: undefined }),
    offer("missing", 870, { missing: ["size"] }), offer("used", 880, { condition: "used" }),
  ];
  const r = rankDeals(options, 1_000_00, "exact");
  assert.equal(r.cheapest, undefined);
  assert.equal(r.best, undefined);
  assert.deepEqual(r.recommended, []);
  assert.equal(rankDeals(options, null, "used").cheapest?.id, "used");
});

test("separates unknown delivery from a confirmed total and requires evidence for best overall", () => {
  const listed = offer("listed", 900);
  const shipped = offer("shipped", 925, { shippingPaise: 1000, seller: "A shop" });
  const r = rankDeals([listed, shipped], 100_000, "exact");
  assert.equal(r.listed, listed);
  assert.equal(r.total, shipped);
  assert.equal(r.cheapest, shipped);
  assert.equal(r.best, undefined);
  const vetted = { ...shipped, verification: "Vetted retailer" as const, evidenceUrl: "https://shop.example/about" };
  assert.equal(rankDeals([vetted], null, "exact").best, vetted);
  assert.equal(rankDeals([listed], null, "exact").total, undefined);
});

test("similar ranks fit ahead of sticker price and diversifies the first five", () => {
  const matches = ["A", "B", "C", "D", "E", "F"].map((id, i) => offer(id, 1000 + i, {
    family: i < 3 ? "family" : id, coverage: 1, functional: 1
  }));
  const unrelated = offer("low", 50, { coverage: 0, functional: 0.6 });
  const r = rankDeals([unrelated, ...matches], 110_000, "similar");
  assert.equal(r.best?.id, "A");
  assert.equal(r.recommended.slice(0, 5).filter(o => o.family === "family").length, 2);
  assert.equal(r.recommended.length, 7);
});

test("an unstated condition counts as new only when the agent found no sign of second-hand stock", () => {
  const assumed = offer("assumed", 900, { condition: "unknown", conditionAssumed: true });
  const unclear = offer("unclear", 800, { condition: "unknown" });
  const used = offer("used", 700, { condition: "used", conditionAssumed: true });
  assert.equal(rankDeals([assumed, unclear, used, offer("new", 950)], 1_000_00, "exact").cheapest, assumed);
  assert.equal(rankDeals([assumed], null, "used").cheapest, undefined);
});

test("a much cheaper listing leads even when its delivery cost is unknown", () => {
  const shipped = offer("shipped", 500, { shippingPaise: 0 });
  const listed = offer("listed", 350);
  const r = rankDeals([shipped, listed], 400 * 100, "exact");
  assert.equal(r.cheapest, listed);
  assert.equal(r.total, shipped);
  assert.equal(rankDeals([shipped, offer("close", 470)], 400 * 100, "exact").cheapest, shipped);
});

test("a deep cut from a store that doesn't state the condition is flagged sooner", () => {
  const others = [offer("a", 1_000), offer("b", 1_000)];
  const at = (rupees: number, conditionAssumed: boolean) => unusuallyLow([...others,
    offer("x", rupees, conditionAssumed ? { condition: "unknown", conditionAssumed } : {})], null, "exact").has("x");
  assert.deepEqual([at(600, true), at(700, true), at(600, false)], [true, false, false]);
});

test("the best alternative is one that beats the cart price when a suitable one does", () => {
  const closer = offer("closer", 1_500, { coverage: 1, functional: 1 });
  const cheaper = offer("cheaper", 800, { coverage: 0.2, functional: 1 });
  assert.equal(rankDeals([closer, cheaper], 1_000 * 100, "similar").best, cheaper);
  assert.equal(rankDeals([closer], 1_000 * 100, "similar").best, closer);
});
