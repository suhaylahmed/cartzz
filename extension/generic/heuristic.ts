import type { Item, PriceCurrency, Reading } from "../../lib/cart";
import { absoluteUrl, amounts, hash, imageSource, rendered, textOf, tidy, visible } from "./dom";
import { deliveryIn, quantityIn, testIds, unitPriceFrom } from "./recipe";

/**
 * Reads a cart page Cartfolio has no recipe for. A cart line is the smallest block around a product photo
 * that also holds a price, a product name and a quantity. Lines repeat with the same structure, so the
 * largest group of alike blocks wins. Recommendation strips, wishlists and saved-for-later lists are skipped.
 */
const skipped = "header, nav, footer, [role=navigation], [aria-label*=recommend i], [class*=recommend i], [id*=recommend i], " +
  "[class*=carousel i], [class*=similar i], [class*=wishlist i], [class*=saved-for-later i], [class*=savedforlater i], " +
  "[class*=recently i], [class*=upsell i], [class*=cross-sell i], [class*=crosssell i], " +
  // Promotions and payment-plan widgets carry prices and photos but are not cart lines.
  "[class*=banner i], [id*=banner i], [class*=promo i], [class*=advert i], [class*=installment i], [class*=paymentTrack i], [class*=bnpl i]";
const skippedHeading = /recommend|you may|also like|similar|saved for later|wishlist|recently viewed|frequently bought|customers also|sponsored/i;
const emptyCart = /(?:your|the) (?:shopping )?(?:cart|bag|basket|trolley) is (?:currently )?empty|no items in (?:your )?(?:shopping )?(?:cart|bag|basket)|(?:cart|bag|basket) is empty|nothing in your (?:cart|bag|basket)|haven'?t added anything/i;
const actionText = /^(?:remove|delete|save for later|move to (?:wishlist|bag|cart)|edit|change|update|wishlist|share|-|\+|×|x|know more|view (?:details|offers?|more)|see (?:details|more)|details|more|offers?|apply|view|learn more|read more|t&c|terms|help|apply now|shop now|buy now|sign up|join now|subscribe|get started|explore|claim now|activate)$/i;

export type HeuristicResult = { reading: Reading | null; rows: Element[]; region: Element | null; confident: boolean };

function underSkippedSection(node: Element) {
  if (node.closest(skipped)) return true;
  for (let section = node.closest("section, [role=region], aside"); section; section = section.parentElement?.closest("section, [role=region], aside") ?? null) {
    const heading = section.querySelector("h1, h2, h3, h4");
    if (heading && skippedHeading.test(heading.textContent ?? "")) return true;
  }
  return false;
}

function signature(node: Element) {
  const classes = [...node.classList].filter(name => !/\d{3,}|active|selected|first|last|odd|even/i.test(name)).sort().slice(0, 4);
  return node.tagName + "." + classes.join(".");
}

function productName(row: Element) {
  const links = [...row.querySelectorAll("a[href]")].filter(visible)
    .map(link => textOf(link)).filter((value): value is string => !!value && value.length >= 3 && value.length <= 220 && !actionText.test(value) && !amounts(value, "INR").length);
  links.sort((a, b) => b.length - a.length);
  if (links[0]) return links[0];
  const heading = [...row.querySelectorAll("[itemprop=name], " + testIds("product-name") + ", " + testIds("productname") + ", " + testIds("title") +
    ", h2, h3, h4, h5, [class*=product-name i], [class*=productname i], [class*=title i], [class*=name i], " + testIds("name"))]
    .filter(visible).map(textOf).find(value => value && value.length >= 3 && value.length <= 220 && !amounts(value, "INR").length && !actionText.test(value));
  if (heading) return heading;
  // Last resort: the longest plain line of text that is not a price, a label or a control.
  const lines = [...row.querySelectorAll("span, div, p, a, h2, h3, h4, h5, strong")].filter(node => node.children.length <= 1 && visible(node))
    .map(textOf).filter((value): value is string => !!value && value.length >= 12 && value.length <= 220 && !actionText.test(value)
      && !amounts(value, "INR").length && !/^(?:size|colou?r|qty|quantity|delivery|deliver|get it|sold by|seller|return|\d)/i.test(value));
  lines.sort((a, b) => b.length - a.length);
  return lines[0] ?? null;
}

function variantOf(row: Element) {
  const parts = new Set<string>();
  for (const node of row.querySelectorAll("p, span, div, li, dd")) {
    if (node.children.length > 2) continue;
    const value = tidy(node.textContent);
    const match = value?.match(/^(size|colou?r|variant|pack|style|shade|storage|capacity|flavou?r|weight)\s*:?\s*(.{1,40})$/i);
    if (match && !/qty|quantity/i.test(match[2])) {
      const label = match[1][0].toUpperCase() + match[1].slice(1).toLowerCase();
      if (![...parts].some(part => part.startsWith(label + " "))) parts.add(label + " " + match[2].trim());
    }
    if (parts.size >= 3) break;
  }
  return parts.size ? [...parts].join(" · ").slice(0, 120) : null;
}

function rowKey(row: Element, url: string | null, name: string, variant: string | null) {
  for (const attribute of ["data-cart-item-key", "data-line-item-key", "data-item-key", "data-key", "data-item-id", "data-cart-item-id",
    "data-line-item-id", "data-variant-id", "data-sku", "data-product-id", "data-id"]) {
    const value = row.getAttribute(attribute);
    if (value && /^[a-z0-9._:-]{1,120}$/i.test(value)) return attribute.replace(/^data-/, "").slice(0, 12) + ":" + value;
  }
  let path = name;
  try { if (url) path = new URL(url).pathname; } catch { /* keep the name */ }
  return "h:" + hash(path + "|" + (variant ?? ""));
}

/** Finds the smallest block around a photo that holds a price, a name and ideally a quantity. */
function lineAround(image: Element, fallback: PriceCurrency): { row: Element; hasQuantity: boolean } | null {
  let loose: Element | null = null;
  let node: Element | null = image.parentElement;
  for (let depth = 0; node && depth < 8 && node !== document.body; depth++, node = node.parentElement) {
    const text = textOf(node) ?? "";
    if (text.length > 1500 || node.querySelectorAll("img").length > 4) break;
    if (!amounts(text, fallback).length || !productName(node)) continue;
    if (quantityIn(node)) return { row: node, hasQuantity: true };
    loose ??= node;
  }
  return loose ? { row: loose, hasQuantity: false } : null;
}

export function heuristicCart(fallback: PriceCurrency): HeuristicResult {
  const scope = document.querySelector("main, [role=main], #main, #content") ?? document.body;
  if (!scope) return { reading: null, rows: [], region: null, confident: false };
  const images = [...scope.querySelectorAll("img, picture, [role=img]")].filter(image => {
    if (!rendered(image) || underSkippedSection(image)) return false;
    const box = image.getBoundingClientRect();
    return box.width >= 32 && box.height >= 32;
  });
  const lines = new Map<Element, boolean>();
  for (const image of images.slice(0, 200)) {
    const found = lineAround(image, fallback);
    if (found) lines.set(found.row, (lines.get(found.row) ?? false) || found.hasQuantity);
  }
  // Keep the innermost blocks only.
  const blocks = [...lines.keys()].filter(block => ![...lines.keys()].some(other => other !== block && block.contains(other)));
  const groups = new Map<string, Element[]>();
  for (const block of blocks) {
    const key = signature(block) + "|" + (block.parentElement ? signature(block.parentElement) : "");
    groups.set(key, [...groups.get(key) ?? [], block]);
  }
  // Cart lines carry a quantity control and recommendation tiles don't, so groups with quantities win before size.
  const withQuantity = (group: Element[]) => group.filter(row => lines.get(row)).length / group.length;
  const rows = [...groups.values()].sort((a, b) => withQuantity(b) - withQuantity(a) || b.length - a.length)[0] ?? [];
  if (!rows.length) {
    const empty = emptyCart.test(textOf(scope)?.slice(0, 4000) ?? "");
    return { reading: empty ? { kind: "snapshot", items: [] } : null, rows: [], region: scope, confident: empty };
  }
  const items: Item[] = [];
  const keys = new Set<string>();
  // Without a visible quantity control a line counts as one unit, and the result is marked unsure so a
  // recipe can be learned for the store.
  const confident = rows.every(row => lines.get(row));
  // Lines with no quantity anywhere may be offer cards (credit cards, payment plans) rather than cart lines. They
  // count only when every one has a product photo (not an icon) and a link; otherwise a recipe is learned instead.
  const productLike = (row: Element) => {
    const photo = imageSource(row.querySelector("img, picture img"));
    return !!photo && !/\.svg(?:$|\?)/i.test(photo) && !!row.querySelector("a[href]");
  };
  if (!rows.some(row => lines.get(row)) && !rows.every(productLike)) return { reading: null, rows, region: commonAncestor(rows), confident: false };
  let complete = true;
  for (const row of rows) {
    const name = productName(row);
    const qty = quantityIn(row) ?? 1;
    const money = unitPriceFrom(row, qty, fallback);
    if (!name || !money) { complete = false; continue; }
    const link = [...row.querySelectorAll("a[href]")].find(anchor => textOf(anchor) === name) ?? row.querySelector("a[href]");
    const url = absoluteUrl(link?.getAttribute("href"));
    const variant = variantOf(row);
    let key = rowKey(row, url, name, variant);
    while (keys.has(key)) key += "~";
    keys.add(key);
    const image = row.querySelector("img, picture img, [role=img]");
    items.push({ key, name: name.slice(0, 220), variant, quantity: qty, pricePaise: money.minor, priceCurrency: money.currency,
      url, imageUrl: imageSource(image), delivery: deliveryIn(row) });
  }
  const region = commonAncestor(rows);
  return { reading: complete && items.length === rows.length ? { kind: "snapshot", items } : null, rows, region, confident: confident && complete };
}

function commonAncestor(nodes: Element[]) {
  let ancestor: Element | null = nodes[0]?.parentElement ?? null;
  while (ancestor && !nodes.every(node => ancestor!.contains(node))) ancestor = ancestor.parentElement;
  return ancestor;
}
