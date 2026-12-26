import type { CartStore } from "../../lib/cart";
import { productIdentity } from "../../lib/cart";
import { absoluteUrl, visible } from "./dom";

/**
 * Some stores keep a small cart open beside the page. It often leaves out names and options, so it is never recorded.
 * It does show when the shopper changes something there, which is the cue to read the full cart again.
 */
const sideCart = ["sidecart", "side-cart", "side_cart", "sidebar-cart", "minicart", "mini-cart", "mini_cart"]
  .flatMap(name => [`[class*=${name} i]`, `[id*=${name} i]`]).join(", ");

export function inSideCart(target: Element) {
  return !!target.closest(sideCart);
}

/** The products and quantities in the visible side cart, or null when there is none or it is still updating. */
export function sideCartContents(store: CartStore): string | null {
  const panels = [...document.querySelectorAll(sideCart)].filter(visible);
  if (!panels.length) return null;
  const products = new Set<string>();
  const fields = new Set<HTMLInputElement | HTMLSelectElement>();
  for (const panel of panels) {
    for (const link of panel.querySelectorAll("a[href]")) {
      const url = absoluteUrl(link.getAttribute("href"));
      const id = url && new URL(url).pathname !== "/" ? productIdentity(url, store) : null;
      if (id?.startsWith("#")) products.add(id);
    }
    for (const field of panel.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")) {
      if (/^\d{1,3}$/.test(field.value) && !/^(?:checkbox|radio|hidden)$/.test(field.type)) fields.add(field);
    }
  }
  const quantities = [...fields].map(field => Number(field.value));
  // A line at 0 is waiting for the shopper to confirm its removal.
  if (quantities.includes(0)) return null;
  return JSON.stringify([[...products].sort(), quantities]);
}
