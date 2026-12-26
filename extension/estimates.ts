import type { CartStore, Delivery } from "../lib/cart";
import { productIdentity } from "../lib/cart";
import { parseDelivery } from "../lib/delivery";
import { absoluteUrl, isAddLabel, jsonLdProducts, tidy, visible } from "./generic/dom";

/**
 * Finds the delivery date a store shows for a product. Most stores print it only on the product page or a results
 * card, not in the cart, and each words and splits it differently. So this starts from text that talks about delivery
 * and widens to the smallest block around it that states one date or range.
 */
const promise = new RegExp("deliver|arriv|get (?:it|them|this|by)|receive (?:it|by)|estimated (?:between|by)|ships? free|" +
  "livraison|livré|reçoi|recev|liefer|zustell|ankunft|entrega|llega|recíb|recib|consegna|arrivo|ricev|chega|receba|bezorg|geleverd|verwacht|" +
  "lever|toimitus|dostaw|doręcz|doručen|teslim|kargo|достав|получ|配送|お届け|到着|送达|送達|预计|預計|배송|도착|توصيل|التسليم|يصل|משלוח|giao hàng|pengiriman", "i");
// Dates that belong to something other than this product reaching the shopper.
const unrelated = /refund|no delivery|not delivered|if (?:.{0,20} )?(?:late|delayed)|return(?:s|ed|able)?\b.{0,30}(?:by|within|until|through|\d)|exchange|coupon|voucher|cancel|warranty|\bends?\b|expires?|delivered on|pick ?-?up|collect(?:ion)?\b|curbside|in[- ]store|rembours|retour|rückgabe|devoluci|reso\b|devoluç/i;
// Paid or members-only speeds. The standard promise is preferred when both are shown.
const faster = /fastest|faster|express|expedited|priority|next[- ]day|prime members?|with prime|join prime|membership|\bplus\b/i;
const outside = "header, nav, footer, [role=banner], [role=navigation], [role=contentinfo], [class*=review i], [id*=review i], [class*=comment i], [class*=feedback i], " +
  "[class*=question i], [class*=recommend i], [id*=recommend i], [class*=carousel i], [class*=similar i], [class*=sponsored i], [class*=recently i], [class*=upsell i], [class*=cross-sell i]";

/** Drops the parts of a message that carry a second, different time: a cut-off or a faster paid option. */
function standard(text: string) {
  return text.split(/\b(?:or (?:get )?(?:it )?(?:as soon as|fastest|faster|sooner)|or prime members|order within|order in the next|if you order|when you order)\b/i)[0]
    .replace(/\border(?:ed)?\s+(?:by\s+[^,]{1,14}\s+)?(?:today|now)\b,?/i, "").trim();
}

type Found = { delivery: Delivery; node: Element; faster: boolean };

function find(root: Element, keep: Element | null): Found[] {
  const found: Found[] = [];
  const seen = new Set<Element>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(), checked = 0; text && checked < 300; text = walker.nextNode()) {
    if (!promise.test((text as Text).data)) continue;
    const start = text.parentElement;
    if (!start || start.closest("script, style, noscript, template") || !visible(start)) continue;
    const section = start.closest(outside);
    // A whole page can carry a class such as "has-reviews", so a section that holds the product itself still counts.
    if (section && root.contains(section) && section !== root && !(keep && section.contains(keep)) && !section.querySelector("h1")) continue;
    checked++;
    for (let node: Element | null = start, depth = 0; node && depth < 6 && !seen.has(node); node = node.parentElement, depth++) {
      const words = tidy((node as HTMLElement).innerText);
      if (!words) { if (node === root) break; continue; }
      if (words.length > 220 || unrelated.test(words)) break;
      const delivery = parseDelivery(standard(words));
      if (delivery) {
        seen.add(node);
        found.push({ delivery, node, faster: faster.test(words) });
        break;
      }
      if (node === root) break;
    }
  }
  return found;
}

const same = (a: Delivery, b: Delivery) => a.from === b.from && a.to === b.to;

/** The one date a block such as a cart line or results card promises, or nothing when it states several. */
export function estimateIn(root: Element): Delivery | null {
  const all = find(root, root);
  const usual = all.filter(entry => !entry.faster);
  const choices = usual.length ? usual : all;
  return choices.length && choices.every(entry => same(entry.delivery, choices[0].delivery)) ? choices[0].delivery : null;
}

/** The same date in the form the cart readers pass along. */
export function estimateText(root: Element) {
  const delivery = estimateIn(root);
  return delivery && delivery.from + " to " + delivery.to;
}

const productPath = /\/(?:dp|ip|p|pd|pdp|t|gp\/product|item|itm|products?|listing|goods|buy|shop\/product)(?:\/|\.)|-g-\d+\.html$|\/goods\.html$|\.p$/i;
const marker = (path: string) => path.match(productPath)?.[0].toLowerCase() ?? "";

function onProductPage(store: CartStore) {
  if (!productIdentity(location.href, store)) return false;
  if (/\/(?:search|category|categories|collections?|browse|checkout|orders?|account)(?:\/|$)/i.test(location.pathname) && !productPath.test(location.pathname)) return false;
  return productPath.test(location.pathname) || document.querySelector("meta[property='og:type'][content*=product i]") !== null || jsonLdProducts().length === 1;
}

/** Whether a promise sits in a tile for some other product, such as a suggestion below the one being viewed. */
function forAnother(node: Element, store: CartStore, own: string, keep: Element | null) {
  const path = marker(location.pathname);
  for (let tile: Element | null = node, depth = 0; tile && depth < 7; tile = tile.parentElement, depth++) {
    if ((keep && tile.contains(keep)) || tile.querySelector("h1")) return false;
    if (!tile.querySelector("img, picture")) continue;
    for (const link of tile.closest("a[href]") ? [tile.closest("a[href]")!] : tile.querySelectorAll("a[href]")) {
      const url = absoluteUrl(link.getAttribute("href"));
      const id = productIdentity(url, store);
      if (id && id !== own && url && marker(new URL(url).pathname) === path) return true;
    }
  }
  return false;
}

/** How many steps apart two elements are, so a date beside the add button wins over one further down the page. */
function distance(from: Element, to: Element) {
  let steps = 0;
  for (let node: Element | null = from; node; node = node.parentElement, steps++) {
    if (node.contains(to)) {
      for (let up: Element | null = to; up && up !== node; up = up.parentElement) steps++;
      return steps;
    }
  }
  return Infinity;
}

export type Estimate = { url: string; delivery: Delivery };

/** The date shown for the product whose page is open. */
export function pageEstimate(store: CartStore): Estimate | null {
  if (!document.body || !onProductPage(store)) return null;
  const own = productIdentity(location.href, store)!;
  const add = [...document.querySelectorAll<HTMLElement>("button, [role=button], input[type=submit], input[type=button], a")].find(control =>
    [control.getAttribute("aria-label"), control instanceof HTMLInputElement ? control.value : control.textContent]
      .some(label => !!label && isAddLabel(label.trim())) && visible(control)) ?? null;
  const all = find(document.body, add).filter(entry => !forAnother(entry.node, store, own, add));
  const usual = all.filter(entry => !entry.faster);
  const choices = usual.length ? usual : all;
  if (!choices.length) return null;
  const nearest = add ? choices.map(entry => ({ entry, steps: distance(entry.node, add) })).sort((a, b) => a.steps - b.steps)[0].entry : choices[0];
  return { url: location.href, delivery: nearest.delivery };
}

/** The date on the results card around an add button, for products added without opening their page. */
export function cardEstimate(control: Element, store: CartStore): Estimate | null {
  for (let card: Element | null = control.parentElement, depth = 0; card && depth < 9 && card !== document.body; card = card.parentElement, depth++) {
    const links = new Map<string, string>();
    for (const link of card.querySelectorAll("a[href]")) {
      const url = absoluteUrl(link.getAttribute("href"));
      const id = productIdentity(url, store);
      if (id && url && productPath.test(new URL(url).pathname)) links.set(id, url);
    }
    if (links.size > 1) return null;
    const delivery = links.size && card.querySelector("img") ? estimateIn(card) : null;
    if (delivery) return { url: [...links.values()][0], delivery };
  }
  return null;
}
