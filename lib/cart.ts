import { z } from "zod";
import { catalogEntry, currencyCodes, isWebStore, onDomain, prettyDomain, registrableDomain, storefrontCurrency, storeMarket, webCartUrl, webDomain, webImageUrl, webProductUrl, webStoreFor, type WebStoreId } from "./web-stores.ts";

export { isWebStore, type WebStoreId } from "./web-stores.ts";

export const coreStoreIds = ["myntra", "flipkart", "amazon", "nykaa"] as const;
export const athleticStoreIds = ["adidas", "nike", "reebok", "puma"] as const;
export type AthleticStore = typeof athleticStoreIds[number];
export const marketplaceStoreIds = ["shopsy", "amazon-us", "ebay", "ozon", "desertcart", "meesho", "temu", "amazon-uk", "amazon-de", "amazon-ae", "amazon-ca"] as const;
export const amazonStoreIds = ["amazon", "amazon-us", "amazon-uk", "amazon-de", "amazon-ae", "amazon-ca"] as const;
export type AmazonStore = typeof amazonStoreIds[number];
export type MarketplaceStore = typeof marketplaceStoreIds[number];
export const storeIds = [...coreStoreIds, ...athleticStoreIds, "culture-circle", ...marketplaceStoreIds] as const;
export const cultureCircleCart = "/shop#cartfolio-cart";
export const desertcartCart = "/#cartfolio-cart";
/** The region and language that can lead a Temu path, as in /ca, /ca-fr or /ph-fil. The United States has none. */
export const temuRegion = "(?:/[a-z]{2}(?:-[a-z]{2,3})?)?";
export const storeId = z.enum(storeIds);
export type StoreId = z.infer<typeof storeId>;
/** Any cart Cartzz can hold: a store with a dedicated adapter, or a web store read by the generic engine. */
export type CartStore = StoreId | WebStoreId;
export const webStore = z.custom<WebStoreId>(value => isWebStore(value));
export const cartStore = z.union([storeId, webStore]);
export const stores = {
  myntra: { name: "Myntra", host: "www.myntra.com", cart: "/checkout/cart" },
  flipkart: { name: "Flipkart", host: "www.flipkart.com", cart: "/viewcart?marketplace=FLIPKART" },
  amazon: { name: "Amazon", host: "www.amazon.in", cart: "/gp/cart/view.html" },
  nykaa: { name: "Nykaa", host: "www.nykaa.com", cart: "/shoppingBag" },
  adidas: { name: "Adidas", host: "www.adidas.co.in", cart: "/cart" },
  nike: { name: "Nike", host: "www.nike.in", cart: "/v2/checkout/" },
  reebok: { name: "Reebok", host: "reebok.abfrl.in", cart: "/checkout?step=1", cartHost: "checkout.abfrl.in" },
  puma: { name: "PUMA", host: "in.puma.com", cart: "/in/en/cart" },
  "culture-circle": { name: "Culture Circle", host: "www.culture-circle.com", cart: cultureCircleCart },
  shopsy: { name: "Shopsy", host: "www.shopsy.in", cart: "/viewcart" },
  "amazon-us": { name: "Amazon", host: "www.amazon.com", cart: "/gp/cart/view.html" },
  ebay: { name: "eBay US", host: "www.ebay.com", cart: "/", cartHost: "cart.ebay.com" },
  ozon: { name: "Ozon", host: "www.ozon.ru", cart: "/cart" },
  desertcart: { name: "Desertcart India", host: "www.desertcart.in", cart: desertcartCart },
  meesho: { name: "Meesho", host: "www.meesho.com", cart: "/mcheckout/cart" },
  temu: { name: "Temu", host: "www.temu.com", cart: "/shopping_cart.html" },
  "amazon-uk": { name: "Amazon", host: "www.amazon.co.uk", cart: "/gp/cart/view.html" },
  "amazon-de": { name: "Amazon", host: "www.amazon.de", cart: "/gp/cart/view.html" },
  "amazon-ae": { name: "Amazon", host: "www.amazon.ae", cart: "/gp/cart/view.html" },
  "amazon-ca": { name: "Amazon", host: "www.amazon.ca", cart: "/gp/cart/view.html" }
} as const;

export const priceCurrency = z.enum(currencyCodes);
export type PriceCurrency = z.infer<typeof priceCurrency>;

export function isMarketplaceStore(store: CartStore): store is MarketplaceStore {
  return marketplaceStoreIds.some(id => id === store);
}

export function storeCurrency(store: CartStore, items?: readonly Pick<Item, "priceCurrency">[]): PriceCurrency {
  if (isWebStore(store)) {
    const known = priceCurrency.safeParse(catalogEntry(store)?.currency);
    return items?.find(item => item.priceCurrency)?.priceCurrency ?? (known.success ? known.data : storefrontCurrency(store) ?? "INR");
  }
  // One Temu cart serves every region, so its lines say which currency they use.
  if (store === "temu") return items?.find(item => item.priceCurrency)?.priceCurrency ?? "USD";
  if (store === "amazon-us" || store === "ebay") return "USD";
  if (store === "amazon-uk") return "GBP";
  if (store === "amazon-de") return "EUR";
  if (store === "amazon-ae") return "AED";
  if (store === "amazon-ca") return "CAD";
  return store === "ozon" ? "RUB" : "INR";
}

export function isAthleticStore(store: CartStore): store is AthleticStore {
  return athleticStoreIds.some(id => id === store);
}

export function isCoreStore(store: CartStore): store is typeof coreStoreIds[number] {
  return coreStoreIds.some(id => id === store);
}

export function isAmazonStore(store: CartStore): store is AmazonStore {
  return amazonStoreIds.some(id => id === store);
}

export function usesAmazonCart(store: CartStore) {
  return isAmazonStore(store) || (isWebStore(store) && catalogEntry(store)?.logo === "amazon");
}

export function storeBrand(store: CartStore): Exclude<StoreId, Exclude<AmazonStore, "amazon">> | WebStoreId {
  if (isWebStore(store)) return store;
  return isAmazonStore(store) ? "amazon" : store;
}

export function retailerName(store: CartStore) {
  if (isWebStore(store)) return catalogEntry(store)?.name ?? prettyDomain(webDomain(store));
  return stores[storeBrand(store) as StoreId].name;
}

/** Bundled artwork for dedicated and catalog stores. */
export function storeLogo(store: CartStore) {
  if (!isWebStore(store)) return "/retailers/" + storeBrand(store) + ".png";
  const entry = catalogEntry(store);
  return entry ? "/retailers/" + (entry.logo ?? "web-" + entry.domain) + ".png" : null;
}

/** Resolve search and saved links by their merchant's domain. */
export function storeLogoForUrl(input: string) {
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  const regional = webStoreFor(url.href);
  if (regional && catalogEntry(regional)?.logo) return storeLogo(regional);
  const host = url.hostname.replace(/\.$/, "");
  const dedicated = storeIds.find(store => {
    const config = stores[store];
    return onDomain(host, config.host.replace(/^www\./, "")) || ("cartHost" in config && host === config.cartHost);
  });
  if (dedicated) return storeLogo(dedicated);
  const domain = registrableDomain(host);
  return domain ? storeLogo(`web:${domain}`) : null;
}

export function storefrontHosts(store: StoreId): readonly string[] {
  const { host } = stores[store];
  return host.startsWith("www.") ? [host, host.slice(4)] : [host];
}

export function storePermissionPatterns(store: StoreId): string[] {
  const config = stores[store];
  const patterns = storefrontHosts(store).map(host => "https://" + host + "/*");
  if ("cartHost" in config) patterns.push("https://" + config.cartHost + config.cart.split("?")[0] + "*");
  return patterns;
}

const delivery = z.object({ from: z.iso.date(), to: z.iso.date() })
  .strict().refine(value => value.from <= value.to);
export const itemSchema = z.strictObject({
  key: z.string().min(1).max(180),
  name: z.string().trim().min(1).max(220),
  variant: z.string().trim().max(120).nullable(),
  quantity: z.int().min(1).max(999),
  // Legacy wire name. The amount is in minor units of priceCurrency, which defaults to INR.
  pricePaise: z.int().min(0).max(1_000_000_000).nullable(),
  priceCurrency: priceCurrency.optional(),
  url: z.string().max(550).nullable(),
  imageUrl: z.string().max(600).nullable().optional(),
  delivery: delivery.nullable(),
  deliveryEstimated: z.literal(true).optional()
});
export type Delivery = z.infer<typeof delivery>;
export type Item = z.infer<typeof itemSchema>;

const base = {
  id: z.uuid(), sequence: z.int().positive(), revision: z.int().nonnegative(),
  store: cartStore, documentStartedAt: z.int().positive(),
  capturedAt: z.iso.datetime()
};
export const observationSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...base, kind: z.literal("snapshot"), items: z.array(itemSchema).max(150),
    // The store's own saved-for-later list, when its cart page shows one. Left out when it wasn't read.
    saved: z.array(itemSchema).max(150).optional(), confirmedAddedKey: itemSchema.shape.key.optional() })
    .refine(x => [x.items, x.saved ?? []].every(lines => new Set(lines.map(line => line.key)).size === lines.length))
    .refine(x => !x.confirmedAddedKey || x.items.some(item => item.key === x.confirmedAddedKey)),
  z.strictObject({ ...base, kind: z.literal("add"), item: itemSchema }),
  z.strictObject({ ...base, store: cartStore.refine(usesAmazonCart), kind: z.literal("amazon-presence"), item: itemSchema }),
  z.strictObject({ ...base, store: z.literal("myntra"), kind: z.literal("bag-presence"), item: itemSchema }),
  z.strictObject({ ...base, store: z.literal("myntra"), kind: z.literal("wishlist"), item: itemSchema, saved: z.boolean() }),
  // A delivery estimate from the product page of something already in the cart.
  z.strictObject({ ...base, kind: z.literal("delivery"), product: z.string().min(2).max(300), delivery }),
  z.strictObject({ ...base, kind: z.literal("attention") })
]);
export type Observation = z.infer<typeof observationSchema>;
export type Reading = { kind: "snapshot"; items: Item[]; saved?: Item[]; confirmedAddedKey?: string } | { kind: "add"; item: Item } | { kind: "attention" }
  | { kind: "wishlist"; item: Item; saved: boolean } | { kind: "bag-presence"; item: Item } | { kind: "amazon-presence"; item: Item };
export function cartContents(items: readonly Pick<Item, "key" | "quantity">[]) {
  return JSON.stringify(items.map(item => [item.key, item.quantity]).sort());
}

/** Stores whose own cart prints each item's date. There, a line without one means the store withdrew it. */
export const cartPrintsDelivery = (store: CartStore) => store === "myntra" || store === "flipkart" || store === "nykaa";

export type Cart = {
  store: CartStore; enabled: boolean; available: boolean; revision: number;
  baseline: boolean; attention: boolean; syncedAt: string | null; items: Item[];
  /** Myntra's wishlist, or the saved-for-later list of a store whose cart page has one. */
  wishlisted: Item[];
};

export function groupCarts(carts: Cart[]) {
  const groups = new Map<CartStore, Cart[]>();
  for (const cart of carts) {
    const store = storeBrand(cart.store);
    const group = groups.get(store);
    if (group) group.push(cart);
    else groups.set(store, [cart]);
  }
  return [...groups].map(([store, carts]) => ({ store, carts,
    lines: carts.reduce((sum, cart) => sum + cart.items.length, 0) }));
}
export type Change = { kind: "added" | "removed" | "quantity"; item: Item; previousQuantity: number | null };
export type History = Change & { id: string; store: CartStore; observedAt: string };
export const historyScope = z.union([z.literal("all"), cartStore]);
export type HistoryScope = z.infer<typeof historyScope>;
export type HistoryPage = { entries: History[]; next: string | null };

export function cartUrl(store: CartStore) {
  if (isWebStore(store)) return webCartUrl(store);
  const config = stores[store];
  return "https://" + ("cartHost" in config ? config.cartHost : config.host) + config.cart;
}

export function myntraBagKey(style: string | null | undefined, size: string | null | undefined) {
  if (!style || !/^\d{1,20}$/.test(style) || !size) return null;
  const encoded = [...new TextEncoder().encode(size.normalize("NFKC").toLowerCase())]
    .map(byte => byte.toString(16).padStart(2, "0")).join("");
  const key = "style:" + style + ":" + encoded;
  return key.length <= 180 ? key : null;
}

export function productUrl(input: string | null, store: CartStore, demoOrigin?: string): string | null {
  if (!input) return null;
  if (isWebStore(store)) {
    const safe = webProductUrl(input, webDomain(store));
    if (!safe || catalogEntry(store)?.logo !== "amazon") return safe;
    const url = new URL(safe);
    const asin = url.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/|$)/i)?.[1];
    return asin ? url.origin + "/dp/" + asin.toUpperCase() : null;
  }
  try {
    const url = new URL(input);
    if (url.username || url.password) return null;
    if (demoOrigin && url.origin === demoOrigin
        && new RegExp("^/demo/" + store + "/product/[a-z0-9-]+$").test(url.pathname)) {
      return url.origin + url.pathname;
    }
    const host = stores[store].host;
    if (url.protocol !== "https:" || url.port || !storefrontHosts(store).includes(url.hostname)) return null;
    if (isAmazonStore(store)) {
      const asin = url.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/|$)/i)?.[1];
      return asin ? "https://" + host + "/dp/" + asin.toUpperCase() : null;
    }
    const productPaths: Record<Exclude<StoreId, AmazonStore>, RegExp> = {
      myntra: /^\/[a-z0-9%-]+\/[a-z0-9%+-]+\/[a-z0-9%-]+\/\d+\/buy\/?$/i,
      flipkart: /^\/[a-z0-9%-]+\/p\/[a-z0-9]+\/?$/i,
      nykaa: /^\/[a-z0-9%-]+\/p\/\d+\/?$/i,
      adidas: /^\/[a-z0-9%-]+\/[a-z0-9]{5,12}\.html$/i,
      nike: /^\/[a-z0-9%-]+\/p\/\d+\/?$/i,
      reebok: /^\/p\/[a-z0-9%-]+-\d+\.html$/i,
      puma: /^\/in\/en\/pd\/[a-z0-9%'._-]+\/\d+\/?$/i,
      "culture-circle": /^\/products\/all\/[a-z0-9%-]+\/?$/i,
      shopsy: /^\/[a-z0-9%-]+\/p\/[a-z0-9]+\/?$/i,
      ebay: /^\/itm\/(?:[a-z0-9%_.-]+\/)?(\d{9,15})\/?$/i,
      ozon: /^\/product\/(?:[a-z0-9%_.-]+-)?(\d{5,20})\/?$/i,
      desertcart: /^\/products\/(\d{5,20})-[a-z0-9%_.-]+\/?$/i,
      meesho: /^\/[a-z0-9%-]+\/p\/[a-z0-9]+\/?$/i,
      temu: new RegExp("^" + temuRegion + "/(?:goods\\.html|[^/]+-g-(\\d{10,18})\\.html)$", "i")
    };
    const match = url.pathname.match(productPaths[store]);
    if (!match) return null;
    if (store === "flipkart" || store === "shopsy") {
      const pid = url.searchParams.get("pid");
      return "https://" + host + url.pathname + (pid && /^[a-z0-9]{5,40}$/i.test(pid) ? "?pid=" + pid.toUpperCase() : "");
    }
    if (store === "nykaa" || store === "nike") {
      const sku = url.searchParams.get("skuId");
      return "https://" + host + url.pathname + (sku && /^\d{1,20}$/.test(sku) ? "?skuId=" + sku : "");
    }
    if (store === "puma") {
      const variant = new URLSearchParams();
      for (const key of ["swatch", "size"]) {
        const value = url.searchParams.get(key);
        if (value && /^[a-z0-9]{1,10}$/i.test(value)) variant.set(key, value);
      }
      return "https://" + host + url.pathname + (variant.size ? "?" + variant : "");
    }
    if (store === "culture-circle") {
      const size = url.searchParams.get("size");
      const selection = size && /^[a-z0-9 .-]{1,24}$/i.test(size) ? "?" + new URLSearchParams({ size }) : "";
      return "https://" + host + url.pathname + selection;
    }
    if (store === "ebay") {
      const varId = url.searchParams.get("var");
      return "https://" + host + "/itm/" + match[1] + (varId && /^\d{9,18}$/.test(varId) ? "?var=" + varId : "");
    }
    if (store === "temu") {
      const id = match[1] ?? url.searchParams.get("goods_id");
      if (!id || !/^\d{10,18}$/.test(id)) return null;
      const params = new URLSearchParams({ goods_id: id });
      const sku = url.searchParams.get("sku_id");
      if (sku && /^\d{10,18}$/.test(sku)) params.set("sku_id", sku);
      return "https://" + host + "/goods.html?" + params;
    }
    return "https://" + host + url.pathname;
  } catch { return null; }
}

/**
 * Identifies a product across the links a store uses for it, so a cart line can be matched to its product page.
 * A cart may link "/p/-70437814" while the page is "/p/barlast-floor-lamp-s70437814/", or use another language's host.
 */
export function productIdentity(input: string | null | undefined, store: CartStore): string | null {
  const safe = productUrl(input ?? null, store);
  if (!safe) return null;
  const url = new URL(safe);
  const asin = url.pathname.match(/^\/dp\/([A-Z0-9]{10})$/)?.[1];
  if (asin) return "#" + asin;
  const goods = url.searchParams.get("goods_id");
  if (goods && /^\d{6,20}$/.test(goods)) return "#" + goods;
  const segments = url.pathname.split("/").filter(Boolean).reverse();
  const number = (text: string) => text.match(/^[a-z]?(\d{6,20})$/i)?.[1];
  // A segment that is only an ID wins over digits inside a product's name.
  const id = segments.map(segment => number(segment.replace(/\.(?:html?|p)$/i, ""))).find(Boolean)
    ?? segments.flatMap(segment => segment.split(/[-_.]/).reverse()).map(number).find(Boolean);
  if (id) return "#" + id;
  const path = url.pathname.toLowerCase().replace(/\/$/, "").replace(/^\/[a-z]{2}(?:[-_/][a-z]{2})?(?=\/)/, "").replace(/^\/collections\/[^/]+(?=\/products\/)/, "");
  return path.length > 1 ? path.slice(0, 300) : null;
}

const deliveryOptionParams = new Set(["variant", "var", "pid", "sku", "skuid", "sku_id", "swatch", "size"]);

/** Stores that give each size, color or pack its own product number, so a link names the exact option without a parameter. */
function linkNamesOption(store: CartStore) {
  return usesAmazonCart(store) || store === "desertcart" || (isWebStore(store) && /^desertcart\./.test(webDomain(store)));
}

/** A product-page estimate can be reused only when the selection agrees with the cart line. */
export function deliveryProductIdentity(input: string | null | undefined, store: CartStore, variant?: string | null) {
  const safe = productUrl(input ?? null, store);
  const product = productIdentity(safe, store);
  if (!safe || !product) return null;
  const options = new URLSearchParams();
  for (const [key, value] of new URL(safe).searchParams) {
    if (deliveryOptionParams.has(key.toLowerCase())) options.set(key.toLowerCase(), value);
  }
  if (!options.size) return variant && !linkNamesOption(store) ? null : product;
  options.sort();
  const identity = product + "?" + options;
  return identity.length <= 300 ? identity : null;
}

const marketZones: Record<string, string[]> = {
  in: ["Asia/Kolkata"], us: ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"],
  ca: ["America/Toronto", "America/Vancouver", "America/Edmonton", "America/Winnipeg", "America/Regina", "America/Halifax", "America/St_Johns"],
  mx: ["America/Mexico_City", "America/Tijuana", "America/Cancun"], br: ["America/Sao_Paulo", "America/Manaus"], cl: ["America/Santiago"], cr: ["America/Costa_Rica"],
  sv: ["America/El_Salvador"], gt: ["America/Guatemala"], hn: ["America/Tegucigalpa"], ni: ["America/Managua"], gb: ["Europe/London"], ie: ["Europe/Dublin"],
  pt: ["Europe/Lisbon"], de: ["Europe/Berlin"], fr: ["Europe/Paris"], it: ["Europe/Rome"], es: ["Europe/Madrid", "Atlantic/Canary"], nl: ["Europe/Amsterdam"],
  be: ["Europe/Brussels"], se: ["Europe/Stockholm"], pl: ["Europe/Warsaw"], tr: ["Europe/Istanbul"], ru: ["Europe/Moscow", "Asia/Yekaterinburg", "Asia/Novosibirsk", "Asia/Vladivostok"],
  ae: ["Asia/Dubai"], sa: ["Asia/Riyadh"], eg: ["Africa/Cairo"], za: ["Africa/Johannesburg"], jp: ["Asia/Tokyo"], sg: ["Asia/Singapore"],
  au: ["Australia/Sydney", "Australia/Brisbane", "Australia/Adelaide", "Australia/Darwin", "Australia/Perth"]
};

export function marketTimeZone(market: string) {
  return marketZones[market]?.[0];
}
/**
 * The time zone "today" and "tomorrow" mean on a store's page. The shopper's own zone is used when it is one of the
 * store's country's; otherwise the country's main zone, for a computer set to another country's clock.
 */
export function storeTimeZone(store: CartStore, own = Intl.DateTimeFormat().resolvedOptions().timeZone, now = new Date()) {
  // Temu's pages and cart are shared by all its regions, so nothing here names the country.
  if (store === "temu") return own;
  const market = isWebStore(store) ? storeMarket(store) : store === "ebay" ? "us" : store === "ozon" ? "ru"
    : isAmazonStore(store) && store !== "amazon" ? store.slice(7).replace("uk", "gb") : "in";
  const zones = market ? marketZones[market] : undefined;
  if (!zones) return own;
  const clock = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short", timeStyle: "short" }).format(now);
  return zones.some(zone => clock(zone) === clock(own)) ? own : zones[0];
}

export function retailerProductUrl(item: Pick<Item, "url" | "key">, store: CartStore): string | null {
  return productUrl(item.url, store) ??
    (isAmazonStore(store) && /^[A-Z0-9]{10}$/i.test(item.key) ? "https://" + stores[store].host + "/dp/" + item.key.toUpperCase() : null);
}

export function flipkartProductSearch(name: string): string {
  return "https://www.flipkart.com/search?" + new URLSearchParams({ q: name.trim() });
}

export function productImageUrl(input: string | null | undefined, store: CartStore): string | null {
  if (!input) return null;
  if (isWebStore(store)) return webImageUrl(input, webDomain(store));
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.pathname.length > 490) return null;
    const imagePath = /\.(?:jpe?g|png|webp|avif)$/i.test(url.pathname)
      || (store === "puma" && /^\/image\/upload\/[^?#]+\/fnd\/IND\/fmt\/(?:png|jpg|webp)\/[\w%'.-]+$/i.test(url.pathname));
    if (!imagePath) return null;
    if (isAmazonStore(store)) {
      const amazonHost = /^(?:m\.media-amazon\.com|(?:ecx|images)\.images-amazon\.com|images-(?:na|eu|fe)\.ssl-images-amazon\.com)$/;
      return amazonHost.test(url.hostname) && /^\/images\/[IW]\//.test(url.pathname) ? url.origin + url.pathname : null;
    }
    const hosts = {
      flipkart: /^rukminim?\d*\.flixcart\.com$/,
      myntra: /^(?:assets\.myntassets\.com|(?:cdn\.)?myntra\.com)$/,
      nykaa: /^(?:images-static\.(?:nykaa|naikaa)\.com|adn-static[12]\.nykaa\.com|cdn\.nykaa\.com)$/,
      adidas: /^(?:assets\.adidas\.com|www\.adidas\.co\.in)$/,
      nike: /^(?:adn-static[12]\.nykaa\.com|static\.nike\.com|prod-assets\.nike\.in)$/,
      reebok: /^imagescdn\.(?:abfrl|reebok)\.in$/,
      puma: /^images\.puma\.com$/,
      "culture-circle": /^culture-circle\.gumlet\.io$/,
      shopsy: /^rukminim?\d*\.flixcart\.com$/,
      ebay: /^i\.ebayimg\.com$/,
      ozon: /^(?:ir-\d+\.)?ozone\.ru$/,
      desertcart: /^(?:m\.media-amazon\.com|images\.desertcart\.com)$/,
      meesho: /^images\.meesho\.com$/,
      temu: /^img(?:-[a-z0-9]{1,8})?\.kwcdn\.com$/
    };
    if (!hosts[store].test(url.hostname)) return null;
    if (store === "meesho" && !url.pathname.startsWith("/images/products/")) return null;
    return url.origin + url.pathname;
  } catch { return null; }
}

export function flipkartDisplayImage(input: string | null | undefined): string | null {
  const image = productImageUrl(input, "flipkart");
  if (!image) return null;
  // Flipkart's resized CDN paths identify the same photo at different dimensions.
  return image.replace(/\/image\/(\d{1,4})\/(\d{1,4})\//, (path, width, height) =>
    +width > 0 && +height > 0 && Math.max(+width, +height) < 832 ? "/image/832/832/" : path);
}

export function reconcile(current: Item[], baseline: boolean, reading: Extract<Reading, { kind: "add" | "snapshot" }>, keepDeliveryFrom?: string) {
  const before = new Map(current.map(item => [item.key, item]));
  let observed: Item[];
  let next: Item[];
  if (reading.kind === "snapshot") {
    observed = next = reading.items.map(item => {
      const previous = before.get(item.key);
      const delivery = previous?.delivery;
      return {
        // Most carts print no date, so a snapshot without one keeps the estimate already found until it passes.
        ...item, url: item.url ?? previous?.url ?? null, imageUrl: item.imageUrl ?? previous?.imageUrl ?? null,
        delivery: !item.delivery && keepDeliveryFrom && delivery && delivery.to >= keepDeliveryFrom ? delivery : item.delivery
      };
    });
  } else {
    const previous = before.get(reading.item.key);
    const item = {
      ...reading.item, variant: reading.item.variant ?? previous?.variant ?? null,
      pricePaise: reading.item.pricePaise ?? previous?.pricePaise ?? null,
      url: reading.item.url ?? previous?.url ?? null,
      imageUrl: reading.item.imageUrl ?? previous?.imageUrl ?? null,
      delivery: reading.item.delivery ?? previous?.delivery ?? null
    };
    observed = [item];
    next = [...current.filter(line => line.key !== item.key), item];
  }
  const changes: Change[] = [];
  for (const item of observed) {
    // Initial imports show the existing cart. Only a separately confirmed add is history on that read.
    if (!baseline && reading.kind === "snapshot" && reading.confirmedAddedKey !== item.key) continue;
    const previous = before.get(item.key);
    if (!previous) changes.push({ kind: "added", item, previousQuantity: null });
    else if (previous.quantity !== item.quantity) {
      changes.push({ kind: "quantity", item, previousQuantity: previous.quantity });
    }
  }
  if (baseline && reading.kind === "snapshot") {
    const nextKeys = new Set(next.map(item => item.key));
    for (const item of current) {
      if (!nextKeys.has(item.key)) changes.push({ kind: "removed", item, previousQuantity: item.quantity });
    }
  }
  return { items: next, baseline: baseline || reading.kind === "snapshot", changes };
}
