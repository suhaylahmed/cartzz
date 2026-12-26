import { setDeliveryContext } from "../lib/delivery";
import { cartContents, usesAmazonCart, isAthleticStore, isMarketplaceStore, isWebStore, type CartStore, type Reading, storeTimeZone } from "../lib/cart";
import { demoAdapter, retailerAdapter } from "./adapters";
import { cartReaderStore, demo, origin, storeFor } from "./config";
import { cardEstimate, pageEstimate, type Estimate } from "./estimates";
import { isAddControl } from "./generic/product";

declare const __CARTFOLIO_VERSION__: string;
const context = globalThis as typeof globalThis & { cartfolioContent?: { version: string; store: CartStore; dispose: () => void } };
/** How long a side cart must stay the same before it counts as changed. */
const sideCartSettle = 700;
const initialStore = storeFor(location.href);
if (initialStore && isWebStore(initialStore)) {
  const attach = () => {
    if (storeFor(location.href) !== initialStore || !chrome.runtime?.id) return;
    void chrome.runtime.sendMessage({ type: "capture-ready" }).then(result => {
      if (result?.ok && storeFor(location.href) === initialStore) install(initialStore);
    }).catch(() => {});
  };
  attach();
} else if (initialStore) install(initialStore);

function install(store: CartStore) {
  if (context.cartfolioContent?.version === __CARTFOLIO_VERSION__ && context.cartfolioContent.store === store) return;
  context.cartfolioContent?.dispose();
  const amazon = usesAmazonCart(store);
  // Dates are read in the page's own language, on the store's calendar day.
  const timeZone = storeTimeZone(store);
  setDeliveryContext(() => ({ timeZone, languages: [document.documentElement.lang || location.hostname.match(/^([a-z]{2})\./)?.[1] || "en"] }));
  const adapter = demo && !isWebStore(store) ? demoAdapter(store, origin) : retailerAdapter(store);
  const listeners = new AbortController();
  const { signal } = listeners;
  let enabled = true;
  let scanning = false;
  let scanAgain = false;
  let backgroundReaderUntil = 0;
  let openedCart = false;
  let nextCartOpen = 0;
  const openCartUntil = Date.now() + 20000;
  let last = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let followUpTimers: ReturnType<typeof setTimeout>[] = [];
  let readingStartedAt = Math.floor(performance.timeOrigin);
  let currentPage = location.pathname + location.hash;
  let lastObservedCart: string | undefined;
  let cartCheck: { before: number; url: string; expires: number } | undefined;
  const badgePage = () => store === "nykaa" ? location.pathname : location.href;
  // After a cart control is used, keep reading this tab for a short while even if the shopper switches
  // tabs (for example to the dashboard) before the retailer finishes updating the page.
  let intentUntil = 0;
  function attached() {
    if (chrome.runtime?.id && storeFor(location.href) === store) return true;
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
    confirmed?: boolean; edited?: true; preview?: object }) =>
    send({ type: "cart-refresh", key: null, ...(adapter.selfReads?.() ? { noReader: true } : {}),
      ...(adapter.cartLink ? { cartLink: adapter.cartLink() } : {}), ...request });
  let sideCart: string | undefined;
  let sideCartNext: { contents: string; since: number } | undefined;
  let sideCartTimer: ReturnType<typeof setTimeout> | undefined;
  /** A side cart that settles on different contents means the cart was edited there, so the full cart is read again. */
  const checkSideCart = () => {
    const contents = adapter.sideCart?.() ?? null;
    if (contents === null) { sideCartNext = undefined; return; }
    if (contents === sideCart) { sideCartNext = undefined; return; }
    if (sideCartNext?.contents !== contents) sideCartNext = { contents, since: Date.now() };
    const settled = Date.now() - sideCartNext.since;
    clearTimeout(sideCartTimer);
    if (settled < sideCartSettle) { sideCartTimer = setTimeout(schedule, sideCartSettle - settled + 20); return; }
    const first = sideCart === undefined;
    sideCart = contents;
    sideCartNext = undefined;
    if (!first) void refreshCart({ edited: true }).catch(() => {});
  };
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
    if (!enabled || !attached() || !adapter.currentPath()) return;
    if (scanning) { scanAgain = true; return; }
    const intended = Date.now() < intentUntil;
    if (document.hidden && !intended && !requested && !cartReaderStore(location.href) && !adapter.cartPage?.() && backgroundReaderUntil <= Date.now()) return;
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
      const page = location.pathname + location.hash;
      if (page !== currentPage) {
        currentPage = page;
        readingStartedAt = Date.now();
        last = "";
        lastObservedCart = undefined;
      }
      checkBadge();
      if (!document.hidden || intended) checkSideCart();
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
      const fetchedAt = adapter.readingStartedAt?.();
      if (reading.kind === "snapshot" && fetchedAt === undefined) {
        const contents = cartContents(reading.items);
        // A cart edit in an older tab is new evidence. Changes to the display alone keep the old timestamp.
        if (lastObservedCart !== undefined && lastObservedCart !== contents) readingStartedAt = Date.now();
        lastObservedCart = contents;
      }
      if (fingerprint === last) return;
      const result = await send({
        type: "reading", reading, documentStartedAt: reading.kind === "bag-presence" || reading.kind === "amazon-presence"
          ? Date.now() : fetchedAt ?? readingStartedAt,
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
      if (scanAgain) {
        scanAgain = false;
        schedule();
      }
      // Hidden cart pages can finish rendering without a mutation in the observed attributes.
      if (enabled && store === "flipkart" && document.hidden && backgroundReaderUntil > Date.now() &&
          cartReaderStore(location.href) === store) schedule();
      if (enabled && adapter.openCart && !openedCart && !document.hidden && Date.now() < openCartUntil
          && cartReaderStore(location.href) === store) schedule();
    }
  };
  let estimateTimer: ReturnType<typeof setTimeout> | undefined;
  let estimateAt = 0;
  let lastEstimate = "";
  /** Saves the delivery date shown for a product, since most carts leave it out. Kept in the extension until it's in a cart. */
  const noteEstimate = async (estimate: Estimate | null, adding = false) => {
    if (!estimate) return;
    const next = JSON.stringify(estimate);
    if (!adding && next === lastEstimate) return;
    lastEstimate = next;
    const result = await send({ type: "product-estimate", ...estimate, adding });
    if (!result?.ok && lastEstimate === next) lastEstimate = "";
  };
  const readEstimate = (adding = false) => {
    estimateAt = Date.now();
    if (demo || !enabled || document.hidden || !attached() || !adapter.currentPath() || cartReaderStore(location.href)) return;
    try { void noteEstimate(pageEstimate(store), adding); } catch { /* A page can replace its content while it is being read. */ }
  };
  const scheduleEstimate = () => {
    if (demo || estimateTimer || !enabled || document.hidden) return;
    // Product pages change often, so they are searched at most every second and a half.
    estimateTimer = setTimeout(() => { estimateTimer = undefined; readEstimate(); }, Math.max(300, estimateAt + 1500 - Date.now()));
  };
  const schedule = () => {
    scheduleEstimate();
    if (!enabled || timer) return;
    timer = setTimeout(() => { timer = undefined; void scan(); }, amazon ? 180 : 380);
  };
  const onCart = () => cartReaderStore(location.href) === store || !!adapter.cartPage?.();
  function clearFollowUps() {
    for (const pending of followUpTimers) clearTimeout(pending);
    followUpTimers = [];
  }
  function watchForCartUpdate() {
    clearFollowUps();
    // Store controls can change quantities without changing the input's HTML attributes.
    followUpTimers = [750, 1900, 4200, 8500].map(delay => setTimeout(schedule, delay));
  }
  // The badge is checked as soon as the page changes, ahead of the debounced full read.
  const observer = new MutationObserver(() => {
    if (cartCheck && attached()) checkBadge();
    schedule();
  });
  const watch = () => observer.observe(document, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ["aria-busy", "aria-hidden", "aria-label", "aria-labelledby", "aria-pressed", "class", "hidden", "data-cf-cart",
      "data-cf-confirmed", "data-open", "data-state", "data-quantity", "data-pid", "data-sku", "data-cart-line-count", "title", "value",
      ...(store === "meesho" ? ["alt", "src", "srcset", "data-src", "data-image-lazy", "data-original"] : [])]
  });
  document.addEventListener("click", event => {
    if (!enabled || !event.isTrusted || !(event.target instanceof Element) || !attached() || !adapter.currentPath()) return;
    if (adapter.inSideCart?.(event.target)) watchForCartUpdate();
    const click = adapter.watchClick?.(event.target) || (onCart() &&
      !!event.target.closest("button, [role=button], input, select, [role=spinbutton]"));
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
    // Read the date before the add moves the shopper to another page.
    if (!demo) {
      try {
        const adding = typeof click === "object" || !!isAddControl(event.target);
        const card = cardEstimate(event.target, store);
        if (card) void noteEstimate(card, adding); else if (!onCart()) readEstimate(adding);
      } catch { /* The page is changing. The cart is still read. */ }
    }
    if (!demo && typeof click === "object") {
      void refreshCart({ key: click.cartKey, previousUnits: amazon || watchOnlyAdds ? before : undefined, preview: click.preview });
    }
    schedule();
    watchForCartUpdate();
  }, { capture: true, signal });
  document.addEventListener("change", event => {
    if (enabled && event.isTrusted && attached() && adapter.currentPath() && onCart()) {
      readingStartedAt = Date.now();
      intentUntil = readingStartedAt + 14000;
      void send({ type: "cart-intent" });
      watchForCartUpdate();
    }
    schedule();
  }, { signal });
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
      clearFollowUps();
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
    adapter.dispose?.();
    listeners.abort();
    observer.disconnect();
    clearTimeout(timer);
    clearTimeout(estimateTimer);
    clearTimeout(sideCartTimer);
    clearFollowUps();
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    if (context.cartfolioContent?.dispose === dispose) delete context.cartfolioContent;
  }
  adapter.subscribe?.(schedule);
  if (attached()) {
    chrome.runtime.onMessage.addListener(onMessage);
    context.cartfolioContent = { version: __CARTFOLIO_VERSION__, store, dispose };
    watch();
    schedule();
  }
}
