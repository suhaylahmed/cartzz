import { parseDelivery } from "../../lib/delivery";
import type { Item, PriceCurrency, Reading } from "../../lib/cart";
import { toMinor, type DomRecipe, type JsonRecipe, type RowFields } from "../../lib/web-stores";
import { estimateIn } from "../estimates";
import { absoluteUrl, amounts, currencyOf, hash, imageSource, quantityFrom, safeKey, textOf, tidy, visible } from "./dom";

function query(root: ParentNode, css: string | null | undefined, all = false): Element[] {
  if (!css) return [];
  try {
    const found = all ? [...root.querySelectorAll(css)] : [root.querySelector(css)].filter((node): node is Element => !!node);
    return found;
  } catch { return []; }
}

function first(root: ParentNode, css: string | null | undefined) {
  return query(root, css, true).find(visible) ?? query(root, css)[0] ?? null;
}

/** Whether a recipe's cart page pattern matches this page. Recipes without one use the generic cart paths. */
export function recipeCartPage(recipe: { cartPath?: string | null; cartUrl?: string | null }, path = location.pathname) {
  if (recipe.cartPath) {
    try { return new RegExp(recipe.cartPath, "i").test(path); } catch { return false; }
  }
  if (recipe.cartUrl) return path.replace(/\/$/, "") === recipe.cartUrl.split("?")[0].replace(/\/$/, "");
  return false;
}

/** The unit price among a row's amounts: struck-through prices and savings are skipped, and a line total is divided. */
export function unitPriceFrom(scope: Element, qty: number, fallback: PriceCurrency) {
  const candidates: { minor: number; currency: PriceCurrency }[] = [];
  // A price is read from the smallest element that holds a whole amount: stores split "₹99" into separate text
  // nodes, or "Rs." and "149" into separate spans.
  const holders = [scope, ...scope.querySelectorAll("*")].filter(element => {
    if (element.closest("script, style, svg, noscript")) return false;
    if (!amounts(element.textContent, fallback).length) return false;
    return ![...element.children].some(child => amounts(child.textContent, fallback).length);
  });
  for (const holder of holders) {
    if (candidates.length >= 12) break;
    // Only marks inside the row count: a page-level wrapper class must not hide every price.
    const struck = holder.closest("s, del, strike, [class*=strike i], [class*=mrp i], [class*=original i], [class*=was-price i], [class*=compare i], [style*=line-through], " + testIds("mrp"));
    if ((struck && scope.contains(struck)) || /^\s*(?:mrp|m\.r\.p\.?|was|list price|rrp)\b/i.test(holder.textContent ?? "")) continue;
    // Screen-reader copies repeat the visible price; skip hidden holders when a visible one exists.
    if (holder !== scope && !visible(holder) && holders.some(other => other !== holder && visible(other))) continue;
    const context = tidy((holder.closest("p, div, li, td") ?? holder).textContent) ?? "";
    if (/\b(?:save|saving|off|discount|emi|per month|\/\s*mo|cashback|delivery|shipping|fee)\b/i.test(context) && context.length < 80) continue;
    candidates.push(...amounts(tidy(holder.textContent), fallback));
  }
  if (!candidates.length) return null;
  const firstAmount = candidates[0];
  if (qty > 1) {
    const unit = candidates.find(candidate => candidates.some(other => other !== candidate && other.minor === candidate.minor * qty));
    if (unit) return unit;
  }
  return firstAmount;
}

/** Attribute selectors for the test ids stores leave in their markup (data-test-id, data-testid, data-test, data-qa). */
export function testIds(word: string) {
  return ["data-test-id", "data-testid", "data-test", "data-qa", "data-automation-id"].map(name => `[${name}*=${word} i]`).join(", ");
}

export function quantityIn(row: Element, css?: string | null, attribute?: string | null) {
  const node = css ? first(row, css) : null;
  if (node) {
    const fromAttr = attribute ? quantityFrom(node.getAttribute(attribute)) : null;
    const value = fromAttr ?? quantityFrom(textOf(node)) ?? quantityFrom(node.getAttribute("value")) ?? quantityFrom(node.getAttribute("aria-valuenow"));
    if (value) return value;
  }
  for (const control of row.querySelectorAll("input[type=number], input[name*=qty i], input[name*=quantity i], select[name*=qty i], select[name*=quantity i], select[aria-label*=quantity i], input[aria-label*=quantity i], [role=spinbutton]")) {
    const value = quantityFrom((control as HTMLInputElement).value ?? null) ?? quantityFrom(control.getAttribute("aria-valuenow"));
    if (value) return value;
  }
  for (const label of row.querySelectorAll("[aria-label*=quantity i], [class*=qty i], [class*=quantity i], " + testIds("qty") + ", " + testIds("quantity"))) {
    const value = quantityFrom(label.getAttribute("aria-label")) ?? quantityFrom(textOf(label));
    if (value) return value;
  }
  // A "− 2 +" stepper.
  const decrease = row.querySelector("[aria-label*=decrease i], button[aria-label*=minus i], button[aria-label*='remove one' i], " +
    "button[class*=decrease i], button[class*=minus i], button" + testIds("decrease").split(", ").join(", button"));
  const stepper = decrease?.parentElement;
  const stepperValue = stepper && (quantityFrom(textOf(stepper.querySelector("input"))) ??
    quantityFrom(tidy(stepper.textContent)?.replace(/[−+-]/g, "").trim()));
  if (stepperValue) return stepperValue;
  // A plain "Qty 2" or "Quantity: 2" label.
  for (const node of row.querySelectorAll("span, div, p, label, dd, li")) {
    if (node.children.length > 2) continue;
    const text = textOf(node);
    if (text && /^(?:qty|quantity)\s*:?\s*\d{1,3}$/i.test(text)) return quantityFrom(text);
  }
  return null;
}

export function deliveryIn(row: Element, css?: string | null) {
  if (!css) return estimateIn(row);
  for (const node of query(row, css, true)) {
    const value = textOf(node);
    if (!value || value.length > 160) continue;
    const delivery = parseDelivery(value);
    if (delivery) return delivery;
  }
  return null;
}

/** The number of lines a store prints in its cart, such as "Cart (3)", when its recipe names one. */
export function recipeCount(recipe: DomRecipe) {
  const shown = recipe.count ? textOf(first(document, recipe.count))?.match(/\d{1,4}/)?.[0] : undefined;
  return shown === undefined ? null : Number(shown);
}

/** Whether the rows' quantities add up to the units the store itself counts. True when the store shows no count. */
export function matchesUnits(recipe: DomRecipe, items: Item[]) {
  const shown = recipe.units ? textOf(first(document, recipe.units))?.match(/\d{1,4}/)?.[0] : undefined;
  return shown === undefined || Number(shown) === items.reduce((units, item) => units + item.quantity, 0);
}

/** The currency in use on a site that sells in several with the same symbol. */
export function recipeCurrency(recipe: DomRecipe) {
  return currencyOf(recipe.currencies?.find(({ selector }) => query(document, selector).length)?.currency);
}

/** Whether a selector matches something on screen. */
export const shows = (css: string | null | undefined) => query(document, css, true).some(visible);

/** An option's text. A size or shade list holds the chosen option's name, not the store's code for it. */
function optionText(node: Element) {
  return node instanceof HTMLSelectElement ? tidy(node.selectedOptions[0]?.textContent) : textOf(node);
}

/** Reads every row, or nothing when one is incomplete, so a half-rendered list is never recorded. */
function readRows(rows: Element[], fields: RowFields, fallback: PriceCurrency, defaultQuantity: number | null = null): Item[] | null {
  const items: Item[] = [];
  const keys = new Set<string>();
  for (const row of rows) {
    const title = textOf(first(row, fields.name));
    const brand = fields.brand ? textOf(first(row, fields.brand)) : null;
    const name = title && brand && !title.toLowerCase().startsWith(brand.toLowerCase()) ? brand + " " + title : title;
    const qty = quantityIn(row, fields.qty, fields.qtyAttr) ?? fields.qtyDefault ?? defaultQuantity;
    if (!name || !qty) return null;
    const linkNode = fields.link ? first(row, fields.link) : row.querySelector("a[href]");
    const url = absoluteUrl(linkNode?.getAttribute("href"));
    const variant = fields.variant ? query(row, fields.variant, true).filter(visible).map(optionText).filter(Boolean).join(" · ").slice(0, 120) || null : null;
    const priceScope = fields.price ? query(row, fields.salePrice, true).find(visible) ?? first(row, fields.price) : row;
    let money = priceScope ? (fields.price ? amounts(textOf(priceScope), fallback)[0] ?? null : unitPriceFrom(priceScope, qty, fallback)) : null;
    if (money && fields.priceIsTotal) money = { ...money, minor: Math.round(money.minor / qty) };
    const keyNode = fields.key ? first(row, fields.key) : row;
    const rawKey = fields.keyAttr ? keyNode?.getAttribute(fields.keyAttr) : fields.key ? textOf(keyNode) : null;
    let key = safeKey(rawKey) ?? "r:" + hash([url ? new URL(url).pathname : name, variant ?? ""].join("|"));
    while (keys.has(key)) key = key + "~";
    keys.add(key);
    items.push({
      key, name: name.slice(0, 220), variant, quantity: qty,
      pricePaise: money?.minor ?? null, priceCurrency: money?.currency ?? fallback,
      url, imageUrl: imageSource(first(row, fields.image ?? "img")), delivery: deliveryIn(row, fields.eta)
    });
  }
  return items;
}

/** The store's saved-for-later list. Null means it is still rendering. */
export function readSavedRows(recipe: DomRecipe, fallback: PriceCurrency) {
  if (!recipe.saved) return null;
  return readRows(query(document, recipe.saved.rows, true).filter(visible), recipe.saved.fields, fallback, 1);
}

export function readDomRecipe(recipe: DomRecipe, fallback: PriceCurrency): Reading | null {
  if (shows(recipe.loading)) return null;
  fallback = recipeCurrency(recipe) ?? fallback;
  const root = recipe.root ? first(document, recipe.root) : document.body;
  if (!root) return null;
  const rows = query(root, recipe.rows, true).filter(visible);
  if (!rows.length) {
    return recipe.empty && first(document, recipe.empty) ? { kind: "snapshot", items: [] } : null;
  }
  const items = readRows(rows, recipe.fields, fallback);
  return items && matchesUnits(recipe, items) ? { kind: "snapshot", items } : null;
}

function at(value: unknown, path: string | null | undefined): unknown {
  if (!path) return undefined;
  let current = value;
  for (const part of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = Array.isArray(current) && /^\d+$/.test(part) ? current[+part] : (current as Record<string, unknown>)[part];
  }
  return current;
}

export function mapJsonRecipe(recipe: JsonRecipe, json: unknown, fallback: PriceCurrency): Item[] | null {
  const entries = at(json, recipe.json.items);
  if (!Array.isArray(entries)) return null;
  const currency = currencyOf(at(json, recipe.json.currency)) ?? fallback;
  const { fields } = recipe.json;
  const items: Item[] = [];
  for (const entry of entries.slice(0, 150)) {
    const key = safeKey(at(entry, fields.key));
    const name = typeof at(entry, fields.name) === "string" ? tidy(at(entry, fields.name) as string) : null;
    const qty = Number(at(entry, fields.qty));
    if (!key || !name || !Number.isInteger(qty) || qty < 1 || qty > 999) return null;
    const rawPrice = Number(at(entry, fields.price));
    const variant = at(entry, fields.variant);
    items.push({
      key, name: name.slice(0, 220), variant: typeof variant === "string" ? tidy(variant)?.slice(0, 120) ?? null : null, quantity: qty,
      pricePaise: Number.isFinite(rawPrice) && rawPrice >= 0 ? (recipe.json.priceUnit === "minor" ? Math.round(rawPrice) : toMinor(rawPrice, currency)) : null,
      priceCurrency: currency, url: absoluteUrl(at(entry, fields.url) as string | undefined),
      imageUrl: absoluteUrl(at(entry, fields.image) as string | undefined), delivery: null
    });
  }
  return items;
}

export async function fetchJsonRecipe(recipe: JsonRecipe, fallback: PriceCurrency): Promise<Item[] | null> {
  const url = new URL(recipe.json.url, location.href);
  if (url.origin !== location.origin) return null;
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { Accept: "application/json" }, signal: AbortSignal.timeout(6000) });
  if (!response.ok || !/json/i.test(response.headers.get("content-type") ?? "")) return null;
  return mapJsonRecipe(recipe, await response.json(), fallback);
}
