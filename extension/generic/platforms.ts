import type { Item, PriceCurrency } from "../../lib/cart";
import { toMinor } from "../../lib/web-stores";
import { currencyOf, safeKey, tidy } from "./dom";

/**
 * Shop platforms that expose the shopper's own cart as same-origin JSON. A content script's fetch runs with
 * the page's origin and cookies, so the cart can be read in full without a background tab.
 */
export type Platform = "shopify" | "woocommerce" | "magento" | "bigcommerce";
export type PlatformCart = { platform: Platform; items: Item[] };

export function detectPlatform(doc: Document = document): Platform | null {
  const has = (css: string) => !!doc.querySelector(css);
  if (has("link[href*='cdn.shopify.com'], script[src*='cdn.shopify.com'], meta[name='shopify-checkout-api-token'], meta[name='shopify-digital-wallet'], #shopify-features")) return "shopify";
  if (has("link[href*='cdn11.bigcommerce.com'], script[src*='bigcommerce.com/s-'], link[href*='bigcommerce.com/s-']")) return "bigcommerce";
  if (doc.body?.classList.contains("woocommerce") || doc.body?.classList.contains("woocommerce-page")
      || has("script[src*='/woocommerce/'], link[href*='/woocommerce/'], script[id^='wc-']")) return "woocommerce";
  if (has("script[type='text/x-magento-init'], [data-mage-init]")) return "magento";
  return null;
}

function wooBase(doc: Document) {
  const api = doc.querySelector("link[rel='https://api.w.org/']")?.getAttribute("href");
  try { return api ? new URL(api, location.href) : new URL("/wp-json/", location.href); } catch { return new URL("/wp-json/", location.href); }
}

export function platformEndpoint(platform: Platform, doc: Document = document): string {
  if (platform === "shopify") {
    const locale = location.pathname.match(/^\/([a-z]{2}(?:-[a-z]{2})?)(?:\/|$)/i)?.[1];
    return new URL((locale ? "/" + locale : "") + "/cart.js", location.href).href;
  }
  if (platform === "woocommerce") return new URL("wc/store/v1/cart", wooBase(doc)).href;
  if (platform === "magento") return new URL("/customer/section/load/?sections=cart&force_new_section_timestamp=true", location.href).href;
  return new URL("/api/storefront/carts?include=lineItems.physicalItems.options,lineItems.digitalItems.options", location.href).href;
}

export async function fetchPlatformCart(platform: Platform, fallback: PriceCurrency, signal?: AbortSignal): Promise<PlatformCart | null> {
  const endpoint = platformEndpoint(platform);
  // Never follow a cart endpoint off the store's own origin.
  if (new URL(endpoint).origin !== location.origin) return null;
  const response = await fetch(endpoint, {
    credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { Accept: "application/json", ...(platform === "magento" ? { "X-Requested-With": "XMLHttpRequest" } : {}) },
    signal: signal ?? AbortSignal.timeout(6000)
  });
  if (!response.ok || !/json/i.test(response.headers.get("content-type") ?? "")) return null;
  const text = await response.text();
  if (text.length > 1_500_000) return null;
  const items = mapPlatformCart(platform, JSON.parse(text), location.origin, fallback);
  return items ? { platform, items } : null;
}

type Json = Record<string, unknown>;
function complete(items: (Item | null)[]): Item[] | null {
  const present = items.filter((item): item is Item => item !== null);
  return present.length === items.length && new Set(present.map(item => item.key)).size === items.length ? present : null;
}
const record = (value: unknown): Json | null => value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown) => typeof value === "string" ? tidy(value) : typeof value === "number" ? String(value) : null;
const number = (value: unknown) => {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
};
const absolute = (value: unknown, origin: string) => {
  const raw = text(value);
  if (!raw) return null;
  try { return new URL(raw.startsWith("//") ? "https:" + raw : raw, origin).href; } catch { return null; }
};

function line(key: unknown, name: unknown, variant: string | null, quantity: unknown, minor: number | null,
  currency: PriceCurrency, url: string | null, imageUrl: string | null): Item | null {
  const id = safeKey(key);
  const title = text(name);
  const qty = number(quantity);
  if (!id || !title || !qty || !Number.isInteger(qty) || qty < 1 || qty > 999) return null;
  return {
    key: id, name: title.slice(0, 220), variant: variant?.slice(0, 120) || null, quantity: qty,
    pricePaise: minor !== null && minor >= 0 && minor <= 1_000_000_000 ? Math.round(minor) : null,
    priceCurrency: currency, url, imageUrl, delivery: null
  };
}

/** Maps a platform's cart JSON to Cartfolio lines, or null when the JSON is not that platform's cart. */
export function mapPlatformCart(platform: Platform, json: unknown, origin: string, fallback: PriceCurrency): Item[] | null {
  if (platform === "shopify") {
    const cart = record(json);
    if (!cart || !Array.isArray(cart.items)) return null;
    const currency = currencyOf(cart.currency) ?? fallback;
    return complete(cart.items.map(entry => {
      const item = record(entry) ?? {};
      // Shopify's Ajax cart states amounts in hundredths of the cart currency.
      const cents = number(item.final_price) ?? number(item.price);
      const variant = text(item.variant_title);
      const image = record(item.featured_image)?.url ?? item.image;
      return line(item.key ?? item.variant_id ?? item.id, item.product_title ?? item.title,
        variant && variant !== "Default Title" ? variant : null, item.quantity,
        cents === null ? null : toMinor(cents / 100, currency), currency, absolute(item.url, origin), absolute(image, origin));
    }));
  }
  if (platform === "woocommerce") {
    const cart = record(json);
    if (!cart || !Array.isArray(cart.items)) return null;
    const totals = record(cart.totals);
    return complete(cart.items.map(entry => {
      const item = record(entry) ?? {};
      const prices = record(item.prices) ?? {};
      const currency = currencyOf(prices.currency_code) ?? currencyOf(totals?.currency_code) ?? fallback;
      const unit = number(prices.price);
      const digits = number(prices.currency_minor_unit) ?? 2;
      const variant = list(item.variation).map(value => {
        const option = record(value);
        return option ? [text(option.attribute), text(option.value)].filter(Boolean).join(": ") : null;
      }).filter(Boolean).join(" · ");
      const image = record(list(item.images)[0]);
      return line(item.key ?? item.id, decodeEntities(text(item.name)), variant || null, item.quantity,
        unit === null ? null : toMinor(unit / 10 ** digits, currency), currency, absolute(item.permalink, origin),
        absolute(image?.thumbnail ?? image?.src, origin));
    }));
  }
  if (platform === "magento") {
    const cart = record(record(json)?.cart);
    if (!cart || !Array.isArray(cart.items)) return null;
    return complete(cart.items.map(entry => {
      const item = record(entry) ?? {};
      const value = item.product_price_value;
      const price = number(value) ?? number(record(value)?.incl_tax) ?? number(record(value)?.excl_tax);
      const variant = list(item.options).map(option => {
        const pair = record(option);
        return pair ? [text(pair.label), text(pair.value)].filter(Boolean).join(": ") : null;
      }).filter(Boolean).join(" · ");
      return line(item.item_id ?? item.product_id, item.product_name, variant || null, item.qty,
        price === null ? null : toMinor(price, fallback), fallback, absolute(item.product_url, origin),
        absolute(record(item.product_image)?.src, origin));
    }));
  }
  const carts = list(json);
  if (!Array.isArray(json)) return null;
  const cart = record(carts[0]);
  if (!cart) return carts.length ? null : [];
  const currency = currencyOf(record(cart.currency)?.code) ?? fallback;
  const groups = record(cart.lineItems);
  if (!groups || ![groups.physicalItems, groups.digitalItems, groups.customItems].some(Array.isArray)) return null;
  return complete([...list(groups.physicalItems), ...list(groups.digitalItems), ...list(groups.customItems)].map(entry => {
    const item = record(entry) ?? {};
    const price = number(item.salePrice) ?? number(item.listPrice);
    const variant = list(item.options).map(option => {
      const pair = record(option);
      return pair ? [text(pair.name), text(pair.value)].filter(Boolean).join(": ") : null;
    }).filter(Boolean).join(" · ");
    return line(item.id, item.name, variant || null, item.quantity, price === null ? null : toMinor(price, currency),
      currency, absolute(item.url, origin), absolute(item.imageUrl, origin));
  }));
}

function decodeEntities(value: string | null) {
  if (!value) return value;
  return value.replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, "\"").replace(/&#8211;/g, "–")
    .replace(/&#8217;/g, "’").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}
