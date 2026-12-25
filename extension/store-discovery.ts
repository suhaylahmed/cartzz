export {};

declare const __APP_ORIGIN__: string;

const context = globalThis as typeof globalThis & { cartfolioDiscoveryStop?: () => void };
context.cartfolioDiscoveryStop?.();
const lifecycle = new AbortController();
let prompt: HTMLDivElement | undefined;
let checkTimer: ReturnType<typeof setTimeout> | undefined;
let pending = false;
let checkedPage: string | undefined;
const observer = new MutationObserver(scheduleCheck);
const onMessage = (message: { type?: string }) => {
  if (message.type === "store-discovery-stop") context.cartfolioDiscoveryStop?.();
};
context.cartfolioDiscoveryStop = () => {
  lifecycle.abort();
  observer.disconnect();
  clearTimeout(checkTimer);
  prompt?.remove();
  try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
};

const meta = (name: string) =>
  document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute("content");

function looksLikeShop() {
  if (meta("og:type") === "product" || meta("product:price:amount")) return true;
  if ([...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 12).some(node =>
    /"@type"\s*:\s*(?:\[\s*)?"(?:Product|Offer|Store|OnlineStore)"/i.test((node.textContent ?? "").slice(0, 120_000)))) return true;
  const links = document.querySelector('a[href*="/cart"], a[href*="/basket"], a[href*="/bag"]');
  if (links && document.querySelector('a[href*="/product/"], a[href*="/products/"], a[href*="/p/"], [itemtype$="/Product"]')) return true;
  // Shopify storefronts such as Ridge can open a drawer from a button, with no cart link on the homepage.
  if (document.querySelector("meta[name='shopify-checkout-api-token'], #shopify-features, script[src*='cdn.shopify.com']") &&
      document.querySelector('a[href*="/products/"], a[href*="/collections/"]')) return true;
  return [...document.querySelectorAll('button, [role="button"], input[type="submit"]')].slice(0, 250).some(node =>
    /^(?:add to (?:cart|bag|basket|trolley)|ajouter au panier|agregar al carrito|añadir al carrito)\b/i.test(
      (node.getAttribute("aria-label") || node.getAttribute("value") || node.textContent || "").trim()));
}

function scheduleCheck() {
  if (checkTimer) return;
  checkTimer = setTimeout(() => {
    checkTimer = undefined;
    void check();
  }, 350);
}

async function check() {
  if (lifecycle.signal.aborted || document.hidden || pending || !chrome.runtime?.id) return;
  const url = location.href;
  if (checkedPage === url || prompt?.isConnected ||
      /\/(?:login|log-in|signin|sign-in|account|payment|checkout)(?:\/|$)/i.test(location.pathname) || !looksLikeShop()) return;
  pending = true;
  try {
    const name = meta("og:site_name") ?? meta("application-name") ?? document.title;
    const info = await chrome.runtime.sendMessage({ type: "store-discovery-check", name: name.slice(0, 200) });
    if (!info?.ok) { checkedPage = url; return; }
    if (!lifecycle.signal.aborted && location.href === url && !document.hidden) {
      checkedPage = url;
      observer.disconnect();
      prompt = showPrompt(info.store, info.domain, info.name);
    }
  } catch {
    // The extension may have been reloaded while this document was open.
  } finally {
    pending = false;
  }
}

function showPrompt(store: string, domain: string, name: string) {
  const host = document.createElement("div");
  host.id = "cartfolio-store-prompt";
  host.setAttribute("popover", "manual");
  host.style.cssText = "all:initial!important;position:fixed!important;inset:auto 20px 20px auto!important;" +
    "width:min(340px,calc(100% - 40px))!important;margin:0!important;padding:0!important;border:0!important;" +
    "background:transparent!important;direction:ltr!important;overflow:visible!important";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>
    * { box-sizing: border-box }
    section { margin:0; padding:16px; border:1px solid #d8e1ee; border-radius:16px; background:#fff;
      color:#151e2e; box-shadow:0 14px 44px #13284933,0 2px 6px #1328491a;
      font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
    header { display:flex; align-items:center; gap:8px; color:#26354b; font-weight:700; }
    .mark { display:grid; place-items:center; width:26px; height:26px; border-radius:7px; background:#066dff; }
    h2 { margin:12px 0 3px; font-size:18px; line-height:1.3; letter-spacing:-.02em; overflow-wrap:anywhere }
    p { margin:0; color:#495973; overflow-wrap:anywhere }
    .domain { font-size:12px; margin-bottom:8px }
    .actions { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8px; margin-top:14px }
    button { appearance:none; border:1px solid #cbd7e6; border-radius:9px; padding:8px 12px; min-height:38px;
      background:#fff; color:#26354b; font:inherit; font-weight:650; cursor:pointer }
    button:hover { background:#f2f6fc }
    button:focus-visible { outline:2px solid #075fd6; outline-offset:2px }
    button:disabled { cursor:wait; opacity:.65 }
    .accept { background:#0965df; color:#fff; border-color:#0965df }
    .accept:hover { background:#0752b6 }
    .status:not(:empty) { margin-top:8px; color:#952d1c; font-size:12px }
  </style>
  <section role="region" aria-label="Cartzz store invitation">
    <header><span class="mark" aria-hidden="true">
      <svg width="26" height="26" viewBox="0 0 128 128" fill="#fff"><path opacity=".68" d="M81.37 37.5A9.5 9.5 0 0 1 82.19 44.39L74.65 73.39A9.5 9.5 0 0 1 73.83 75.5H82.46A4.5 4.5 0 0 0 86.82 72.13L94.36 43.13A4.5 4.5 0 0 0 90 37.5Z"/>
        <path opacity=".38" d="M98.37 37.5A9.5 9.5 0 0 1 99.19 44.39L91.65 73.39A9.5 9.5 0 0 1 90.83 75.5H99.46A4.5 4.5 0 0 0 103.82 72.13L111.36 43.13A4.5 4.5 0 0 0 107 37.5Z"/>
        <g stroke="#fff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"><path d="M31 42H73L65.46 71H38.83Z"/><path d="M15 27H21.5Q27 27 28.3 32L38.83 71" fill="none"/></g>
        <g fill="#aef51a"><circle cx="47" cy="99" r="9"/><circle cx="88" cy="99" r="9"/></g></svg>
    </span> Cartzz</header>
    <h2></h2><p class="domain"></p>
    <p>See this store’s cart items, prices and available delivery estimates in your dashboard.</p>
    <div class="actions"><button type="button" class="later">Not now</button>
      <button type="button" class="accept">Track this store</button></div>
    <p class="status" role="status"></p>
  </section>`;
  root.querySelector("h2")!.textContent = `Track ${name}?`;
  root.querySelector(".domain")!.textContent = domain;
  const later = root.querySelector<HTMLButtonElement>(".later")!;
  const accept = root.querySelector<HTMLButtonElement>(".accept")!;
  const status = root.querySelector<HTMLElement>(".status")!;
  const decide = async (event: Event, track: boolean) => {
    if (!event.isTrusted || accept.disabled) return;
    later.disabled = accept.disabled = true;
    status.textContent = "";
    try {
      const result = await chrome.runtime.sendMessage({
        type: track ? "store-discovery-accept" : "store-discovery-dismiss", store, ...(track ? { name } : {})
      });
      if (result?.error) throw new Error(result.error);
      host.remove();
    } catch {
      if (!track) { host.remove(); return; }
      status.textContent = "Cartzz couldn’t turn on tracking. Try again in a moment.";
      later.disabled = accept.disabled = false;
    }
  };
  later.addEventListener("click", event => void decide(event, false));
  accept.addEventListener("click", event => void decide(event, true));
  root.addEventListener("keydown", event => {
    if ((event as KeyboardEvent).key === "Escape") void decide(event, false);
  });
  document.body.append(host);
  host.showPopover();
  return host;
}

if (location.protocol === "https:" && location.origin !== __APP_ORIGIN__ && document.body) {
  chrome.runtime.onMessage.addListener(onMessage);
  observer.observe(document.body, { childList: true, subtree: true });
  setTimeout(() => observer.disconnect(), 8000);
  document.addEventListener("visibilitychange", scheduleCheck, { signal: lifecycle.signal });
  window.addEventListener("pageshow", scheduleCheck, { signal: lifecycle.signal });
  void check();
}
