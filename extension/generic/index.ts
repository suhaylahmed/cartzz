import type { PriceCurrency, Reading } from "../../lib/cart";
import { catalogEntry, recipeSchema, type Recipe, type WebStoreId } from "../../lib/web-stores";
import type { Adapter } from "../adapters";
import { cartReaderStore } from "../config";
import { currencyOf, pageCurrency } from "./dom";
import { heuristicCart } from "./heuristic";
import { detectPlatform, fetchPlatformCart, type Platform } from "./platforms";
import { addConfirmed, cartBadgeCount, isAddControl, previewFor } from "./product";
import { fetchJsonRecipe, readDomRecipe, recipeCartPage } from "./recipe";
import { maskedSkeleton } from "./skeleton";

/**
 * Reads any shop's cart. In order: the platform's own cart JSON (Shopify, WooCommerce, Magento, BigCommerce),
 * then a bundled or learned recipe, then the cart-page heuristic. Add-to-cart clicks on any page are
 * recognised by their labels and confirmed by a grown badge or an "Added to cart" message.
 */
export function genericAdapter(store: WebStoreId): Adapter & { subscribe(listener: () => void): void } {
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  let recipe: Recipe | null = null;
  let platform: Platform | null | undefined;
  let fetched: Reading | null = null;
  let fetching = false;
  let learning = false;
  let unsureSince = 0;
  let lastFetch = 0;

  const fallback = (): PriceCurrency => currencyOf(catalogEntry(store)?.currency) ?? pageCurrency() ?? "INR";
  const selfReads = () => !!platform || (!!recipe && "json" in recipe);
  const onCartPage = () => recipe && !("json" in recipe) && (recipe.cartPath || recipe.cartUrl)
    ? recipeCartPage(recipe) : cartReaderStore(location.href) === store;

  async function refetch() {
    if (fetching || !selfReads()) return;
    fetching = true;
    lastFetch = Date.now();
    try {
      const items = platform ? (await fetchPlatformCart(platform, fallback()))?.items
        : recipe && "json" in recipe ? await fetchJsonRecipe(recipe, fallback()) : null;
      if (items) {
        fetched = { kind: "snapshot", items };
        notify();
      }
    } catch { /* The next add or visit retries. */ }
    finally { fetching = false; }
  }

  async function loadRecipe(refresh = false) {
    try {
      const answer = await chrome.runtime.sendMessage({ type: "web-recipe", refresh }) as { recipe?: unknown } | undefined;
      const parsed = recipeSchema.safeParse(answer?.recipe);
      if (parsed.success) { recipe = parsed.data; notify(); void refetch(); }
    } catch { /* The worker may be restarting. */ }
  }

  /**
   * Asks the server to learn a recipe from a masked outline of the cart (no text, prices, links or images),
   * then keeps it only if it reads the same number of lines the heuristic found.
   */
  async function learn(region: Element, expectedRows: number) {
    if (learning) return;
    learning = true;
    try {
      const answer = await chrome.runtime.sendMessage({ type: "learn-recipe", path: location.pathname,
        skeleton: maskedSkeleton(region), rows: expectedRows }) as { recipe?: unknown } | undefined;
      const parsed = recipeSchema.safeParse(answer?.recipe);
      if (!parsed.success || "json" in parsed.data) return;
      const trial = readDomRecipe(parsed.data, fallback());
      const works = trial?.kind === "snapshot" && trial.items.length === expectedRows;
      await chrome.runtime.sendMessage({ type: "recipe-result", works }).catch(() => {});
      if (works) { recipe = parsed.data; notify(); }
    } catch { /* Learning is best effort. */ }
  }

  const detect = () => {
    if (platform !== undefined || document.readyState === "loading") return;
    platform = detectPlatform();
    if (platform) void refetch();
  };
  void loadRecipe();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", detect, { once: true });
  else detect();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - lastFetch > 5000) void refetch();
  });

  return {
    subscribe(listener) { listeners.add(listener); },
    currentPath: () => true,
    selfReads,
    liveReading: () => selfReads(),
    read() {
      detect();
      if (selfReads()) {
        // Page changes (a quantity stepper, a remove button) prompt a fresh fetch, more often on the cart page.
        if (Date.now() - lastFetch > (cartReaderStore(location.href) === store ? 1500 : 20000)) void refetch();
        return fetched;
      }
      if (!onCartPage()) return null;
      if (recipe && !("json" in recipe)) {
        const reading = readDomRecipe(recipe, fallback());
        if (reading) return reading;
        // A recipe that stops matching is reported, so the server re-learns it after a few failures.
        if (document.readyState === "complete" && !unsureSince) {
          unsureSince = Date.now();
          void chrome.runtime.sendMessage({ type: "recipe-result", works: false }).catch(() => {});
        }
      }
      const result = heuristicCart(fallback());
      if (result.rows.length && !result.confident && result.region && document.readyState === "complete") void learn(result.region, result.rows.length);
      if (result.reading) return result.reading;
      // A cart page that never yields lines asks the shopper to check it instead of recording a wrong cart.
      if (document.readyState === "complete") {
        unsureSince ||= Date.now();
        if (Date.now() - unsureSince > 6000) return { kind: "attention" };
      }
      return null;
    },
    cartCount: () => cartBadgeCount(recipe?.badge),
    cartConfirmed: () => addConfirmed() ? { cartKey: null } : false,
    watchClick(target) {
      const control = isAddControl(target, recipe?.addControl);
      if (!control) return false;
      if (selfReads()) for (const delay of [350, 1200, 3000, 6500]) setTimeout(() => void refetch(), delay);
      return { cartKey: null, preview: previewFor(control, fallback()) };
    }
  };
}
