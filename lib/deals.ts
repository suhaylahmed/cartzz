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

/** What the shopper pays: the listing price plus the delivery charge the page states (unknown counts as none). */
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
    const floor = references.length >= 2 ? 0.5 : 0.4;
    if (landedPaise(offer) < median(references) * floor) flagged.add(offer.id);
  }
  return flagged;
}

/**
 * Offers in price order (including delivery), with flagged offers listed last so a likely fake shop never leads the
 * list, and the best deal: the cheapest in-stock offer that isn't flagged.
 */
export function rankDeals(offers: LiveOffer[], cartPricePaise: number | null, mode: ComparisonMode) {
  const suspicious = unusuallyLow(offers, cartPricePaise, mode);
  const sorted = offers.slice().sort((a, b) => Number(suspicious.has(a.id)) - Number(suspicious.has(b.id))
    || landedPaise(a) - landedPaise(b) || a.pricePaise - b.pricePaise);
  const cheapest = sorted.find(offer => offer.stock !== "out_of_stock" && !suspicious.has(offer.id));
  return { sorted, suspicious, cheapest };
}
