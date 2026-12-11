import { type CartStore, isWebStore, retailerName, storeBrand, storeLogo, type StoreId } from "../lib/cart";
import { catalogEntry, webCatalog, type WebGroup, type WebStoreId } from "../lib/web-stores";
import { demo, origin, patterns, webStore } from "./config";

declare const __LOCAL_PILOT__: boolean;
declare const __CARTFOLIO_VERSION__: string;
type View = { paired: boolean; stores: { store: CartStore; available: boolean; enabled: boolean }[];
  pairing: { code: string } | null; queued: number; notice?: string; error?: string };
const el = <T extends HTMLElement>(id: string) => document.getElementById(id)! as T;
const status = el("status");
const list = el("shops");
let view: View;
let working = false;
let pendingStore: CartStore | null = null;

el<HTMLAnchorElement>("dashboard").href = origin;
el<HTMLAnchorElement>("privacy").href = origin + "/privacy";

function paint(next: View) {
  const previous = document.activeElement instanceof HTMLButtonElement ? document.activeElement.dataset.store : null;
  view = next;
  el("pairing").hidden = next.paired;
  el("connected").hidden = !next.paired;
  el("paired-mark").hidden = !next.paired;
  el("unpaired-mark").hidden = next.paired;
  document.body.dataset.paired = String(next.paired);
  el("verify").hidden = !next.pairing;
  el("pair").hidden = !!next.pairing;
  el("pair-intro").hidden = !!next.pairing;
  const code = el("code");
  code.dataset.code = next.pairing?.code ?? "";
  code.replaceChildren(...(next.pairing?.code ?? "").split("").map(char => {
    const box = document.createElement("span");
    box.textContent = char;
    return box;
  }));
  const brands = new Map<StoreId, View["stores"]>();
  for (const item of next.stores) {
    if (isWebStore(item.store)) continue;
    const brand = storeBrand(item.store) as StoreId;
    const group = brands.get(brand);
    if (group) group.push(item);
    else brands.set(brand, [item]);
  }
  const syncing = [...brands.values()].filter(items => items.some(item => item.available && item.enabled)).length;
  el("summary").textContent = syncing + " of " + brands.size + " syncing";
  el("summary").classList.toggle("on", syncing > 0);
  status.classList.remove("error");
  status.textContent = next.notice ?? (next.queued ? next.queued + (next.queued === 1 ? " change" : " changes") + " waiting to sync" : "");
  list.replaceChildren(...[...brands].map(([store, sources]) => {
    const available = sources.filter(source => source.available);
    const enabled = available.length > 0 && available.every(source => source.enabled);
    const partial = !enabled && available.some(source => source.enabled);
    const row = document.createElement("li");
    const retailer = retailerName(store);
    const busy = pendingStore === store;
    row.className = available.length ? (enabled ? "is-on" : "is-off") : "is-unavailable";
    const info = document.createElement("div");
    info.className = "retailer-info";
    const name = document.createElement("strong");
    name.textContent = retailer;
    name.id = "store-" + store;
    const state = document.createElement("span");
    state.className = "state";
    state.id = "state-" + store;
    state.textContent = !available.length ? "Not available right now" : busy ? (enabled ? "Pausing…" : "Turning on…")
      : enabled ? "Syncing your cart" : partial ? "Partially enabled" : "Paused";
    info.append(name, state);
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "switch";
    toggle.dataset.store = store;
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-checked", String(enabled));
    toggle.setAttribute("aria-labelledby", name.id);
    toggle.setAttribute("aria-describedby", state.id);
    if (busy) toggle.setAttribute("aria-busy", "true");
    toggle.disabled = !available.length || busy;
    toggle.addEventListener("click", () => {
      if (working) return;
      pendingStore = store;
      paint(view);
      void act(async () => {
        const targets = available.filter(source => source.enabled === enabled);
        const origins = targets.flatMap(source => patterns(source.store));
        if (!enabled && !demo && !await chrome.permissions.request({ origins })) {
          throw new Error("Chrome access was declined. Turn the store on to try again.");
        }
        let result = next;
        for (const source of targets) result = await send({ type: "consent", store: source.store, enabled: !enabled });
        if (enabled && !demo) await chrome.permissions.remove({ origins });
        return result;
      }).finally(() => {
        if (pendingStore !== store) return;
        pendingStore = null;
        paint(view);
        list.querySelector<HTMLButtonElement>("[data-store=" + store + "]")?.focus();
      });
    });
    row.append(logoFor(store, retailer), info, toggle);
    return row;
  }));
  paintWeb(next);
  if (previous) document.querySelector<HTMLButtonElement>("button.switch[data-store='" + CSS.escape(previous) + "']")?.focus();
}

const groupNames: Record<WebGroup, string> = { "india-retail": "India · fashion, electronics & home",
  "india-quick": "India · quick commerce & grocery", global: "Global" };

function logoFor(store: CartStore, label: string) {
  const source = storeLogo(store);
  if (source) {
    const logo = document.createElement("img");
    logo.className = "retailer-logo";
    logo.src = source.replace(/^\//, "");
    logo.alt = "";
    logo.width = 30;
    logo.height = 30;
    return logo;
  }
  const mark = document.createElement("span");
  mark.className = "retailer-logo monogram";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = label.slice(0, 1).toUpperCase();
  return mark;
}

/** A row for a web store: on, off, or not yet tracked. Turning it on asks Chrome for access to that site only. */
function webRow(store: WebStoreId, entry: View["stores"][number] | undefined) {
  const label = retailerName(store);
  const enabled = !!entry?.enabled && entry.available;
  const busy = pendingStore === store;
  const row = document.createElement("li");
  row.className = entry && !entry.available ? "is-unavailable" : enabled ? "is-on" : "is-off";
  const info = document.createElement("div");
  info.className = "retailer-info";
  const name = document.createElement("strong");
  name.textContent = label;
  name.id = "store-" + store.replace(/[^a-z0-9-]/gi, "-");
  const state = document.createElement("span");
  state.className = "state";
  state.id = "state-" + store.replace(/[^a-z0-9-]/gi, "-");
  state.textContent = entry && !entry.available ? "Not available right now" : busy ? (enabled ? "Pausing…" : "Turning on…")
    : enabled ? "Syncing your cart" : catalogEntry(store)?.needsLocation ? "Set your location on the site first" : entry ? "Paused" : "Off";
  info.append(name, state);
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "switch";
  toggle.dataset.store = store;
  toggle.setAttribute("role", "switch");
  toggle.setAttribute("aria-checked", String(enabled));
  toggle.setAttribute("aria-labelledby", name.id);
  toggle.setAttribute("aria-describedby", state.id);
  if (busy) toggle.setAttribute("aria-busy", "true");
  toggle.disabled = (!!entry && !entry.available) || busy;
  toggle.addEventListener("click", () => void setWebStore(store, !enabled, label));
  row.append(logoFor(store, label), info, toggle);
  return row;
}

async function setWebStore(store: WebStoreId, on: boolean, name: string) {
  if (working) return;
  pendingStore = store;
  paint(view);
  await act(async () => {
    const origins = patterns(store);
    // The permission prompt must be the first await so Chrome still sees the click.
    if (on && !await chrome.permissions.request({ origins })) {
      throw new Error("Chrome access was declined. Turn the store on to try again.");
    }
    const result = await send({ type: "consent", store, enabled: on, name });
    if (!on) await chrome.permissions.remove({ origins }).catch(() => false);
    return result;
  }).finally(() => {
    if (pendingStore !== store) return;
    pendingStore = null;
    paint(view);
  });
}

function paintWeb(next: View) {
  const known = new Map(next.stores.filter(item => isWebStore(item.store)).map(item => [item.store as WebStoreId, item]));
  const mine = [...known.keys()].filter(store => !catalogEntry(store)).sort((a, b) => retailerName(a).localeCompare(retailerName(b)));
  const mineList = el("web-mine");
  mineList.hidden = el("mine-title").hidden = !mine.length;
  mineList.replaceChildren(...mine.map(store => webRow(store, known.get(store))));
  const popular = el("web-popular");
  const rows: HTMLLIElement[] = [];
  for (const group of Object.keys(groupNames) as WebGroup[]) {
    const label = document.createElement("li");
    label.className = "group-label";
    label.textContent = groupNames[group];
    rows.push(label);
    for (const entry of webCatalog.filter(item => item.group === group)) {
      const store = ("web:" + entry.domain) as WebStoreId;
      rows.push(webRow(store, known.get(store)));
    }
  }
  popular.replaceChildren(...rows);
  const on = webCatalog.filter(entry => known.get(("web:" + entry.domain) as WebStoreId)?.enabled).length;
  el("popular-count").textContent = on ? on + " on" : String(webCatalog.length);
  void paintTrack(next, known);
}

type SiteInfo = { name: string | null; shop: boolean };
let currentSite: { store: WebStoreId; info: SiteInfo } | null | undefined;

/** Offers "Track this store" on the site in the active tab when Cartfolio doesn't track it yet. */
async function paintTrack(next: View, known: Map<WebStoreId, View["stores"][number]>) {
  const card = el("track");
  if (currentSite === undefined) {
    currentSite = null;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
    const store = tab?.url ? webStore(tab.url) : undefined;
    if (store && tab.id !== undefined) {
      // activeTab lets the popup read this one page's name and whether it sells products, nothing else.
      const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => {
        const meta = (name: string) => document.querySelector(`meta[property='${name}'], meta[name='${name}']`)?.getAttribute("content");
        const shop = !!document.querySelector("script[type='application/ld+json']")?.textContent?.match(/"@type"\s*:\s*"(?:Product|Offer|Store)"/)
          || !!meta("product:price:amount") || meta("og:type") === "product"
          || [...document.querySelectorAll("button, [role=button], input[type=submit]")].some(node =>
            /add to (?:cart|bag|basket|trolley)|^add$/i.test((node.getAttribute("aria-label") ?? (node as HTMLElement).innerText ?? "").trim()))
          || !!document.querySelector("a[href*='/cart'], a[href*='/bag'], a[href*='/basket']");
        return { name: meta("og:site_name") ?? meta("application-name") ?? document.title, shop };
      } }).catch(() => []);
      const info = (result?.result as SiteInfo | undefined) ?? { name: null, shop: false };
      currentSite = { store, info };
    }
  }
  const site = currentSite;
  const entry = site ? known.get(site.store) : undefined;
  if (!site || !next.paired || (entry?.enabled && entry.available)) { card.hidden = true; return; }
  card.hidden = false;
  const name = catalogEntry(site.store)?.name ?? (site.info.name ? cleanName(site.info.name, site.store) : retailerName(site.store));
  el("track-name").textContent = name;
  el("track-hint").textContent = entry ? "Paused. Turn it back on to sync this cart." : site.info.shop
    ? "Sync this store's cart to Cartfolio." : "This doesn't look like a shop, but you can still try.";
  el("track-logo").replaceWith(Object.assign(logoFor(site.store, name), { id: "track-logo" }));
  const button = el<HTMLButtonElement>("track-button");
  button.disabled = pendingStore === site.store;
  button.onclick = () => void setWebStore(site.store, true, name);
}

function cleanName(title: string, store: WebStoreId) {
  const parts = title.split(/\s[|–—-]\s|\s:\s/).map(part => part.trim()).filter(Boolean).sort((a, b) => a.length - b.length);
  return parts[0] && parts[0].length <= 40 ? parts[0] : retailerName(store);
}

async function send(message: object) {
  const result = await chrome.runtime.sendMessage(message) as View;
  if (result.error) throw new Error(result.error);
  return result;
}

async function act(fn: () => Promise<View>, silent = false) {
  if (working) return;
  working = true;
  if (!silent && !pendingStore) status.textContent = "Checking connection…";
  try {
    const next = await fn();
    if (!silent || JSON.stringify(next) !== JSON.stringify(view)) paint(next);
  } catch (error) {
    status.classList.add("error");
    status.textContent = (error as Error).message;
  } finally {
    working = false;
  }
}
el("pair").addEventListener("click", () => void act(() => send({ type: "pair" })));
el("open").addEventListener("click", () => void act(() => send({ type: "openPairing" })));
el("check").addEventListener("click", () => void act(() => send({ type: "refresh" })));
el("copy").addEventListener("click", async () => {
  const button = el<HTMLButtonElement>("copy");
  try {
    await navigator.clipboard.writeText(el("code").dataset.code ?? "");
    button.textContent = "Copied";
  } catch {
    button.textContent = "Copy failed";
  }
  setTimeout(() => { button.textContent = "Copy"; }, 1600);
});
// Unpacked popup assets can update on disk before Chrome reloads the manifest.
// Upgrade the installed demo in place and leave Amazon access to its normal prompt.
if (__LOCAL_PILOT__ && chrome.runtime.getManifest().version !== __CARTFOLIO_VERSION__) {
  status.textContent = "Updating Cartfolio…";
  chrome.runtime.reload();
} else {
  void act(() => send({ type: "refresh" }));
  setInterval(() => void act(() => send({ type: view?.paired ? "status" : "refresh" }), true), 4000);
}
