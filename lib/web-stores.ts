import { z } from "zod";

/**
 * A "web store" is any shop Cartfolio has no hand-built adapter for. It is identified by its registrable
 * domain (`web:ajio.com`), read by the generic engine or a declarative recipe, and stored like any other cart.
 */
export type WebStoreId = `web:${string}`;
const domainPattern = /^(?=.{3,80}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
export const webDomainSchema = z.string().regex(domainPattern);
export const webStoreId = z.string().refine((value): value is WebStoreId =>
  value.startsWith("web:") && domainPattern.test(value.slice(4)));

export function isWebStore(store: unknown): store is WebStoreId {
  return typeof store === "string" && store.startsWith("web:") && domainPattern.test(store.slice(4));
}

export function webDomain(store: WebStoreId) {
  return store.slice(4);
}

export const maxWebStores = 60;

// Public suffixes with more than one label that shoppers commonly meet. Anything else uses its last two labels.
const multiLabelSuffixes = new Set([
  "co.in", "net.in", "org.in", "firm.in", "gen.in", "ind.in", "co.uk", "org.uk", "me.uk", "com.au", "net.au",
  "co.nz", "co.jp", "ne.jp", "co.kr", "com.cn", "com.hk", "com.tw", "com.sg", "com.my", "com.ph", "co.id",
  "co.th", "com.vn", "com.br", "com.mx", "com.ar", "com.co", "com.pe", "com.tr", "com.sa", "com.eg", "co.za",
  "com.ng", "co.ke", "com.pk", "com.bd", "com.np", "com.lk", "co.il", "com.ua", "com.pl"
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
    return domain ? `web:${domain}` : undefined;
  } catch { return undefined; }
}

export function onDomain(hostname: string, domain: string) {
  return hostname === domain || hostname.endsWith("." + domain);
}

export function webPermissionPatterns(store: WebStoreId) {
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

const keepProductParams = new Set(["variant", "pid", "sku", "skuid", "id", "productid", "itemid", "goods_id", "sku_id"]);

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
  /\.akamaized\.net$/, /\.imgix\.net$/, /\.alicdn\.com$/, /\.ltwebstatic\.com$/, /\.etsystatic\.com$/, /\.bbystatic\.com$/,
  /\.sdlcdn\.com$/, /\.fcglcdn\.com$/, /\.mediadecathlon\.com$/, /^cdn\.grofers\.com$/, /\.bbassets\.com$/, /\.nooncdn\.com$/,
  /\.costco-static\.com$/, /^m\.media-amazon\.com$/, /\.wixstatic\.com$/, /\.squarespace-cdn\.com$/, /\.bigcommerce\.com$/,
  /^i\d\.wp\.com$/, /^res\.cloudinary\.com$/, /\.kwcdn\.com$/, /^assets\.ajio\.com$/, /^rukminim?\d*\.flixcart\.com$/,
  /\.gumlet\.io$/, /\.imagekit\.io$/, /\.cdn\.storyblok\.com$/
];
const keepImageParams = new Set(["v", "width", "w", "h", "height", "wid", "hei", "fmt", "qlt", "format"]);

export function webImageUrl(input: string | null | undefined, domain: string): string | null {
  if (!input) return null;
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.pathname.length > 490) return null;
    if (!onDomain(url.hostname, domain) && !imageCdns.some(pattern => pattern.test(url.hostname))) return null;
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
  badge: optionalSelector,
  addControl: z.string().max(200).nullable().optional(),
  fields: z.object({
    key: optionalSelector, keyAttr: attribute.nullable().optional(),
    name: selector, link: optionalSelector, variant: optionalSelector,
    qty: selector, qtyAttr: attribute.nullable().optional(),
    price: optionalSelector, image: optionalSelector, eta: optionalSelector
  })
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

export type WebGroup = "india-retail" | "india-quick" | "global";
export type WebCatalogEntry = {
  domain: string; name: string; currency: string; group: WebGroup;
  /** Absolute cart URL on the store. */
  cart: string;
  /** Host names the store's pages and cart are served from, used for Chrome site access. */
  hosts: string[];
  /** The cart page is a drawer or needs a delivery location set by the shopper. */
  needsLocation?: boolean;
};

export function catalogEntry(store: WebStoreId | string): WebCatalogEntry | undefined {
  const domain = store.startsWith("web:") ? store.slice(4) : store;
  return webCatalog.find(entry => entry.domain === domain);
}

export function webCartUrl(store: WebStoreId) {
  return catalogEntry(store)?.cart ?? "https://www." + webDomain(store) + "/cart";
}

/** Each catalog store has a bundled logo at `public/retailers/web-<domain>.png`. */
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
  { domain: "blinkit.com", name: "Blinkit", currency: "INR", group: "india-quick", cart: "https://blinkit.com/", hosts: ["blinkit.com"], needsLocation: true },
  { domain: "zepto.com", name: "Zepto", currency: "INR", group: "india-quick", cart: "https://www.zepto.com/", hosts: ["www.zepto.com"], needsLocation: true },
  { domain: "swiggy.com", name: "Swiggy Instamart", currency: "INR", group: "india-quick", cart: "https://www.swiggy.com/instamart/checkout", hosts: ["www.swiggy.com"], needsLocation: true },
  { domain: "bigbasket.com", name: "BigBasket", currency: "INR", group: "india-quick", cart: "https://www.bigbasket.com/basket/", hosts: ["www.bigbasket.com"], needsLocation: true },
  // Global
  { domain: "walmart.com", name: "Walmart", currency: "USD", group: "global", cart: "https://www.walmart.com/cart", hosts: ["www.walmart.com"] },
  { domain: "target.com", name: "Target", currency: "USD", group: "global", cart: "https://www.target.com/cart", hosts: ["www.target.com"] },
  { domain: "bestbuy.com", name: "Best Buy", currency: "USD", group: "global", cart: "https://www.bestbuy.com/cart", hosts: ["www.bestbuy.com"] },
  { domain: "etsy.com", name: "Etsy", currency: "USD", group: "global", cart: "https://www.etsy.com/cart", hosts: ["www.etsy.com"] },
  { domain: "aliexpress.com", name: "AliExpress", currency: "USD", group: "global", cart: "https://www.aliexpress.com/p/shoppingcart/index.html", hosts: ["www.aliexpress.com"] },
  { domain: "shein.com", name: "SHEIN", currency: "USD", group: "global", cart: "https://us.shein.com/cart", hosts: ["us.shein.com", "www.shein.com"] },
  { domain: "noon.com", name: "noon", currency: "AED", group: "global", cart: "https://www.noon.com/uae-en/cart/", hosts: ["www.noon.com"] },
  { domain: "costco.com", name: "Costco", currency: "USD", group: "global", cart: "https://www.costco.com/CheckoutCartDisplayView", hosts: ["www.costco.com"] }
];

export const currencyCodes = ["INR", "USD", "RUB", "EUR", "GBP", "AED", "SAR", "QAR", "KWD", "BHD", "OMR", "JPY", "CNY", "HKD",
  "TWD", "KRW", "SGD", "MYR", "IDR", "THB", "PHP", "VND", "AUD", "NZD", "CAD", "MXN", "BRL", "ARS", "CLP", "COP", "CHF", "SEK",
  "NOK", "DKK", "PLN", "CZK", "HUF", "TRY", "ILS", "EGP", "ZAR", "NGN", "KES", "PKR", "BDT", "LKR", "NPR", "UAH"] as const;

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
