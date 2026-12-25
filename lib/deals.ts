import type { ComparisonMode, LiveOffer } from "./comparison";

/**
 * How much a rating can be trusted: the average pulled toward a neutral 3.5 until it has enough reviews behind it,
 * so 4.9 from 3 reviews doesn't outrank 4.4 from 10,000. Unrated offers score -1.
 */
export function ratingScore(offer: Pick<LiveOffer, "rating">) {
  if (!offer.rating) return -1;
  const { value, count } = offer.rating;
  return (value * count + 3.5 * 20) / (count + 20);
}

/** Best-rated first (by ratingScore), then the cheaper offer; unrated offers go last. */
export function byRating(a: LiveOffer, b: LiveOffer) {
  return ratingScore(b) - ratingScore(a) || landedPaise(a) - landedPaise(b);
}

/** Lower bound for sorting. Use confirmedTotal for any delivered-cost claim. */
export function landedPaise(offer: Pick<LiveOffer, "pricePaise" | "shippingPaise">) {
  return offer.pricePaise + (offer.shippingPaise ?? 0);
}

function median(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Exact-match offers priced far below every other reference (the other stores and the shopper's own cart price).
 * Fake shops often list popular products at half price, so these are flagged and never called the cheapest.
 * Similar products and second-hand listings legitimately vary in price, so they're never flagged.
 */
export function unusuallyLow(offers: LiveOffer[], cartPricePaise: number | null, mode: ComparisonMode) {
  const flagged = new Set<string>();
  if (mode !== "exact") return flagged;
  for (const offer of offers) {
    const references = offers.filter(other => other.id !== offer.id).map(landedPaise);
    if (cartPricePaise) references.push(cartPricePaise);
    if (!references.length) continue;
    // With one reference a deeper cut is needed, since that single price may itself be high.
    // A store that doesn't state the condition gets less benefit of the doubt.
    const floor = offer.conditionAssumed ? 0.65 : references.length >= 2 ? 0.5 : 0.4;
    if (landedPaise(offer) < median(references) * floor) flagged.add(offer.id);
  }
  return flagged;
}

export function confirmedTotal(offer: LiveOffer) {
  return offer.shippingPaise == null ? null : offer.pricePaise + offer.shippingPaise;
}

export function eligible(offer: LiveOffer, mode: ComparisonMode) {
  return offer.match === "confirmed" && !offer.missing?.length && offer.stock === "in_stock"
    && (mode === "used" ? ["used", "refurbished", "open_box", "renewed"].includes(offer.condition)
      : offer.condition === "new" || (offer.condition === "unknown" && offer.conditionAssumed === true));
}

export function relevance(offer: LiveOffer, reference: number) {
  const price = landedPaise(offer);
  const value = reference / (reference + price);
  const seller = offer.verification && offer.evidenceUrl ? 1 : offer.seller || offer.cartStore ? 0.5 : 0.25;
  return 40 * (offer.functional ?? 0) + 25 * (offer.coverage ?? 0)
    + 20 * value + 10 * seller + 5 * Math.max(0, ratingScore(offer)) / 5;
}

function diversify(offers: LiveOffer[]) {
  const top: LiveOffer[] = [], rest: LiveOffer[] = [];
  for (const offer of offers) {
    const family = offer.family || offer.title;
    if (top.length < 5 && top.filter(entry => (entry.family || entry.title) === family).length < 2) top.push(offer);
    else rest.push(offer);
  }
  return [...top, ...rest];
}

export function rankDeals(offers: LiveOffer[], cartPricePaise: number | null, mode: ComparisonMode) {
  const comparable = offers.filter(offer => eligible(offer, mode));
  const suspicious = unusuallyLow(comparable, cartPricePaise, mode);
  const usable = comparable.filter(offer => !suspicious.has(offer.id));
  const reference = cartPricePaise || (usable.length ? median(usable.map(landedPaise)) : 1);
  const costOrder = (a: LiveOffer, b: LiveOffer) => landedPaise(a) - landedPaise(b)
    || a.pricePaise - b.pricePaise || a.id.localeCompare(b.id);
  const tier = (offer: LiveOffer) => suspicious.has(offer.id) ? 3 : eligible(offer, mode) ? 0
    : offer.stock === "out_of_stock" || offer.stock === "preorder" || offer.stock === "backorder" ? 2 : 1;
  const sorted = offers.slice().sort((a, b) => tier(a) - tier(b) || costOrder(a, b));
  const total = usable.filter(o => confirmedTotal(o) !== null).sort(costOrder)[0];
  const listed = usable.slice().sort((a, b) => a.pricePaise - b.pricePaise || costOrder(a, b))[0];
  const ranked = usable.slice().sort((a, b) => relevance(b, reference) - relevance(a, reference) || costOrder(a, b));
  // The best alternative should be a better deal than the cart whenever a suitable one is.
  const best = mode === "similar" ? ranked.find(o => cartPricePaise && landedPaise(o) <= cartPricePaise) ?? ranked[0] : ranked.find(o => confirmedTotal(o) !== null
    && o.verification && o.evidenceUrl && landedPaise(o) <= landedPaise(total) * 1.05);
  const recommended = mode === "similar" ? diversify(ranked) : ranked;
  const fastest = mode === "exact" ? usable.filter(o => o.delivery && o.deliveryText)
    .sort((a, b) => a.delivery!.to.localeCompare(b.delivery!.to) || costOrder(a, b))[0] : undefined;
  // Unstated delivery rarely costs a tenth of the price, so a much cheaper listing leads even without a confirmed total.
  const cheapest = total && listed && listed.shippingPaise == null && listed.pricePaise < landedPaise(total) * 0.9
    ? listed : total ?? listed;
  return { sorted, recommended, suspicious, cheapest, total, listed, best, fastest, tier };
}
