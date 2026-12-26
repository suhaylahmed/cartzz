import type { PriceCurrency } from "../../lib/cart";
import { genericCartPath } from "../config";
import { absoluteUrl, amounts, currencyOf, hash, imageSource, isAddLabel, jsonLdProducts, textOf, tidy, visible } from "./dom";

/** What a shopper added, for the dashboard to show until the cart read lands. */
export type GenericPreview = { key: string; name: string; pricePaise: number | null; priceCurrency: PriceCurrency; url: string | null; imageUrl: string | null };

const controls = "button, [role=button], input[type=submit], input[type=button], a";
const bareAdd = /^(?:\+\s*)?add$/i;

export function controlFor(target: Element) {
  const control = target.closest(controls);
  return control instanceof HTMLElement ? control : null;
}

function controlLabel(control: HTMLElement) {
  const value = control instanceof HTMLInputElement ? control.value : null;
  return tidy(control.getAttribute("aria-label") ?? value ?? control.innerText ?? control.textContent)?.slice(0, 260) ?? "";
}

/** Whether a click is on an add-to-cart control. A bare "ADD" needs a product card or a known store control. */
export function isAddControl(target: Element, custom?: string | null, bareSelector?: string) {
  const control = controlFor(target);
  if (!control || control.closest("header, nav, footer") || (control as HTMLButtonElement).disabled) return null;
  const label = controlLabel(control);
  if (custom) {
    try { if (new RegExp(custom, "i").test(label)) return control; } catch { /* fall back to the generic labels */ }
  }
  const id = ["data-testid", "data-test", "data-auto-id", "data-at", "name", "id"].map(name => control.getAttribute(name))
    .find(value => value && /^(?:add[-_]to[-_](?:cart|bag|basket)|addtocart)(?:[-_].*)?$/i.test(value));
  if (id || isAddLabel(label)) return control;
  if (bareAdd.test(label) && ((bareSelector && control.matches(bareSelector)) || productCard(control))) return control;
  return null;
}

/** The product card around a control on a listing, if any: one product link, a photo and a price. */
export function productCard(control: Element) {
  let node = control.parentElement;
  for (let depth = 0; node && depth < 7 && node !== document.body; depth++, node = node.parentElement) {
    const links = new Set([...node.querySelectorAll("a[href]")].map(link => absoluteUrl(link.getAttribute("href"))).filter(Boolean));
    if (links.size > 3 || node.querySelectorAll("img").length > 4) return null;
    if (node.querySelector("img") && amounts(textOf(node), "INR").length && (links.size >= 1 || node.querySelector("h2, h3, h4, [class*=name i], [class*=title i]"))) {
      const link = [...links][0] ?? null;
      try { if (link && new URL(link).pathname === location.pathname) return null; } catch { /* treat as a card */ }
      return node;
    }
  }
  return null;
}

export function previewFor(control: HTMLElement, fallback: PriceCurrency): GenericPreview | undefined {
  const card = productCard(control);
  if (card) {
    const link = card.querySelector("a[href]");
    const name = tidy([...card.querySelectorAll("a[href], h2, h3, h4, [class*=name i], [class*=title i]")]
      .map(node => textOf(node) ?? "").filter(text => text.length >= 3 && !amounts(text, fallback).length)
      .sort((a, b) => b.length - a.length)[0]);
    const money = amounts(textOf(card), fallback)[0] ?? null;
    const url = absoluteUrl(link?.getAttribute("href"));
    return name ? { key: "p:" + hash(url ?? name), name: name.slice(0, 220), pricePaise: money?.minor ?? null,
      priceCurrency: money?.currency ?? fallback, url, imageUrl: imageSource(card.querySelector("img")) } : undefined;
  }
  return productPagePreview(fallback);
}

/** The product on a product page: schema.org data first, then Open Graph and the page heading. */
export function productPagePreview(fallback: PriceCurrency): GenericPreview | undefined {
  const product = jsonLdProducts()[0];
  const meta = (property: string) => document.querySelector(`meta[property='${property}'], meta[name='${property}']`)?.getAttribute("content") ?? null;
  const offerValue = product ? (Array.isArray(product.offers) ? product.offers[0] : product.offers) as Record<string, unknown> | undefined : undefined;
  const name = tidy((product?.name as string | undefined) ?? meta("og:title") ?? textOf(document.querySelector("h1")));
  if (!name) return undefined;
  const currency = currencyOf(offerValue?.priceCurrency) ?? currencyOf(meta("product:price:currency")) ?? fallback;
  const rawPrice = Number(offerValue?.price ?? offerValue?.lowPrice ?? meta("product:price:amount"));
  const image = product?.image;
  const imageUrl = absoluteUrl(typeof image === "string" ? image : Array.isArray(image) ? String(image[0] ?? "") :
    (image as Record<string, unknown> | undefined)?.url as string | undefined ?? meta("og:image"));
  const url = absoluteUrl((product?.url as string | undefined) ?? document.querySelector("link[rel=canonical]")?.getAttribute("href") ?? location.href);
  const digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  return { key: "p:" + hash(url ?? name), name: name.slice(0, 220),
    pricePaise: Number.isFinite(rawPrice) && rawPrice > 0 ? Math.round(rawPrice * 10 ** digits) : null,
    priceCurrency: currency, url, imageUrl };
}

/** The header cart count, when the page shows exactly one. */
export function cartBadgeCount(custom?: string | null) {
  const counts = new Set<number>();
  const read = (node: Element) => {
    const label = node.getAttribute("aria-label") ?? node.getAttribute("title") ?? "";
    const fromLabel = label.match(/(\d{1,3})\s*(?:items?|products?|articles?)/i)?.[1];
    if (fromLabel) { counts.add(+fromLabel); return; }
    for (const child of [node, ...node.querySelectorAll("span, sup, div, b, i, em")]) {
      const text = tidy(child.textContent);
      if (child.children.length === 0 && text && /^\d{1,3}$/.test(text) && visible(child)) { counts.add(+text); return; }
    }
  };
  if (custom) {
    try { for (const node of document.querySelectorAll(custom)) read(node); } catch { /* ignore an invalid selector */ }
    return counts.size === 1 ? [...counts][0] : null;
  }
  for (const node of document.querySelectorAll("a[href], button, [role=button]")) {
    if (!node.closest("header, nav, [role=banner], [class*=header i]")) continue;
    const href = node.getAttribute("href") ?? "";
    let path = "";
    try { path = href ? new URL(href, location.href).pathname : ""; } catch { /* not a link */ }
    const label = (node.getAttribute("aria-label") ?? "") + " " + (node.getAttribute("title") ?? "") + " " + (node.getAttribute("class") ?? "");
    if (genericCartPath.test(path) || /\b(?:cart|bag|basket|trolley)\b/i.test(label)) read(node);
  }
  return counts.size === 1 ? [...counts][0] : null;
}

/** Opens a drawer-only store's cart from its own header. Ignore ambiguous or checkout controls. */
export function openCartDrawer() {
  const controls = [...document.querySelectorAll("button, [role=button]")].filter(control => {
    if (!(control instanceof HTMLElement) || !visible(control) || control.matches("[disabled], [aria-disabled=true], [type=submit]")) return false;
    if (control.closest("header, nav, [role=banner]") &&
        /^(?:open |view )?(?:(?:my|your|shopping) )?cart(?:\s*\(?(?:\d+ items?|\d+)\)?)?$/i.test(controlLabel(control))) return true;
    return /^(?:cart-icon|cart-btn|cart-button|open-cart)$/i.test(control.getAttribute("data-testid") ?? "");
  });
  if (controls.length === 1 && controls[0] instanceof HTMLElement) controls[0].click();
}

const addedMessage = /\b(?:added to (?:your |the )?(?:shopping )?(?:cart|bag|basket|trolley)|item added|added successfully|successfully added|in (?:your |the )?(?:cart|bag|basket) now|added for (?:get it shipped|same-day delivery|(?:in-store|store) pickup)|zum warenkorb hinzugefügt|ajouté au panier)\b/i;

/** A visible "Added to cart" message, toast or mini-cart. */
export function addConfirmed() {
  for (const node of document.querySelectorAll("[role=status], [role=alert], [aria-live], [class*=toast i], [class*=snackbar i], [class*=notification i], [class*=minicart i], [class*=mini-cart i], [class*=cart-drawer i], [class*=added i], dialog[open], [role=dialog]")) {
    if (visible(node) && addedMessage.test(textOf(node)?.slice(0, 400) ?? "")) return true;
  }
  return false;
}
