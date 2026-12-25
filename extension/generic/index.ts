import type { PriceCurrency, Reading } from "../../lib/cart";
import { catalogEntry, recipeSchema, storefrontCurrency, type Recipe, type WebStoreId } from "../../lib/web-stores";
import type { Adapter } from "../adapters";
import { cartReaderStore, storeFor, webCartPage } from "../config";
import { absoluteUrl, currencyOf, pageCurrency } from "./dom";
import { cartPageEvidence, heuristicCart, matchesCartCount, visibleCartDrawer } from "./heuristic";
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
  let fetchedAt: number | undefined;
  let fetching = false;
  let refetchQueued = false;
  let watchCartUntil = 0;
  let learning = false;
  let unsureSince = 0;
  let lastFetch = 0;
  let lastDetection = 0;
  let disposed = false;
  const lifecycle = new AbortController();

  const fallback = (): PriceCurrency => pageCurrency() ?? currencyOf(catalogEntry(store)?.currency) ?? storefrontCurrency(store) ?? "INR";
  const canFetchCart = () => !!platform || (!!recipe && "json" in recipe);
  const selfReads = () => fetched !== null;
  const onCartPage = () => cartReaderStore(location.href) === store || !!(recipe && !("json" in recipe) && recipeCartPage(recipe));
  const eligible = () => storeFor(location.href) === store && (onCartPage() ||
    !/(?:^|\/)(?:account|sign-?in|log-?in|auth|orders?|address|payment|checkout|captcha|blocked)(?:\/|$)/i.test(location.pathname));

  async function refetch() {
    if (disposed || !canFetchCart() || !eligible()) return;
    if (fetching) { refetchQueued = true; return; }
    fetching = true;
    const startedAt = lastFetch = Date.now();
    let next: Reading | null = null;
    try {
      const items = platform ? (await fetchPlatformCart(platform, fallback()))?.items
        : recipe && "json" in recipe ? await fetchJsonRecipe(recipe, fallback()) : null;
      if (items) next = { kind: "snapshot", items };
    } catch { /* Fall through to the visible cart if the store's endpoint is unavailable. */ }
    finally {
      const hadReading = fetched !== null;
      fetched = next;
      fetchedAt = next ? startedAt : undefined;
      fetching = false;
      if (!disposed && (next || hadReading)) notify();
      if (refetchQueued) {
        refetchQueued = false;
        void refetch();
      }
    }
  }
  function followCartEdit() {
    watchCartUntil = Date.now() + 12500;
    if (canFetchCart()) for (const delay of [350, 1200, 2800, 6500]) setTimeout(() => void refetch(), delay);
  }

  async function loadRecipe(refresh = false) {
    try {
      const answer = await chrome.runtime.sendMessage({ type: "web-recipe", refresh }) as { recipe?: unknown } | undefined;
      const parsed = recipeSchema.safeParse(answer?.recipe);
      if (!disposed && parsed.success) { recipe = parsed.data; notify(); void refetch(); }
    } catch { /* The worker may be restarting. */ }
  }

  /**
   * Asks the server to learn a recipe from a masked outline of the cart (no text, prices, links or images),
   * then keeps it only if it reads the same number of lines the heuristic found.
   */
  async function learn(region: Element, expectedRows: number) {
    if (disposed || learning) return;
    learning = true;
    try {
      const answer = await chrome.runtime.sendMessage({ type: "learn-recipe", path: location.pathname,
        skeleton: maskedSkeleton(region), rows: expectedRows }) as { recipe?: unknown } | undefined;
      const parsed = recipeSchema.safeParse(answer?.recipe);
      if (disposed || !parsed.success || "json" in parsed.data) return;
      const trial = readDomRecipe(parsed.data, fallback());
      const works = trial?.kind === "snapshot" && trial.items.length === expectedRows;
      await chrome.runtime.sendMessage({ type: "recipe-result", works }).catch(() => {});
      if (works) { recipe = parsed.data; notify(); }
    } catch { /* Learning is best effort. */ }
  }

  const detect = () => {
    if (platform || document.readyState === "loading" || Date.now() - lastDetection < 2000) return;
    lastDetection = Date.now();
    platform = detectPlatform();
    if (platform) void refetch();
  };
  void loadRecipe();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", detect, { once: true, signal: lifecycle.signal });
  else detect();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - lastFetch > 5000) void refetch();
  }, { signal: lifecycle.signal });

  return {
    subscribe(listener) { listeners.add(listener); },
    dispose() { disposed = true; lifecycle.abort(); listeners.clear(); },
    currentPath: eligible,
    selfReads,
    readingStartedAt: () => fetchedAt,
    cartPage: () => onCartPage() || !!visibleCartDrawer(),
    read() {
      detect();
      const now = Date.now();
      const freshness = now < watchCartUntil ? 750 : onCartPage() ? 1500 : 20000;
      if (canFetchCart() && now - lastFetch > freshness) void refetch();
      if (fetched) return fetched;
      const drawer = visibleCartDrawer();
      if (!onCartPage() && !drawer) return null;
      const evidence = cartPageEvidence(drawer);
      if (!evidence || evidence.pending) return null;
      // An explicit empty cart takes priority over recommendations and previously learned selectors.
      if (evidence.empty) {
        unsureSince = 0;
        return { kind: "snapshot", items: [] };
      }
      if (recipe && !("json" in recipe)) {
        const reading = readDomRecipe(recipe, fallback());
        if (reading?.kind === "snapshot" && (reading.items.length || !evidence.explicit.length) &&
            matchesCartCount(reading, evidence.count)) {
          unsureSince = 0;
          return reading;
        }
        // A recipe that stops matching is reported, so the server re-learns it after a few failures.
        if (document.readyState === "complete" && !unsureSince) {
          unsureSince = Date.now();
          void chrome.runtime.sendMessage({ type: "recipe-result", works: false }).catch(() => {});
        }
      }
      const result = heuristicCart(fallback(), evidence);
      if (!drawer && result.rows.length && !result.confident && result.region && document.readyState === "complete") void learn(result.region, result.rows.length);
      if (result.reading && (!drawer || result.confident) && matchesCartCount(result.reading, evidence.count)) {
        unsureSince = 0;
        return result.reading;
      }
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
      const drawer = visibleCartDrawer();
      const control = isAddControl(target, recipe?.addControl);
      if (onCartPage() || drawer?.contains(target)) {
        followCartEdit();
        if (onCartPage() || !control) return true;
      } else if (control) {
        followCartEdit();
      }
      if (!control) return false;
      return { cartKey: null, preview: previewFor(control, fallback()) };
    },
    cartLink() {
      for (const anchor of document.querySelectorAll("header a[href], [role=banner] a[href], a[aria-label][href]")) {
        const href = absoluteUrl(anchor.getAttribute("href"));
        if (href && storeFor(href) === store && webCartPage(store, new URL(href))) return href;
      }
      return null;
    }
  };
}
