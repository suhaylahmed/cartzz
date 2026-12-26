import type { PriceCurrency, Reading } from "../../lib/cart";
import { catalogEntry, recipeSchema, storefrontCurrency, type DomRecipe, type Recipe, type WebStoreId } from "../../lib/web-stores";
import type { Adapter } from "../adapters";
import { cartReaderStore, storeFor, webCartPage } from "../config";
import { bundledRecipe } from "../recipes";
import { absoluteUrl, currencyOf, pageCurrency } from "./dom";
import { cartPageEvidence, heuristicCart, matchesCartCount, visibleCartDrawer } from "./heuristic";
import { inSideCart, sideCartContents } from "./side-cart";
import { detectPlatform, fetchPlatformCart, type Platform } from "./platforms";
import { addConfirmed, cartBadgeCount, isAddControl, openCartDrawer, previewFor } from "./product";
import { fetchJsonRecipe, readDomRecipe, readSavedRows, recipeCartPage, recipeCount, recipeCurrency, shows } from "./recipe";
import { maskedSkeleton } from "./skeleton";

declare const __LOCAL_PILOT__: boolean;

/** How long a store's recipe may fail on a loaded cart page before the heuristic is used instead. */
const recipeGrace = 3000;
/** How long an empty cart must stay on screen at a store known to show one while its items are still loading. */
const emptyHold = 2500;
/** How long a cart may stay unreadable before the shopper is asked to check it. */
const unsureLimit = 6000;

/**
 * Reads any shop's cart. In order: the platform's own cart JSON (Shopify, WooCommerce, Magento, BigCommerce),
 * then a bundled recipe, then the cart-page heuristic. Local pilots can also learn recipes from the server.
 * Add-to-cart clicks are recognised by their labels and confirmed by a grown badge or an "Added to cart" message.
 */
export function genericAdapter(store: WebStoreId): Adapter & { subscribe(listener: () => void): void } {
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  // Known from the start, so an early heuristic read never records rougher lines than the recipe's.
  let recipe: Recipe | null = bundledRecipe(store);
  let platform: Platform | null | undefined;
  let fetched: Reading | null = null;
  let fetchedAt: number | undefined;
  let fetching = false;
  let refetchQueued = false;
  let watchCartUntil = 0;
  let confirmAdd: { alreadyVisible: boolean; until: number } | undefined;
  let learning = false;
  let unsureSince = 0;
  let recipeFailingSince = 0;
  let recipeCheck: ReturnType<typeof setTimeout> | undefined;
  let savedMissingSince = 0;
  let emptySince = 0;
  /** The page on which cart lines were last read, so removing the last one there is known to be real. */
  let linesSeenOn: string | undefined;
  let savedCheck: ReturnType<typeof setTimeout> | undefined;
  let lastFetch = 0;
  let lastDetection = 0;
  let disposed = false;
  const lifecycle = new AbortController();

  const catalog = catalogEntry(store);
  const bareSelector = store === "web:zepto.com" ? "button[data-mode][data-show-variant-selector]" : undefined;
  const fallback = (): PriceCurrency => (recipe && !("json" in recipe) ? recipeCurrency(recipe) : null) ?? pageCurrency() ?? currencyOf(catalog?.currency) ?? storefrontCurrency(store) ?? "INR";
  const canFetchCart = () => !!platform || (!!recipe && "json" in recipe);
  const selfReads = () => fetched !== null;
  const onCartPage = () => (cartReaderStore(location.href) === store &&
    !(catalog?.cartDrawer && location.hash === new URL(catalog.cart).hash)) ||
    !!(recipe && !("json" in recipe) && recipeCartPage(recipe));
  const eligible = () => storeFor(location.href) === store && (onCartPage() ||
    !/(?:^|\/)(?:account|sign-?in|log-?in|auth|orders?|address|payment|checkout|captcha|blocked)(?:\/|$)/i.test(location.pathname));

  /**
   * Adds the store's saved-for-later list to a cart reading. The list can render after the cart, so it counts as
   * empty only once it has been missing for a few seconds. Until then the saved items already stored are kept.
   */
  function withSaved(reading: Extract<Reading, { kind: "snapshot" }>): Reading {
    if (!recipe || "json" in recipe || !recipe.saved || !onCartPage()) return reading;
    const saved = readSavedRows(recipe, fallback());
    if (!saved) return reading;
    if (saved.length) { savedMissingSince = 0; return { ...reading, saved }; }
    savedMissingSince ||= Date.now();
    if (Date.now() - savedMissingSince >= 3000) return { ...reading, saved };
    clearTimeout(savedCheck);
    savedCheck = setTimeout(notify, 3100);
    return reading;
  }

  /** Notifies again after a delay, for a cart that has to stay the same for a while before it is believed. */
  function checkAgain(delay: number) {
    clearTimeout(recipeCheck);
    recipeCheck = setTimeout(notify, delay + 50);
  }

  /** Reads a cart that only its recipe may read. Anything it can't confirm is reported instead of guessed. */
  function readOwned(owned: DomRecipe, emptyShown: boolean, settling: boolean): Reading | null {
    const page = location.pathname;
    const reading = settling ? null : readDomRecipe(owned, fallback());
    if (reading?.kind === "snapshot" && reading.items.length) {
      unsureSince = emptySince = 0;
      linesSeenOn = page;
      return withSaved(reading);
    }
    const empty = !settling && !shows(owned.rows) && (reading?.kind === "snapshot" || (!owned.empty && emptyShown));
    if (!empty) emptySince = 0;
    else {
      emptySince ||= Date.now();
      const held = Date.now() - emptySince;
      const believed = !owned.emptyNeedsBadge || linesSeenOn === page ||
        (held >= emptyHold && !cartBadgeCount(owned.badge));
      if (believed) {
        unsureSince = 0;
        return withSaved({ kind: "snapshot", items: [] });
      }
      if (held < emptyHold) { checkAgain(emptyHold - held); return null; }
    }
    if (document.readyState !== "complete") return null;
    unsureSince ||= Date.now();
    const unsure = Date.now() - unsureSince;
    if (unsure > unsureLimit) return { kind: "attention" };
    checkAgain(unsureLimit - unsure);
    return null;
  }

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

  const loadRecipe = __LOCAL_PILOT__ ? async () => {
    try {
      const answer = await chrome.runtime.sendMessage({ type: "web-recipe" }) as { recipe?: unknown } | undefined;
      const parsed = recipeSchema.safeParse(answer?.recipe);
      if (!disposed && parsed.success) { recipe = parsed.data; notify(); void refetch(); }
    } catch { /* The worker may be restarting. */ }
  } : undefined;

  /**
   * Asks the server to learn a recipe from a masked outline of the cart (no text, prices, links or images),
   * then keeps it only if it reads the same number of lines the heuristic found.
   */
  const learn = __LOCAL_PILOT__ ? async (region: Element, expectedRows: number) => {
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
  } : undefined;

  const detect = () => {
    if (platform || document.readyState === "loading" || Date.now() - lastDetection < 2000) return;
    lastDetection = Date.now();
    platform = detectPlatform();
    if (platform) void refetch();
  };
  void loadRecipe?.();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", detect, { once: true, signal: lifecycle.signal });
  else detect();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - lastFetch > 5000) void refetch();
  }, { signal: lifecycle.signal });

  return {
    subscribe(listener) { listeners.add(listener); },
    dispose() { disposed = true; clearTimeout(savedCheck); clearTimeout(recipeCheck); lifecycle.abort(); listeners.clear(); },
    currentPath: eligible,
    selfReads,
    readingStartedAt: () => fetchedAt,
    ...(catalog?.cartDrawer ? { openCart() {
      if (location.hash !== new URL(catalog.cart).hash || visibleCartDrawer()) return true;
      openCartDrawer();
      return false;
    } } : {}),
    cartPage: () => onCartPage() || !!visibleCartDrawer(),
    sideCart: () => onCartPage() || visibleCartDrawer() || selfReads() ? null : sideCartContents(store),
    inSideCart: target => !onCartPage() && inSideCart(target),
    read() {
      detect();
      const now = Date.now();
      const freshness = now < watchCartUntil ? 750 : onCartPage() ? 1500 : 20000;
      if (canFetchCart() && now - lastFetch > freshness) void refetch();
      if (fetched) return fetched;
      const drawer = visibleCartDrawer();
      if (!onCartPage()) { savedMissingSince = emptySince = 0; linesSeenOn = undefined; }
      if (!onCartPage() && !drawer) return null;
      if (recipe && !("json" in recipe) && recipe.owns && onCartPage() && shows(recipe.owns)) {
        const page = cartPageEvidence();
        return page && readOwned(recipe, page.empty, page.pending);
      }
      const evidence = cartPageEvidence(drawer);
      if (!evidence || evidence.pending) return null;
      // A recipe's count is known to be lines. A count found on an unknown page may be lines or units.
      const lineCount = recipe && !("json" in recipe) ? recipeCount(recipe) : null;
      const complete = (reading: Reading) => lineCount === null ? matchesCartCount(reading, evidence.count)
        : reading.kind === "snapshot" && reading.items.length === lineCount;
      // An explicit empty cart takes priority over recommendations and previously learned selectors.
      if (evidence.empty && !lineCount) {
        unsureSince = recipeFailingSince = 0;
        return withSaved({ kind: "snapshot", items: [] });
      }
      if (recipe && !("json" in recipe)) {
        const reading = readDomRecipe(recipe, fallback());
        if (reading?.kind === "snapshot" && (reading.items.length || !evidence.explicit.length) &&
            complete(reading)) {
          unsureSince = recipeFailingSince = 0;
          return withSaved(reading);
        }
        // Stores can clear their lines for a moment while loading (AliExpress shows quantity 0 and no option). The
        // heuristic would fill those gaps with guesses, so it takes over only once the recipe has kept failing.
        if (!drawer) {
          recipeFailingSince ||= Date.now();
          const failing = document.readyState === "complete" ? Date.now() - recipeFailingSince : 0;
          if (failing < recipeGrace) {
            checkAgain(recipeGrace - failing);
            return null;
          }
        }
        // A recipe that stops matching is reported, so the server re-learns it after a few failures.
        if (__LOCAL_PILOT__ && document.readyState === "complete" && !unsureSince) {
          unsureSince = Date.now();
          void chrome.runtime.sendMessage({ type: "recipe-result", works: false }).catch(() => {});
        }
      }
      const result = heuristicCart(fallback(), evidence);
      if (learn && !drawer && result.rows.length && !result.confident && result.region && document.readyState === "complete") {
        void learn(result.region, result.rows.length);
      }
      if (result.reading && (!drawer || result.confident) && complete(result.reading)) {
        unsureSince = 0;
        return result.reading;
      }
      // A cart page that never yields lines asks the shopper to check it instead of recording a wrong cart.
      if (document.readyState === "complete") {
        unsureSince ||= Date.now();
        if (Date.now() - unsureSince > unsureLimit) return { kind: "attention" };
      }
      return null;
    },
    cartCount: () => cartBadgeCount(recipe?.badge),
    cartConfirmed() {
      if (!confirmAdd || confirmAdd.until < Date.now()) return false;
      if (!addConfirmed()) { confirmAdd.alreadyVisible = false; return false; }
      if (confirmAdd.alreadyVisible) return false;
      confirmAdd = undefined;
      return { cartKey: null };
    },
    watchClick(target) {
      const drawer = visibleCartDrawer();
      const control = isAddControl(target, recipe?.addControl, bareSelector);
      if (onCartPage() || drawer?.contains(target)) {
        followCartEdit();
        if (onCartPage() || !control) return true;
      } else if (control) {
        followCartEdit();
      }
      if (!control) return false;
      confirmAdd = { alreadyVisible: addConfirmed(), until: Date.now() + 10000 };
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
