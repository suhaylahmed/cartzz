import { isAmazonStore, isAthleticStore, isMarketplaceStore, isWebStore, type Reading } from "../lib/cart";
import { demoAdapter, retailerAdapter } from "./adapters";
import { cartReaderStore, demo, origin, storeFor } from "./config";

declare const __CARTFOLIO_VERSION__: string;
const context = globalThis as typeof globalThis & { cartfolioContent?: { version: string; dispose: () => void } };
const store = storeFor(location.href);
if (store && context.cartfolioContent?.version !== __CARTFOLIO_VERSION__) {
  context.cartfolioContent?.dispose();
  const amazon = isAmazonStore(store);
  const adapter = demo && !isWebStore(store) ? demoAdapter(store, origin) : retailerAdapter(store);
  const listeners = new AbortController();
  const { signal } = listeners;
  let enabled = true;
  let scanning = false;
  let backgroundReaderUntil = 0;
  let openedCart = false;
  let nextCartOpen = 0;
  const openCartUntil = Date.now() + 20000;
  let last = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let followUpTimer: ReturnType<typeof setTimeout> | undefined;
  let readingStartedAt = Math.floor(performance.timeOrigin);
  let currentPath = location.pathname;
  let cartCheck: { before: number; url: string; expires: number } | undefined;
  const badgePage = () => store === "nykaa" ? location.pathname : location.href;
  // After a cart control is used, keep reading this tab for a short while even if the shopper switches
  // tabs (for example to the dashboard) before the retailer finishes updating the page.
  let intentUntil = 0;
  function attached() {
    if (chrome.runtime?.id) return true;
    dispose();
    return false;
  }
  async function send(message: object) {
    if (signal.aborted || !attached()) return;
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (error) {
      if (error instanceof Error && /extension context invalidated/i.test(error.message)) dispose();
    }
  }
  /** Asks the worker to read the cart. `confirmed` means the retailer acknowledged the add. */
  const refreshCart = (request: { key?: string | null; minimumUnits?: number; previousUnits?: number | null;
    confirmed?: boolean; preview?: object }) =>
    send({ type: "cart-refresh", key: null, ...(adapter.selfReads?.() ? { noReader: true } : {}), ...request });
  /** A cart badge that grew after an add control was used confirms the add. */
  const checkBadge = () => {
    if (!cartCheck || !enabled) return;
    if (cartCheck.expires < Date.now() || cartCheck.url !== badgePage()) { cartCheck = undefined; return; }
    const count = adapter.cartCount?.();
    if (count == null || count <= cartCheck.before) return;
    cartCheck = undefined;
    void refreshCart({ minimumUnits: count, confirmed: true }).catch(() => {});
  };
  const scan = async (requested = false) => {
    if (scanning || !enabled || !attached() || !adapter.currentPath()) return;
    const intended = Date.now() < intentUntil;
    if (document.hidden && !intended && !requested && !cartReaderStore(location.href) && backgroundReaderUntil <= Date.now()) return;
    scanning = true;
    try {
      const background = document.hidden && !intended;
      if (background) {
        if (backgroundReaderUntil <= Date.now()) {
          backgroundReaderUntil = (await send({ type: "cart-reader" }))?.expires ?? 0;
        }
        if (backgroundReaderUntil <= Date.now()) return;
      }
      if (adapter.openCart && !openedCart && Date.now() < openCartUntil && Date.now() >= nextCartOpen
          && cartReaderStore(location.href) === store) {
        openedCart = adapter.openCart();
        nextCartOpen = Date.now() + 1000;
      }
      if (location.pathname !== currentPath) {
        currentPath = location.pathname;
        readingStartedAt = Date.now();
        last = "";
      }
      checkBadge();
      // Amazon can confirm an add on a new page, so its confirmation needs no click in this document.
      // The worker accepts it only for a tab that just used an add control.
      const confirmation = (intended || amazon) && adapter.cartConfirmed?.();
      if (confirmation) {
        const count = amazon ? adapter.cartCount?.() ?? undefined : undefined;
        void refreshCart({ key: confirmation.cartKey, minimumUnits: count || undefined, confirmed: true }).catch(() => {});
      }
      const reading: Reading | null = adapter.read();
      if (background && reading?.kind !== "snapshot") return;
      if (!reading) { last = ""; return; }
      if (adapter.openCart) openedCart = true;
      // A cart that is still being parsed can list only some of its rows, which would read as removals.
      if (reading.kind === "snapshot" && document.readyState === "loading") return;
      const fingerprint = JSON.stringify(reading);
      if (fingerprint === last) return;
      const result = await send({
        type: "reading", reading, documentStartedAt: reading.kind === "bag-presence" || reading.kind === "amazon-presence"
          || adapter.liveReading?.() ? Date.now() : readingStartedAt,
        capturedAt: new Date().toISOString()
      });
      if (result?.ok) {
        last = fingerprint;
        adapter.accepted?.(reading);
        if (reading.kind === "amazon-presence") void refreshCart({ key: reading.item.key, confirmed: true });
        if ("item" in reading && adapter.accepted) schedule();
      }
    } catch { /* A closed or replaced extension can be loaded again on navigation. */ }
    finally {
      scanning = false;
      // Hidden cart pages can finish rendering without a mutation in the observed attributes.
      if (enabled && store === "flipkart" && document.hidden && backgroundReaderUntil > Date.now() &&
          cartReaderStore(location.href) === store) schedule();
      if (enabled && adapter.openCart && !openedCart && !document.hidden && Date.now() < openCartUntil
          && cartReaderStore(location.href) === store) schedule();
    }
  };
  const schedule = () => {
    if (!enabled || timer) return;
    timer = setTimeout(() => { timer = undefined; void scan(); }, amazon ? 180 : 380);
  };
  // The badge is checked as soon as the page changes, ahead of the debounced full read.
  const observer = new MutationObserver(() => {
    if (cartCheck && attached()) checkBadge();
    schedule();
  });
  const watch = () => observer.observe(document, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ["aria-busy", "aria-hidden", "aria-label", "aria-labelledby", "aria-pressed", "class", "data-cf-cart",
      "data-cf-confirmed", "data-open", "data-state", "data-quantity", "data-pid", "data-sku", "data-cart-line-count", "title", "value",
      ...(store === "meesho" ? ["alt", "src", "srcset", "data-src", "data-image-lazy", "data-original"] : [])]
  });
  document.addEventListener("click", event => {
    if (!enabled || !event.isTrusted || !(event.target instanceof Element) || !attached() || !adapter.currentPath()) return;
    const click = adapter.watchClick?.(event.target);
    const watchOnlyAdds = store === "nykaa" || store === "culture-circle" || isAthleticStore(store) || isMarketplaceStore(store) || isWebStore(store);
    if (watchOnlyAdds && !click) return;
    const before = !cartReaderStore(location.href) && (!watchOnlyAdds || typeof click === "object")
      ? adapter.cartCount?.() : null;
    if (!click && before == null) return;
    const now = Date.now();
    intentUntil = now + 14000;
    void send({ type: "cart-intent" });
    if (signal.aborted) return;
    if (before != null) {
      const page = badgePage();
      cartCheck = {
        before: cartCheck?.url === page && cartCheck.expires > now ? Math.min(cartCheck.before, before) : before,
        url: page, expires: now + 10000,
      };
      schedule();
    }
    if (!click) return;
    readingStartedAt = now;
    if (!demo && typeof click === "object") {
      void refreshCart({ key: click.cartKey, previousUnits: amazon || watchOnlyAdds ? before : undefined, preview: click.preview });
    }
    schedule();
    clearTimeout(followUpTimer);
    followUpTimer = setTimeout(schedule, 11500);
  }, { capture: true, signal });
  document.addEventListener("change", schedule, { signal });
  document.addEventListener("readystatechange", schedule, { signal });
  document.addEventListener("visibilitychange", schedule, { signal });
  window.addEventListener("focus", schedule, { signal });
  window.addEventListener("pageshow", schedule, { signal });
  const onMessage = (message: { store?: string; type?: string }, _sender: unknown, reply?: (response: object) => void) => {
    if (message?.store && message.store !== store) return;
    if (message?.type === "suspend") {
      enabled = false;
      cartCheck = undefined;
      observer.disconnect();
    } else if (message?.type === "resume" || message?.type === "rescan") {
      enabled = true;
      if (message.type === "resume") last = "";
      watch();
      // Chrome runs timers in a background tab about once a second. The worker paces a hidden
      // reader's requests, so read at once instead of waiting on a throttled timer.
      if (message.type === "rescan") void scan(true);
      else schedule();
    }
    reply?.({ ok: true });
  };
  function dispose() {
    enabled = false;
    listeners.abort();
    observer.disconnect();
    clearTimeout(timer);
    clearTimeout(followUpTimer);
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
  }
  adapter.subscribe?.(schedule);
  if (attached()) {
    chrome.runtime.onMessage.addListener(onMessage);
    context.cartfolioContent = { version: __CARTFOLIO_VERSION__, dispose };
    watch();
    schedule();
  }
}
