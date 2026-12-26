import { z } from "zod";

/**
 * A "web store" is any shop Cartzz has no hand-built adapter for. It is identified by its registrable
 * domain (`web:ajio.com`), read by the generic engine or a declarative recipe, and stored like any other cart.
 */
export type WebStoreId = `web:${string}`;
const domainPattern = /^(?=.{3,80}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
export const webDomainSchema = z.string().regex(domainPattern);
export const webStoreId = z.custom<WebStoreId>(isWebStore);

export function isWebStore(store: unknown): store is WebStoreId {
  if (typeof store !== "string" || !store.startsWith("web:")) return false;
  const [domain, market, rest] = store.slice(4).split("~");
  return rest === undefined && domainPattern.test(domain) && (market === undefined || /^[a-z]{2}$/.test(market));
}

export function webDomain(store: WebStoreId) {
  return store.slice(4).split("~")[0];
}

export const webMarket = (store: WebStoreId) => store.split("~")[1];

export const maxWebStores = 120;

// Public suffixes with more than one label that shoppers commonly meet. Anything else uses its last two labels.
const multiLabelSuffixes = new Set([
  "co.in", "net.in", "org.in", "firm.in", "gen.in", "ind.in", "co.uk", "org.uk", "me.uk", "com.au", "net.au",
  "co.nz", "co.jp", "ne.jp", "co.kr", "com.cn", "com.hk", "com.tw", "com.sg", "com.my", "com.ph", "co.id",
  "co.th", "com.vn", "com.br", "com.mx", "com.ar", "com.co", "com.pe", "com.tr", "com.sa", "com.eg", "co.za",
  "com.ng", "co.ke", "com.pk", "com.bd", "com.np", "com.lk", "co.il", "com.ua", "com.pl", "com.be",
  "co.cr", "com.gt", "com.sv", "com.hn", "com.ni", "com.kw", "com.qa", "com.bh", "com.om", "com.jo"
]);

export function registrableDomain(hostname: string): string | null {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (!domainPattern.test(host) || /^\d+(?:\.\d+){3}$/.test(host)) return null;
  const labels = host.split(".");
  const suffixLabels = labels.length >= 3 && multiLabelSuffixes.has(labels.slice(-2).join(".")) ? 2 : 1;
  if (labels.length <= suffixLabels) return null;
  return labels.slice(-(suffixLabels + 1)).join(".");
}

export function webStoreFor(input: string): WebStoreId | undefined {
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return undefined;
    const domain = registrableDomain(url.hostname);
    if (!domain) return undefined;
    const market = storefrontMarket(url, domain);
    return market && market !== sharedStorefronts[domain]?.defaultMarket ? `web:${domain}~${market}` : `web:${domain}`;
  } catch { return undefined; }
}

export function onDomain(hostname: string, domain: string) {
  return hostname === domain || hostname.endsWith("." + domain);
}

export function webPermissionPatterns(store: WebStoreId) {
  const entry = allWebStorefronts.find(entry => catalogStoreId(entry) === store);
  if (entry) return [...new Set(entry.hosts.flatMap(host =>
    (host.startsWith("www.") ? [host, host.slice(4)] : [host]).map(name => "https://" + name + "/*")))];
  const domain = webDomain(store);
  return ["https://" + domain + "/*", "https://*." + domain + "/*"];
}

/** "shop.example.co.in" → "Example" when nothing better is known. */
export function prettyDomain(domain: string) {
  const label = domain.split(".")[0] ?? domain;
  return label.split("-").filter(Boolean).map(part => part[0].toUpperCase() + part.slice(1)).join(" ") || domain;
}

export function cleanStoreName(name: unknown, domain: string) {
  if (typeof name !== "string") return prettyDomain(domain);
  // Titles often look like "Buy shoes online | Store" — keep the shortest meaningful segment.
  const parts = name.normalize("NFKC").replace(/[\u0000-\u001f<>]/g, "").split(/\s[|–—-]\s|\s:\s/).map(part => part.trim()).filter(Boolean);
  const best = parts.sort((a, b) => a.length - b.length)[0];
  return best && best.length <= 60 ? best : prettyDomain(domain);
}

const keepProductParams = new Set(["variant", "var", "pid", "sku", "skuid", "id", "productid", "itemid", "goods_id", "sku_id"]);

export function webProductUrl(input: string | null | undefined, domain: string): string | null {
  if (!input) return null;
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" || url.port || url.username || url.password || !onDomain(url.hostname, domain)) return null;
    if (url.pathname.length > 400) return null;
    const params = new URLSearchParams();
    for (const [key, value] of url.searchParams) {
      if (keepProductParams.has(key.toLowerCase()) && /^[\w.-]{1,60}$/.test(value)) params.set(key, value);
    }
    const query = params.size ? "?" + params : "";
    return (url.origin + url.pathname + query).slice(0, 550);
  } catch { return null; }
}

// Image CDNs that stores commonly serve product photos from. A photo on the store's own domain is always allowed.
const imageCdns = [
  /^cdn\.shopify\.com$/, /\.myshopify\.com$/, /\.scene7\.com$/, /\.walmartimages\.com$/, /\.cloudfront\.net$/,
  /\.akamaized\.net$/, /\.imgix\.net$/, /\.alicdn\.com$/, /\.aliexpress-media\.com$/, /\.ltwebstatic\.com$/, /\.etsystatic\.com$/, /\.bbystatic\.com$/,
  /\.sdlcdn\.com$/, /\.fcglcdn\.com$/, /\.mediadecathlon\.com$/, /^cdn\.grofers\.com$/, /\.bbassets\.com$/, /\.nooncdn\.com$/,
  /\.costco-static\.com$/, /^m\.media-amazon\.com$/, /\.wixstatic\.com$/, /\.squarespace-cdn\.com$/, /\.bigcommerce\.com$/,
  /^i\d\.wp\.com$/, /^res\.cloudinary\.com$/, /\.kwcdn\.com$/, /^assets\.ajio\.com$/, /^rukminim?\d*\.flixcart\.com$/,
  /\.gumlet\.io$/, /\.imagekit\.io$/, /\.cdn\.storyblok\.com$/, /^i\.ebayimg\.com$/,
  /^(?:images-(?:na|eu|fe)\.ssl-images-amazon\.com|(?:ecx|images)\.images-amazon\.com)$/,
  /^static\.nike\.com$/, /^images\.puma\.com$/, /^assets\.adidas\.com$/, /^multimedia\.bbycastatic\.ca$/,
  /^media\.sephora\.eu$/, /^cdn1\.feelunique\.com$/, /^image-optimizer-reg\.production\.sephora-asia\.net$/
];
const keepImageParams = new Set(["v", "width", "w", "h", "height", "wid", "hei", "fmt", "qlt", "format"]);
const retailerImageHost: Readonly<Record<string, string>> = { "zepto.com": "cdn.zeptonow.com" };

export function webImageUrl(input: string | null | undefined, domain: string): string | null {
  if (!input) return null;
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.pathname.length > 490) return null;
    if (!onDomain(url.hostname, domain) && url.hostname !== retailerImageHost[domain] &&
        !imageCdns.some(pattern => pattern.test(url.hostname))) return null;
    if (/\.(?:svg|gif|html?|js)$/i.test(url.pathname)) return null;
    const params = new URLSearchParams();
    for (const [key, value] of url.searchParams) {
      if (keepImageParams.has(key.toLowerCase()) && /^[\w.-]{1,24}$/.test(value)) params.set(key, value);
    }
    return (url.origin + url.pathname + (params.size ? "?" + params : "")).slice(0, 600);
  } catch { return null; }
}

/**
 * A declarative cart reader. Selectors are CSS; `fields` are relative to each row. A recipe either reads the
 * cart page's DOM or a same-origin JSON cart endpoint. Recipes hold no shopper data and can be shared.
 */
const selector = z.string().trim().min(1).max(300).refine(value => !/[<{}]|javascript:/i.test(value));
const attribute = z.string().regex(/^[a-z][a-z0-9_:-]{0,40}$/);
const optionalSelector = selector.nullable().optional();
const jsonPath = z.string().regex(/^[\w$-]+(?:\.[\w$-]+){0,8}$/);
const rowFields = z.object({
  key: optionalSelector, keyAttr: attribute.nullable().optional(),
  name: selector, link: optionalSelector, variant: optionalSelector,
  /** Shown before the name, for stores that print the brand on a line of its own. */
  brand: optionalSelector,
  qty: selector, qtyAttr: attribute.nullable().optional(),
  /** For stores that leave the quantity box out of one-of-a-kind lines. Elsewhere a missing quantity means a half-loaded row. */
  qtyDefault: z.literal(1).optional(),
  price: optionalSelector, image: optionalSelector, eta: optionalSelector,
  /** The reduced price inside a row, read before `price` when the store shows both. */
  salePrice: optionalSelector,
  /** The row's price covers every unit, so it is divided by the quantity. */
  priceIsTotal: z.literal(true).optional()
});
export type RowFields = z.infer<typeof rowFields>;
export const domRecipe = z.object({
  version: z.literal(1),
  cartUrl: z.string().regex(/^\/[^\s]{0,200}$/).nullable().optional(),
  cartPath: z.string().max(200).nullable().optional().refine(value => {
    if (!value) return true;
    try { new RegExp(value); return true; } catch { return false; }
  }),
  root: optionalSelector,
  rows: selector,
  empty: optionalSelector,
  loading: optionalSelector,
  /** The cart's own count of lines, not units. When it is shown, that many rows must load before they are recorded. */
  count: optionalSelector,
  /** The cart's own count of units. Rows whose quantities add up to anything else are still being updated. */
  units: optionalSelector,
  badge: optionalSelector,
  /**
   * Markup found only on this store's own cart. While it is on the page, nothing but the recipe may read the cart, so
   * a cart that fails to load is reported instead of its suggestions being recorded.
   */
  owns: optionalSelector,
  /** The store can show an empty cart while its header still counts items. Such a page is not believed. */
  emptyNeedsBadge: z.literal(true).optional(),
  /** For a site that sells in several currencies with the same symbol: the first match names the one in use. */
  currencies: z.array(z.object({ selector, currency: z.string().regex(/^[A-Z]{3}$/) })).max(10).optional(),
  addControl: z.string().max(200).nullable().optional(),
  /** Saved-for-later rows shown on the cart page, outside the cart itself. */
  saved: z.object({ rows: selector, fields: rowFields }).nullable().optional(),
  fields: rowFields
});
export const jsonRecipe = z.object({
  version: z.literal(1),
  cartUrl: z.string().regex(/^\/[^\s]{0,200}$/).nullable().optional(),
  cartPath: z.string().max(200).nullable().optional(),
  badge: optionalSelector,
  addControl: z.string().max(200).nullable().optional(),
  json: z.object({
    url: z.string().regex(/^\/[^\s]{0,300}$/),
    items: jsonPath,
    currency: jsonPath.nullable().optional(),
    priceUnit: z.enum(["minor", "major"]),
    fields: z.object({
      key: jsonPath, name: jsonPath, qty: jsonPath, variant: jsonPath.nullable().optional(),
      price: jsonPath.nullable().optional(), url: jsonPath.nullable().optional(), image: jsonPath.nullable().optional()
    })
  })
});
export const recipeSchema = z.union([jsonRecipe, domRecipe]);
export type DomRecipe = z.infer<typeof domRecipe>;
export type JsonRecipe = z.infer<typeof jsonRecipe>;
export type Recipe = z.infer<typeof recipeSchema>;

export type WebGroup = "india-retail" | "india-quick" | "global" | "regional";
/** Stores with a site in many countries. The popup shows each as one switch with its regions inside. */
export const regionalRetailers = ["walmart", "target", "bestbuy", "adidas", "sephora"] as const;
export type RegionalRetailer = typeof regionalRetailers[number];
export const regionalRetailerNames: Record<RegionalRetailer, string> =
  { walmart: "Walmart", target: "Target", bestbuy: "Best Buy", adidas: "Adidas worldwide", sephora: "Sephora" };
export type WebCatalogEntry = {
  domain: string; name: string; currency: string; group: WebGroup;
  /** Absolute cart URL on the store. */
  cart: string;
  /** Host names the store's pages and cart are served from, used for Chrome site access. */
  hosts: string[];
  /** The shopper needs to set a delivery location on the retailer. */
  needsLocation?: boolean;
  /** The storefront opens its cart from a header control. */
  cartDrawer?: true;
  market?: string;
  logo?: string;
  primary?: RegionalRetailer;
};

export function catalogEntry(store: WebStoreId | string): WebCatalogEntry | undefined {
  const id = store.startsWith("web:") ? store : "web:" + store;
  const known = allWebStorefronts.find(entry => catalogStoreId(entry) === id);
  if (known || !isWebStore(id)) return known;
  const market = webMarket(id);
  const domain = webDomain(id);
  const region = market && sharedStorefronts[domain];
  if (!region || !market || (domain === "noon.com" && !["ae", "sa", "eg"].includes(market))) return undefined;
  return { domain, market, name: `${region.name} ${marketName(market)}`, currency: marketCurrency(market) ?? "USD",
    group: "regional", cart: region.cart(market), hosts: [new URL(region.cart(market)).hostname], logo: region.logo };
}

export const catalogStoreId = (entry: WebCatalogEntry): WebStoreId =>
  `web:${entry.domain}${entry.market ? "~" + entry.market : ""}`;

export function webCartUrl(store: WebStoreId) {
  return catalogEntry(store)?.cart ?? "https://www." + webDomain(store) + "/cart";
}

/** Each catalog store has a bundled logo at `public/retailers/<logo>.png`, or `web-<domain>.png` when it names none. */
export const webCatalog: WebCatalogEntry[] = [
  // India: fashion, electronics and home
  { domain: "ajio.com", name: "AJIO", currency: "INR", group: "india-retail", cart: "https://www.ajio.com/cart", hosts: ["www.ajio.com"] },
  { domain: "tatacliq.com", name: "Tata CLiQ", currency: "INR", group: "india-retail", cart: "https://www.tatacliq.com/cart", hosts: ["www.tatacliq.com"] },
  { domain: "croma.com", name: "Croma", currency: "INR", group: "india-retail", cart: "https://www.croma.com/cart", hosts: ["www.croma.com"] },
  { domain: "reliancedigital.in", name: "Reliance Digital", currency: "INR", group: "india-retail", cart: "https://www.reliancedigital.in/cart", hosts: ["www.reliancedigital.in"] },
  { domain: "jiomart.com", name: "JioMart", currency: "INR", group: "india-retail", cart: "https://www.jiomart.com/checkout/cart", hosts: ["www.jiomart.com"] },
  { domain: "snapdeal.com", name: "Snapdeal", currency: "INR", group: "india-retail", cart: "https://www.snapdeal.com/cart", hosts: ["www.snapdeal.com"] },
  { domain: "firstcry.com", name: "FirstCry", currency: "INR", group: "india-retail", cart: "https://checkout.firstcry.com/pay", hosts: ["www.firstcry.com", "checkout.firstcry.com"] },
  { domain: "lenskart.com", name: "Lenskart", currency: "INR", group: "india-retail", cart: "https://www.lenskart.com/cart", hosts: ["www.lenskart.com"] },
  { domain: "decathlon.in", name: "Decathlon", currency: "INR", group: "india-retail", cart: "https://www.decathlon.in/cart", hosts: ["www.decathlon.in"] },
  { domain: "ikea.com", name: "IKEA", currency: "INR", group: "india-retail", cart: "https://www.ikea.com/in/en/shoppingcart/", hosts: ["www.ikea.com"] },
  // India: quick commerce and grocery
  { domain: "blinkit.com", name: "Blinkit", currency: "INR", group: "india-quick", cart: "https://blinkit.com/#cartfolio-cart", hosts: ["blinkit.com"], needsLocation: true, cartDrawer: true },
  { domain: "zepto.com", name: "Zepto", currency: "INR", group: "india-quick", cart: "https://www.zepto.com/#cartfolio-cart", hosts: ["www.zepto.com"], needsLocation: true, cartDrawer: true },
  { domain: "swiggy.com", name: "Swiggy Instamart", currency: "INR", group: "india-quick", cart: "https://www.swiggy.com/instamart/checkout", hosts: ["www.swiggy.com"], needsLocation: true },
  { domain: "bigbasket.com", name: "BigBasket", currency: "INR", group: "india-quick", cart: "https://www.bigbasket.com/basket/", hosts: ["www.bigbasket.com"], needsLocation: true },
  // Global
  { domain: "walmart.com", name: "Walmart US", currency: "USD", group: "global", cart: "https://www.walmart.com/cart", hosts: ["www.walmart.com"], primary: "walmart" },
  { domain: "target.com", name: "Target US", currency: "USD", group: "global", cart: "https://www.target.com/cart", hosts: ["www.target.com"], primary: "target" },
  { domain: "bestbuy.com", name: "Best Buy US", currency: "USD", group: "global", cart: "https://www.bestbuy.com/cart", hosts: ["www.bestbuy.com"], primary: "bestbuy" },
  { domain: "etsy.com", name: "Etsy", currency: "USD", group: "global", cart: "https://www.etsy.com/cart", hosts: ["www.etsy.com"] },
  { domain: "aliexpress.com", name: "AliExpress", currency: "USD", group: "global", cart: "https://www.aliexpress.com/p/shoppingcart/index.html",
    hosts: ["www", "es", "fr", "de", "pt", "it", "nl", "pl", "ja", "ko", "ar", "he", "tr", "th", "vi", "id"].map(name => name + ".aliexpress.com") },
  { domain: "shein.com", name: "SHEIN", currency: "USD", group: "global", cart: "https://us.shein.com/cart", hosts: ["us.shein.com", "www.shein.com"] },
  { domain: "noon.com", name: "noon", currency: "AED", group: "global", cart: "https://www.noon.com/uae-en/cart/", hosts: ["www.noon.com"] },
  { domain: "costco.com", name: "Costco", currency: "USD", group: "global", cart: "https://www.costco.com/CheckoutCartDisplayView", hosts: ["www.costco.com"] }
];

export const currencyCodes = ["INR", "USD", "RUB", "EUR", "GBP", "AED", "SAR", "QAR", "KWD", "BHD", "OMR", "JPY", "CNY", "HKD",
  "TWD", "KRW", "SGD", "MYR", "IDR", "THB", "PHP", "VND", "AUD", "NZD", "CAD", "MXN", "BRL", "ARS", "CLP", "COP", "CRC", "GTQ", "HNL", "NIO", "CHF", "SEK",
  "NOK", "DKK", "PLN", "CZK", "HUF", "TRY", "ILS", "EGP", "ZAR", "NGN", "KES", "PKR", "BDT", "LKR", "NPR", "UAH",
  "RON", "ISK", "GEL", "KZT", "JOD", "MAD", "MUR", "PEN"] as const;

type CurrencyCode = typeof currencyCodes[number];
const marketCurrencies: Record<string, CurrencyCode> = {
  us: "USD", ca: "CAD", mx: "MXN", br: "BRL", ar: "ARS", cl: "CLP", co: "COP", gb: "GBP", uk: "GBP",
  cr: "CRC", gt: "GTQ", sv: "USD", hn: "HNL", ni: "NIO",
  de: "EUR", fr: "EUR", it: "EUR", es: "EUR", pt: "EUR", nl: "EUR", be: "EUR", at: "EUR", ie: "EUR", fi: "EUR",
  gr: "EUR", sk: "EUR", si: "EUR", hr: "EUR", lt: "EUR", lv: "EUR", ee: "EUR", lu: "EUR",
  ch: "CHF", se: "SEK", no: "NOK", dk: "DKK", pl: "PLN", cz: "CZK", hu: "HUF", tr: "TRY", ua: "UAH", ru: "RUB",
  in: "INR", cn: "CNY", hk: "HKD", jp: "JPY", kr: "KRW", tw: "TWD", sg: "SGD", my: "MYR", id: "IDR", th: "THB",
  ph: "PHP", vn: "VND", au: "AUD", nz: "NZD", ae: "AED", sa: "SAR", eg: "EGP", za: "ZAR", il: "ILS", qa: "QAR",
  kw: "KWD", bh: "BHD", om: "OMR", ng: "NGN", ke: "KES", pk: "PKR", bd: "BDT", lk: "LKR", np: "NPR",
  bg: "EUR", cy: "EUR", mt: "EUR", ro: "RON", is: "ISK", ge: "GEL", kz: "KZT", jo: "JOD", ma: "MAD", mu: "MUR", pe: "PEN"
};

export function marketCurrency(market: string | undefined) {
  return market && Object.hasOwn(marketCurrencies, market) ? marketCurrencies[market] : undefined;
}

export function defaultCurrencyMarket(currency: CurrencyCode) {
  return Object.keys(marketCurrencies).find(market => marketCurrencies[market] === currency);
}

export function storefrontCurrency(store: WebStoreId) {
  return marketCurrency(webMarket(store)) ?? marketCurrency(webDomain(store).split(".").at(-1));
}

// Stores on a .com that ship worldwide, so their domain says nothing about where the shopper is.
const worldwide = new Set(["etsy.com", "aliexpress.com"]);
/** The country a web store sells in, when its address or catalog entry says so. */
export function storeMarket(store: WebStoreId) {
  const domain = webDomain(store);
  const market = webMarket(store) ?? domain.split(".").at(-1);
  if (marketCurrency(market)) return market === "uk" ? "gb" : market;
  const currency = worldwide.has(domain) ? undefined : catalogEntry(store)?.currency;
  return currency === "INR" ? "in" : currency === "USD" ? "us" : currency === "AED" ? "ae" : undefined;
}

const countryNames = new Intl.DisplayNames("en", { type: "region" });
export function marketName(market: string) {
  return countryNames.of((market === "uk" ? "gb" : market).toUpperCase()) ?? market.toUpperCase();
}

type SharedStorefront = { name: string; logo: string; defaultMarket: string; source: "path" | "host" | "either";
  cart: (market: string) => string };
const nativeLanguage: Record<string, string> = { de: "de", es: "es", fr: "fr", it: "it", jp: "ja", mx: "es", br: "pt",
  se: "sv", no: "no", dk: "da", fi: "fi", pl: "pl", cz: "cs", nl: "nl", kr: "ko", tw: "zh", pt: "pt", tr: "tr" };
const sharedStorefronts: Record<string, SharedStorefront> = {
  "nike.com": { name: "Nike", logo: "nike", defaultMarket: "us", source: "path",
    cart: market => `https://www.nike.com${market === "us" ? "" : "/" + market}/cart` },
  "ikea.com": { name: "IKEA", logo: "web-ikea.com", defaultMarket: "in", source: "path",
    cart: market => `https://www.ikea.com/${market}/${nativeLanguage[market] ?? "en"}/shoppingcart/` },
  "puma.com": { name: "PUMA", logo: "puma", defaultMarket: "us", source: "either",
    cart: market => `https://${market === "gb" ? "uk" : market}.puma.com/${market === "gb" ? "uk" : market}/${nativeLanguage[market] ?? "en"}/cart` },
  "shein.com": { name: "SHEIN", logo: "web-shein.com", defaultMarket: "us", source: "either",
    cart: market => `https://${market === "gb" ? "uk" : market}.shein.com/cart` },
  "noon.com": { name: "noon", logo: "web-noon.com", defaultMarket: "ae", source: "path",
    cart: market => `https://www.noon.com/${({ ae: "uae", sa: "saudi", eg: "egypt" } as Record<string, string>)[market]}-en/cart/` },
  "sephora.me": { name: "Sephora", logo: "sephora", defaultMarket: "ae", source: "path",
    cart: market => `https://www.sephora.me/${market}-en/basket` },
  "desertcart.com": { name: "Desertcart", logo: "desertcart", defaultMarket: "us", source: "host",
    cart: market => market === "ca" ? "https://canada.desertcart.com/#cartfolio-cart" : "https://www.desertcart.com/#cartfolio-cart" }
};

function storefrontMarket(url: URL, domain: string) {
  const region = sharedStorefronts[domain];
  if (!region) return undefined;
  const host = url.hostname.slice(0, -domain.length).split(".")[0];
  const path = url.pathname.split("/")[1]?.toLowerCase();
  if (domain === "noon.com") return ({ uae: "ae", saudi: "sa", egypt: "eg" } as Record<string, string>)[path?.split("-")[0]];
  if (domain === "desertcart.com") return host === "canada" ? "ca" : undefined;
  const raw = region.source !== "path" && marketCurrency(host) ? host
    : region.source !== "host" ? path?.match(/^([a-z]{2})(?:-[a-z]{2})?$/)?.[1] : undefined;
  return marketCurrency(raw) ? (raw === "uk" ? "gb" : raw) : undefined;
}

const shortNames: Record<string, string> = { us: "US", gb: "UK", ae: "UAE", hk: "Hong Kong", tr: "Turkey" };
function storefronts(primary: RegionalRetailer, name: string, logo: string,
  sites: readonly (readonly [domain: string, market: string, cartPath: string])[]): WebCatalogEntry[] {
  return sites.map(([domain, market, path]) => ({ domain, name: name + " " + (shortNames[market] ?? marketName(market)),
    currency: marketCurrencies[market], group: "regional", cart: "https://www." + domain + path, hosts: ["www." + domain], logo, primary }));
}

// Every country with its own Adidas shop. India (adidas.co.in) is a dedicated store.
const adidasStorefronts = storefronts("adidas", "Adidas", "adidas", [
  ["adidas.com", "us", "/us/cart"], ["adidas.ca", "ca", "/en/cart"], ["adidas.co.uk", "gb", "/cart"], ["adidas.mx", "mx", "/cart"],
  ["adidas.com.br", "br", "/cart"], ["adidas.com.ar", "ar", "/cart"], ["adidas.cl", "cl", "/cart"], ["adidas.co", "co", "/cart"],
  ["adidas.pe", "pe", "/cart"], ["adidas.de", "de", "/cart"], ["adidas.fr", "fr", "/cart"], ["adidas.es", "es", "/cart"],
  ["adidas.it", "it", "/cart"], ["adidas.nl", "nl", "/cart"], ["adidas.be", "be", "/en/cart"], ["adidas.at", "at", "/cart"],
  ["adidas.ch", "ch", "/en/cart"], ["adidas.ie", "ie", "/cart"], ["adidas.pt", "pt", "/cart"], ["adidas.gr", "gr", "/cart"],
  ["adidas.pl", "pl", "/cart"], ["adidas.cz", "cz", "/cart"], ["adidas.sk", "sk", "/cart"], ["adidas.hu", "hu", "/cart"],
  ["adidas.ro", "ro", "/cart"], ["adidas.se", "se", "/cart"], ["adidas.no", "no", "/cart"], ["adidas.dk", "dk", "/cart"],
  ["adidas.fi", "fi", "/cart"], ["adidas.com.tr", "tr", "/tr/cart"], ["adidas.co.il", "il", "/cart"], ["adidas.co.za", "za", "/cart"],
  ["adidas.ae", "ae", "/en/cart"], ["adidas.sa", "sa", "/en/cart"], ["adidas.qa", "qa", "/en/cart"], ["adidas.bh", "bh", "/en/cart"],
  ["adidas.com.kw", "kw", "/en/cart"], ["adidas.jo", "jo", "/en/cart"], ["adidas.com.au", "au", "/cart"], ["adidas.co.nz", "nz", "/cart"],
  ["adidas.com.sg", "sg", "/cart"], ["adidas.com.my", "my", "/en/cart"], ["adidas.co.th", "th", "/th/cart"], ["adidas.co.id", "id", "/id/cart"],
  ["adidas.com.ph", "ph", "/cart"], ["adidas.com.vn", "vn", "/vi/cart"], ["adidas.jp", "jp", "/cart"], ["adidas.co.kr", "kr", "/cart"],
  ["adidas.com.hk", "hk", "/cart"]
]);

// The United States and Canada share one site and one basket. The Gulf shares sephora.me, with the country in its path.
const sephoraStorefronts: WebCatalogEntry[] = [
  { domain: "sephora.com", name: "Sephora US & Canada", currency: "USD", group: "regional", cart: "https://www.sephora.com/basket",
    hosts: ["www.sephora.com"], logo: "sephora", primary: "sephora" },
  ...storefronts("sephora", "Sephora", "sephora", [
    ["sephora.co.uk", "gb", "/shop/basket"], ["sephora.fr", "fr", "/panier"], ["sephora.de", "de", "/warenkorb"], ["sephora.es", "es", "/cesta"],
    ["sephora.it", "it", "/carrello"], ["sephora.pt", "pt", "/carrinho"], ["sephora.gr", "gr", "/kalathi-agoron"], ["sephora.pl", "pl", "/koszyk"],
    ["sephora.cz", "cz", "/kosik"], ["sephora.ro", "ro", "/cos-de-cumparaturi"], ["sephora.dk", "dk", "/varekurv"], ["sephora.se", "se", "/varukorg"],
    ["sephora.ch", "ch", "/fr/panier"], ["sephora.com.tr", "tr", "/sepetim"], ["sephora.com.br", "br", "/checkout/cart/"], ["sephora.com.mx", "mx", "/cart/"],
    ["sephora.com.au", "au", "/cart"], ["sephora.nz", "nz", "/cart"], ["sephora.sg", "sg", "/cart"], ["sephora.my", "my", "/cart"],
    ["sephora.co.th", "th", "/cart"], ["sephora.co.id", "id", "/cart"], ["sephora.ph", "ph", "/cart"], ["sephora.hk", "hk", "/cart"]
  ]),
  { domain: "sephora.in", name: "Sephora India", currency: "INR", group: "regional", cart: "https://sephora.in/cart",
    hosts: ["www.sephora.in", "sephora.in"], logo: "sephora", primary: "sephora" },
  ...(["ae", "sa", "qa", "kw", "bh", "om"] as const).map((market): WebCatalogEntry => ({ domain: "sephora.me", ...(market === "ae" ? {} : { market }),
    name: "Sephora " + (shortNames[market] ?? marketName(market)), currency: marketCurrencies[market], group: "regional",
    cart: sharedStorefronts["sephora.me"].cart(market), hosts: ["www.sephora.me"], logo: "sephora", primary: "sephora" }))
];

const regionalWebStorefronts: WebCatalogEntry[] = [
  { domain: "nike.com", name: "Nike US", currency: "USD", group: "regional", cart: "https://www.nike.com/cart", hosts: ["www.nike.com"], logo: "nike" },
  { domain: "puma.com", name: "PUMA US", currency: "USD", group: "regional", cart: "https://us.puma.com/us/en/cart", hosts: ["us.puma.com"], logo: "puma" },
  ...adidasStorefronts,
  ...sephoraStorefronts,
  { domain: "reebok.com", name: "Reebok US", currency: "USD", group: "regional", cart: "https://www.reebok.com/cart", hosts: ["www.reebok.com"], logo: "reebok" },
  { domain: "reebok.ca", name: "Reebok Canada", currency: "CAD", group: "regional", cart: "https://reebok.ca/cart", hosts: ["reebok.ca"], logo: "reebok" },
  { domain: "walmart.ca", name: "Walmart Canada", currency: "CAD", group: "regional", cart: "https://www.walmart.ca/en/cart", hosts: ["www.walmart.ca"], logo: "web-walmart.com", primary: "walmart" },
  { domain: "walmart.com.mx", name: "Walmart Mexico", currency: "MXN", group: "regional", cart: "https://www.walmart.com.mx/cart", hosts: ["www.walmart.com.mx"], logo: "web-walmart.com", primary: "walmart" },
  ...([
    ["walmart.co.cr", "Costa Rica", "CRC"], ["walmart.com.sv", "El Salvador", "USD"],
    ["walmart.com.gt", "Guatemala", "GTQ"], ["walmart.com.hn", "Honduras", "HNL"], ["walmart.com.ni", "Nicaragua", "NIO"]
  ] as const).map(([domain, country, currency]): WebCatalogEntry => ({
    domain, name: "Walmart " + country, currency, group: "regional", cart: "https://www." + domain + "/checkout/#/cart",
    hosts: ["www." + domain], logo: "web-walmart.com", primary: "walmart"
  })),
  { domain: "lider.cl", name: "Walmart Chile (Lider)", currency: "CLP", group: "regional", cart: "https://www.lider.cl/cart", hosts: ["www.lider.cl"], logo: "web-walmart.com", primary: "walmart" },
  { domain: "target.com.au", name: "Target Australia", currency: "AUD", group: "regional", cart: "https://www.target.com.au/spc/basket/", hosts: ["www.target.com.au"], logo: "web-target.com", primary: "target" },
  { domain: "bestbuy.ca", name: "Best Buy Canada", currency: "CAD", group: "regional", cart: "https://www.bestbuy.ca/en-ca/basket", hosts: ["www.bestbuy.ca"], logo: "web-bestbuy.com", primary: "bestbuy" },
  { domain: "costco.ca", name: "Costco Canada", currency: "CAD", group: "regional", cart: "https://www.costco.ca/CheckoutCartDisplayView", hosts: ["www.costco.ca"], logo: "web-costco.com" },
  // AliExpress sends shoppers in the United States to its own domain.
  { domain: "aliexpress.us", name: "AliExpress US", currency: "USD", group: "regional", cart: "https://www.aliexpress.us/p/shoppingcart/index.html", hosts: ["www.aliexpress.us"], logo: "web-aliexpress.com" },
  ...([
    ["ebay.ca", "Canada", "CAD"], ["ebay.co.uk", "UK", "GBP"], ["ebay.com.au", "Australia", "AUD"], ["ebay.de", "Germany", "EUR"],
    ["ebay.fr", "France", "EUR"], ["ebay.it", "Italy", "EUR"], ["ebay.es", "Spain", "EUR"]
  ] as const).map(([domain, country, currency]): WebCatalogEntry => ({
    domain, name: "eBay " + country, currency, group: "regional", cart: `https://cart.${domain}/`,
    hosts: ["www." + domain, "cart." + domain], logo: "ebay"
  })),
  { domain: "desertcart.com", name: "Desertcart US", currency: "USD", group: "regional", cart: "https://www.desertcart.com/#cartfolio-cart", hosts: ["www.desertcart.com"], logo: "desertcart" },
  { domain: "shein.com", market: "ca", name: "SHEIN Canada", currency: "CAD", group: "regional", cart: "https://ca.shein.com/cart", hosts: ["ca.shein.com"], logo: "web-shein.com" },
  ...([["nike.com", "ca"], ["puma.com", "ca"], ["ikea.com", "us"], ["ikea.com", "ca"], ["ikea.com", "gb"], ["desertcart.com", "ca"],
    ["nike.com", "gb"], ["noon.com", "sa"], ["noon.com", "eg"]] as const).map(([domain, market]): WebCatalogEntry => {
    const source = sharedStorefronts[domain];
    const cart = source.cart(market);
    return { domain, market, cart, name: `${source.name} ${marketName(market)}`, currency: marketCurrencies[market],
      group: "regional", hosts: [new URL(cart).hostname], logo: source.logo };
  }),
  ...(["mx", "br", "fr", "it", "es", "nl", "se", "pl", "tr", "jp", "au", "sg", "sa", "eg", "za", "be", "ie"] as const).map(market => {
    const prefix = ({ mx: "com.", br: "com.", tr: "com.", jp: "co.", au: "com.", za: "co.", be: "com." } as Record<string, string>)[market] ?? "";
    const domain = "amazon." + prefix + market;
    return { domain, name: `Amazon ${marketName(market)}`, currency: marketCurrencies[market], group: "regional" as const,
      cart: `https://www.${domain}/gp/cart/view.html`, hosts: [`www.${domain}`], logo: "amazon" };
  })
];

export const allWebStorefronts = [...webCatalog, ...regionalWebStorefronts];
export const defaultWebStores = allWebStorefronts.map(catalogStoreId);
export const retailerRegions = (retailer: RegionalRetailer) => allWebStorefronts.filter(entry => entry.primary === retailer);

const digitCache = new Map<string, number>();
/** Decimal places of a currency's minor unit (JPY 0, USD 2, KWD 3). */
export function minorDigits(currency: string) {
  let digits = digitCache.get(currency);
  if (digits === undefined) {
    try { digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2; }
    catch { digits = 2; }
    digitCache.set(currency, digits);
  }
  return digits;
}

export function toMinor(amount: number, currency: string) {
  return Math.round(amount * 10 ** minorDigits(currency));
}
