import { z } from "zod";
import { cartStore, marketTimeZone, priceCurrency, storeCurrency, type CartStore, type PriceCurrency } from "./cart";
import { defaultCurrencyMarket, isWebStore, marketCurrency, marketName, storeMarket } from "./web-stores";

export const comparisonMode = z.enum(["exact", "similar", "used"]);
export type ComparisonMode = z.infer<typeof comparisonMode>;
export const comparisonInput = z.strictObject({
  store: cartStore, itemKey: z.string().min(1).max(180),
  // Live price agent: which search to run, and the shopper's own search wording when they edit it.
  mode: comparisonMode.optional(), query: z.string().trim().min(2).max(200).optional(),
  // "Try again": run a fresh check instead of replaying one the agent finished in the last few minutes.
  fresh: z.boolean().optional(),
});
export type ComparisonInput = z.infer<typeof comparisonInput>;

export function comparisonMarket(store: CartStore, currency: PriceCurrency) {
  if (!isWebStore(store) && currency === storeCurrency(store)) return undefined;
  const storefront = isWebStore(store) ? storeMarket(store) : undefined;
  // A storefront can show prices in another currency, especially on worldwide marketplaces.
  const market = storefront && marketCurrency(storefront) === currency ? storefront : defaultCurrencyMarket(currency);
  return market ? { country: market.toUpperCase(), name: marketName(market), timeZone: marketTimeZone(market) } : undefined;
}

export const comparisonUrl = z.url().max(4000).refine(value => {
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.port;
});

export function isCatalogUrl(value: string) {
  if (!URL.canParse(value)) return true;
  const url = new URL(value);
  const path = url.pathname.replace(/\/+$/, "").toLowerCase();
  const detail = /\/(?:p|dp|gp\/product|product|products|pd|item|listing)\/[^/]+$|(?:-p-|-iid-)[\w-]+$/.test(path);
  return ["", "/s", "/shop", "/products", "/collections", "/all-products", "/cart"].includes(path)
    || /^\/shop\/page\/\d+$/.test(path)
    || /\/(?:search|catalog|categories|category|product-category|product-brand|browse|departments?)(?:\/|$)|\/q-/.test(path)
    || (/\/(?:brands|stores?|seller)(?:\/|$)/.test(path) && !detail)
    || (url.searchParams.has("s") && !/\/(?:dp|p|product|products)\/[^/]+/.test(path))
    || (path.startsWith("/collections/") && !/\/products\/[^/]+$/.test(path));
}

const cartActionParams = new Set(["add-to-cart", "add_to_cart", "addtocart", "add-to-bag", "remove_item", "remove-from-cart", "buy_now"]);
export const comparisonProductUrl = comparisonUrl.refine(value => !isCatalogUrl(value) &&
  ![...new URL(value).searchParams.keys()].some(key => cartActionParams.has(key.toLowerCase())));

const amount = z.int().min(0).max(1_000_000_000);
export const comparisonResult = z.object({
  status: z.enum(["ok", "partial", "empty", "inconclusive", "grounded"]),
  grounded: z.object({
    text: z.string().min(1).max(10_000),
    sources: z.array(z.object({ title: z.string().min(1).max(240), url: comparisonUrl })).min(1).max(16),
    suggestionsHtml: z.string().min(1).max(24_000),
  }).optional(),
  offers: z.array(z.object({
    seller: z.string().min(1).max(120),
    verification: z.enum(["Official brand store", "Vetted retailer", "Brand authorized reseller", "Platform verified seller"]),
    evidenceUrl: comparisonUrl,
    url: comparisonProductUrl,
    pricePaise: amount.positive(),
    shippingPaise: amount.nullable(),
    delivery: z.object({ from: z.iso.date(), to: z.iso.date() })
      .refine(value => value.from <= value.to).nullable().optional(),
    stock: z.literal("in_stock"),
    checkedAt: z.iso.datetime({ offset: true }),
  })).max(20),
}).refine(result => result.status === "grounded"
  ? Boolean(result.grounded) && !result.offers.length : !result.grounded);
export type ComparisonResult = z.infer<typeof comparisonResult>;

// Events streamed (NDJSON) by the live price agent behind "Find live prices".
export const dateRange = z.object({ from: z.iso.date(), to: z.iso.date() }).refine(value => value.from <= value.to);
export const itemCondition = z.enum(["new", "used", "refurbished", "renewed", "open_box", "unknown"]);
export const conditionLabel = { new: "New", used: "Used", refurbished: "Refurbished", renewed: "Renewed",
  open_box: "Open box", unknown: "Condition unknown" };
export const liveOffer = z.object({
  id: z.string().min(1).max(253),
  store: z.string().min(1).max(120),
  host: z.string().min(1).max(253),
  title: z.string().min(1).max(300),
  url: comparisonProductUrl,
  imageUrl: comparisonUrl.nullable(),
  pricePaise: amount.positive(),
  priceCurrency: priceCurrency.optional(),
  mrpPaise: amount.positive().nullable(),
  stock: z.enum(["in_stock", "out_of_stock", "unknown", "preorder", "backorder"]),
  match: z.enum(["confirmed", "needs_confirmation"]).optional(),
  missing: z.array(z.string()).optional(),
  differences: z.array(z.string()).optional(),
  matched: z.array(z.string()).optional(),
  coverage: z.number().min(0).max(1).optional(),
  functional: z.number().min(0).max(1).optional(),
  family: z.string().optional(),
  variantOfOriginal: z.boolean().optional(),
  // Similar: another model made by the cart item's own brand.
  sameBrand: z.boolean().optional(),
  verification: z.enum(["Official brand store", "Vetted retailer", "Brand authorized reseller", "Platform verified seller"]).nullish(),
  evidenceUrl: comparisonUrl.nullish(),
  warranty: z.string().max(100).nullable().optional(),
  delivery: dateRange.nullable(),
  deliveryText: z.string().min(1).max(240).nullable(),
  via: z.enum(["http", "browser"]),
  cartStore: z.boolean(),
  checkedAt: z.iso.datetime({ offset: true }),
  condition: itemCondition.catch("unknown"),
  // A retailer's ordinary product page that states no condition and shows no sign of second-hand stock.
  conditionAssumed: z.boolean().optional().catch(false),
  variant: z.string().min(1).max(120).nullable().catch(null),
  location: z.string().min(1).max(80).nullable().catch(null),
  // A lower price the page offers through bank, card, app or coupon offers, quoted from the page.
  offerPricePaise: amount.positive().nullable().catch(null),
  offerText: z.string().min(1).max(120).nullable().catch(null),
  // The delivery charge the page states for this item (0 when it says delivery is free), quoted from the page.
  shippingPaise: amount.nullable().optional().catch(null),
  shippingText: z.string().min(1).max(120).nullable().optional().catch(null),
  // From the page's own product data: its rating (out of 5) and the seller of the offer.
  rating: z.object({ value: z.number().min(0).max(5), count: z.int().positive() }).nullable().optional().catch(null),
  seller: z.string().min(1).max(80).nullable().optional().catch(null),
});
export type LiveOffer = z.infer<typeof liveOffer>;

export const agentStepStatus = z.enum(["running", "done", "failed", "skipped", "blocked"]);
export const agentEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("step"), id: z.string().min(1).max(20), status: agentStepStatus,
    kind: z.enum(["search", "query", "source", "page"]), label: z.string().min(1).max(300),
    url: comparisonUrl.optional(), detail: z.string().max(300).optional(),
  }),
  z.object({ type: z.literal("offer"), offer: liveOffer }),
  // A matching listing at a store that didn't let the agent open it, so its price, stock and condition are unchecked.
  z.object({ type: z.literal("lead"), url: comparisonUrl, title: z.string().min(1).max(200), store: z.string().min(1).max(60) }),
  z.object({ type: z.literal("plan"), query: z.string().min(1).max(220), edited: z.boolean(),
    identity: z.string().max(300).optional(), kind: z.enum(["model", "generic"]).optional(),
    // Similar: the cart item's brand, and the products the agent looks for by name.
    brand: z.string().max(60).optional().catch(undefined), alternatives: z.array(z.string().max(120)).max(12).optional().catch(undefined) }),
  z.object({ type: z.literal("done"), checked: z.int().min(0), found: z.int().min(0),
    // Set when the agent replayed a check it finished a few minutes ago.
    confirmed: z.int().nonnegative().optional(), rejected: z.int().nonnegative().optional(), partial: z.boolean().optional(),
    cachedAt: z.iso.datetime({ offset: true }).optional() }),
  z.object({ type: z.literal("error"), message: z.string().min(1).max(300) }),
]);
export type AgentEvent = z.infer<typeof agentEvent>;
export type AgentLead = Extract<AgentEvent, { type: "lead" }>;
export type AgentStep = Extract<AgentEvent, { type: "step" }>;

