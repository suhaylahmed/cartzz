import { priceCurrency, type PriceCurrency } from "../../lib/cart";
import { currencyCodes, minorDigits, toMinor } from "../../lib/web-stores";

export function visible(node: Element | null): node is HTMLElement {
  if (!(node instanceof HTMLElement) || !node.getClientRects().length) return false;
  const style = getComputedStyle(node);
  return style.visibility !== "hidden" && style.display !== "none" && !node.closest("[hidden], [aria-hidden=true]");
}

/** Rendered on screen. Unlike `visible`, decorative `aria-hidden` wrappers (common around product photos) still count. */
export function rendered(node: Element | null): node is HTMLElement {
  if (!(node instanceof HTMLElement) || !node.getClientRects().length) return false;
  const style = getComputedStyle(node);
  return style.visibility !== "hidden" && style.display !== "none" && !node.closest("[hidden]");
}

export function tidy(text: string | null | undefined) {
  return text?.replace(/\s+/g, " ").trim() || null;
}

export function textOf(node: Element | null) {
  if (!node) return null;
  if (node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement) return tidy(node.value);
  return tidy(node instanceof HTMLElement ? node.innerText : node.textContent);
}

/** Short, stable hash for keys built from text (FNV-1a, 32-bit, hex). */
export function hash(text: string) {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return (value >>> 0).toString(16).padStart(8, "0");
}

export function safeKey(value: unknown) {
  const key = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (/^[a-z0-9._:-]{1,180}$/i.test(key)) return key;
  return key ? "h:" + hash(key) : null;
}

const symbols: [RegExp, PriceCurrency | "$" | "¥" | "kr" | "own"][] = [
  [/\bUS\s*\$|\bUSD\b/i, "USD"], [/\b(?:C|CA|CDN)\s*\$|\bCAD\b/i, "CAD"], [/\b(?:A|AU)\s*\$|\bAUD\b/i, "AUD"], [/\bS\s*\$|\bSGD\b/i, "SGD"], [/\bHK\s*\$|\bHKD\b/i, "HKD"],
  [/NZ\$|NZD/i, "NZD"], [/R\$|BRL/i, "BRL"], [/MX\$|MXN/i, "MXN"], [/₹|\bRs\.?|\bINR\b/i, "INR"], [/£|\bGBP\b/i, "GBP"],
  [/€|\bEUR\b/i, "EUR"], [/₽|\bRUB\b|руб/i, "RUB"], [/\bAED\b|د\.إ|\u20C3/i, "AED"], [/\bSAR\b|﷼|ر\.س/i, "SAR"], [/₩|원|\bKRW\b/i, "KRW"],
  [/₺|\bTRY\b|\bTL\b/i, "TRY"], [/Kč|\bCZK\b/i, "CZK"], [/\blei\b|\bRON\b/i, "RON"], [/zł|\bPLN\b/i, "PLN"], [/\bCHF\b/i, "CHF"], [/₪|\bILS\b/i, "ILS"], [/\bJPY\b|円/i, "JPY"],
  [/₡|\bCRC\b/i, "CRC"], [/(?:^|\s)Q\.?\s*\d|\bGTQ\b/i, "GTQ"], [/(?:^|\s)L\.?\s*\d|\bHNL\b/i, "HNL"],
  [/\bCNY\b|RMB|元/i, "CNY"], [/₱|\bPHP\b/i, "PHP"], [/฿|\bTHB\b/i, "THB"], [/₫|đ|\bVND\b/i, "VND"], [/\bRM\b|\bMYR\b/i, "MYR"],
  [/\bRp\b|\bIDR\b/i, "IDR"], [/\bQAR\b/i, "QAR"], [/\bKWD\b/i, "KWD"], [/\bZAR\b/i, "ZAR"], [/\bEGP\b/i, "EGP"],
  [/\$/, "$"], [/¥/, "¥"], [/\bkr\b/i, "kr"],
  // A private-use glyph from a store's icon font (noon draws the new dirham sign this way) means the store's own currency.
  [/[\uE000-\uF8FF]/, "own"]
];
const amountPattern = /(?:[A-Z]{2,3}\s*\$?|[CASR]\s*\$|\b[QL]\.?|[₹£€₽₩₺₪₱฿₫$¥﷼₡\u20C3\uE000-\uF8FF]|Rs\.?|RM|Rp|zł|kr|د\.إ|ر\.س)\s?-?\d[\d.,\s']*\d?|\d[\d.,\s']*\s?(?:[₹£€₽₩₺₪₱฿₫$¥₡]|zł|Kč|kr|lei\b|TL\b|원|đ|руб\.?|[A-Z]{3}\b)/g;
/** Currency marks that mean something else in other countries ("6 Ft"), so they count only where they are the money. */
const localMarks: Partial<Record<PriceCurrency, string>> = { HUF: "Ft", PEN: "S/\\.?", KWD: "KD|د\\.ك", QAR: "QR|ر\\.ق", BHD: "BD|د\\.ب",
  OMR: "RO|ر\\.ع", JOD: "JD|د\\.أ", SAR: "SR|ر\\.س", AED: "Dhs?|د\\.إ", ZAR: "R", EGP: "LE|ج\\.م" };
const currencyTag = new RegExp(`\\b(?:${currencyCodes.join("|")})\\b`, "i");
export const localizedDigits = (text: string) => text.normalize("NFKC").replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15))
  .replace(/\u066B/g, ".").replace(/\u066C/g, ",");

export type Money = { minor: number; currency: PriceCurrency };

/** Every money amount written in a piece of text, in order. */
export function amounts(text: string | null | undefined, fallback: PriceCurrency): Money[] {
  if (!text || text.length > 600) return [];
  const found: Money[] = [];
  const written = localizedDigits(text);
  for (const match of written.matchAll(amountPattern)) {
    const money = parseMoney(match[0], fallback);
    if (money) found.push(money);
  }
  const mark = found.length ? undefined : localMarks[fallback];
  if (mark) {
    for (const [amount] of written.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])(?:${mark})\\s?\\d[\\d.,\\s']*|\\d[\\d.,\\s']*\\s?(?:${mark})(?!\\p{L})`, "gu"))) {
      const money = moneyIn(amount, fallback);
      if (money) found.push(money);
    }
  }
  return found;
}

export function parseMoney(text: string, fallback: PriceCurrency): Money | null {
  text = localizedDigits(text);
  if (/(?:^|[^\d])[-−]\s*\d/.test(text)) return null;
  const explicit = currencyOf(text.match(currencyTag)?.[0]);
  const symbol = symbols.find(([pattern]) => pattern.test(text))?.[1];
  if (!symbol && !explicit) return null;
  const dollar = ["USD", "CAD", "AUD", "SGD", "HKD", "NZD", "MXN", "CLP", "ARS", "COP"];
  const nicaragua = fallback === "NIO" && /\bC\s*\$/i.test(text);
  const currency: PriceCurrency = explicit ?? (nicaragua ? "NIO" : symbol === "$" ? (dollar.includes(fallback) ? fallback : "USD")
    : symbol === "¥" ? (fallback === "CNY" ? "CNY" : "JPY")
    : symbol === "own" ? fallback
    : symbol === "kr" ? (["SEK", "NOK", "DKK"].includes(fallback) ? fallback : "SEK")
    : symbol ?? fallback);
  return moneyIn(text, currency);
}

/** The amount written in a text whose currency is already known. */
export function moneyIn(text: string, currency: PriceCurrency): Money | null {
  // Dots inside a written symbol, as in "S/." or "د.إ", are not part of the number.
  const digits = localizedDigits(text).match(/\d[\d\s.,'’]*/)?.[0].replace(/[\s'’]/g, "").replace(/[.,]+$/, "");
  if (!digits) return null;
  // A lone separator before three digits is a decimal in Kuwait's or Bahrain's currency, and a thousands mark elsewhere.
  const amount = minorDigits(currency) === 3 && /^\d+[.,]\d{3}$/.test(digits) ? Number(digits.replace(",", ".")) : parseNumber(digits);
  // The largest amount a cart line can store, whichever currency it is in.
  const minor = amount === null ? -1 : toMinor(amount, currency);
  return minor < 0 || minor > 1_000_000_000 ? null : { minor, currency };
}

/** Reads "1,299.00", "1.299,00", "12,99" and "1 299" as numbers. */
export function parseNumber(digits: string): number | null {
  const clean = digits.replace(/\s/g, "").replace(/^[.,]+|[.,]+$/g, "");
  if (!clean) return null;
  const lastComma = clean.lastIndexOf(","), lastDot = clean.lastIndexOf(".");
  let normalized: string;
  if (lastComma >= 0 && lastDot >= 0) {
    const decimal = lastComma > lastDot ? "," : ".";
    normalized = clean.split(decimal === "," ? "." : ",").join("").replace(decimal, ".");
  } else if (lastComma >= 0) {
    normalized = /,\d{1,2}$/.test(clean) && clean.split(",").length === 2 ? clean.replace(",", ".") : clean.replaceAll(",", "");
  } else {
    // "1.299" and "12.499.000" use dots for thousands; "12.99" is a decimal.
    normalized = /^\d{1,3}(?:\.\d{3})+$/.test(clean) ? clean.replaceAll(".", "") : clean;
  }
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

export function currencyOf(value: unknown): PriceCurrency | null {
  const parsed = priceCurrency.safeParse(typeof value === "string" ? value.trim().toUpperCase() : value);
  return parsed.success ? parsed.data : null;
}

/** The page's own currency: product data, Open Graph, or microdata. */
export function pageCurrency(): PriceCurrency | null {
  const meta = document.querySelector("meta[property='product:price:currency'], meta[property='og:price:currency'], [itemprop=priceCurrency]");
  const fromMeta = currencyOf(meta?.getAttribute("content") ?? meta?.textContent);
  if (fromMeta) return fromMeta;
  for (const product of jsonLdProducts()) {
    const offer = Array.isArray(product.offers) ? product.offers[0] : product.offers;
    const currency = currencyOf((offer as Record<string, unknown> | undefined)?.priceCurrency);
    if (currency) return currency;
  }
  return null;
}

type JsonLd = Record<string, unknown>;
export function jsonLdProducts(): JsonLd[] {
  const products: JsonLd[] = [];
  const visit = (value: unknown, depth: number) => {
    if (!value || typeof value !== "object" || depth > 4 || products.length > 20) return;
    if (Array.isArray(value)) { for (const entry of value) visit(entry, depth + 1); return; }
    const record = value as JsonLd;
    const type = record["@type"];
    if (type === "Product" || (Array.isArray(type) && type.includes("Product"))) products.push(record);
    if (record["@graph"]) visit(record["@graph"], depth + 1);
    if (record.mainEntity) visit(record.mainEntity, depth + 1);
  };
  for (const script of document.querySelectorAll("script[type='application/ld+json']")) {
    if ((script.textContent?.length ?? 0) > 200_000) continue;
    try { visit(JSON.parse(script.textContent ?? ""), 0); } catch { /* Stores sometimes ship invalid JSON-LD. */ }
  }
  return products;
}

export function quantityFrom(text: string | null | undefined) {
  const value = text && localizedDigits(text);
  const match = value?.match(/^(?:(?:qty|quantity|menge|cantidad|quantité|qté|quantità|quantidade|aantal|数量|كمية)\s*:?\s*)?(\d{1,3})$/i)
    ?? value?.match(/(?:qty|quantity|quantité|cantidad|menge|数量)\s*:?\s*(\d{1,3})\b/i);
  return match && +match[1] > 0 && +match[1] <= 999 ? +match[1] : null;
}

const addLabel = /^(?:\+\s*)?(?:add\s+(?:item|(?:\d{1,3}\s+(?:items?\s+)?|["“«][^"”»]{1,200}["”»]\s+)?to\s+(?:my\s+|your\s+|the\s+)?(?:shopping\s+)?(?:cart|bag|basket|trolley))|move to (?:cart|bag|basket)|in den warenkorb|ajouter (?:(?:\d{1,3} articles?|["“«][^"”»]{1,200}["”»]) )?(?:au|dans le) panier|(?:añadir|agregar) al carrito|aggiungi al carrello|adicionar (?:ao carrinho|à sacola)|в корзину|أضف إلى (?:السلة|سلة التسوق|عربة التسوق)|カートに(?:入れる|追加(?:する)?)|(?:toevoegen aan|in) (?:de )?winkel(?:wagen|mand(?:je)?)|dodaj do koszyka|lägg (?:till )?i (?:varukorg(?:en)?|kundvagn(?:en)?)|(?:tilføj til|læg i) (?:indkøbs)?kurv(?:en)?|legg (?:til )?i handlekurv(?:en)?|lisää ostoskoriin|přidat do košíku|pridať do košíka|(?:hozzáadás a kosárhoz|kosárba)|adaug[ăa] [îi]n co[șş]|προσθήκη στο καλάθι|sepete ekle|장바구니(?:에)? ?(?:담기|추가)|(?:הוסף|הוספה) ל(?:עגלה|סל)|додати (?:в|до) кошика?|добави в количката|dodaj v košarico|dodaj u košaricu|į krepšelį|pievienot grozam|lisa ostukorvi|adicionar ao cesto|加入购物车|加入購物車)(?![\p{L}\p{N}])/iu;
/** Whether a control's label adds to the cart, including "Add 2 items to cart" and "Add “Mug” to cart". */
export const isAddLabel = (label: string) => addLabel.test(label);

export function absoluteUrl(value: string | null | undefined, base = globalThis.location?.href) {
  if (!value) return null;
  try { return new URL(value.startsWith("//") ? "https:" + value : value, base).href; } catch { return null; }
}

export function imageSource(image: Element | null) {
  if (!(image instanceof HTMLImageElement)) {
    const background = image instanceof HTMLElement ? image.style.backgroundImage.match(/^url\(["']?([^"')]+)/)?.[1] : null;
    return absoluteUrl(background ?? image?.getAttribute("data-src") ?? null);
  }
  const candidates = [image.currentSrc, image.getAttribute("data-src"), image.getAttribute("data-original"),
    image.getAttribute("data-lazy-src"), image.src, ...(image.getAttribute("srcset") ?? "").split(",").map(part => part.trim().split(/\s+/)[0])];
  for (const candidate of candidates) {
    if (candidate && !candidate.startsWith("data:")) return absoluteUrl(candidate);
  }
  return null;
}
