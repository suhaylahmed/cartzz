import { type CartStore, isWebStore, retailerName, storeBrand, storeLogo, type StoreId } from "../lib/cart";
import { allWebStorefronts, catalogEntry, catalogStoreId, regionalRetailerNames, regionalRetailers, retailerRegions, type RegionalRetailer, type WebGroup, type WebStoreId } from "../lib/web-stores";
import { demo, discoveryOrigin, origin, patterns } from "./config";

declare const __LOCAL_PILOT__: boolean;
declare const __CARTFOLIO_VERSION__: string;
type View = { paired: boolean; stores: { store: CartStore; available: boolean; enabled: boolean; baseline?: boolean; attention?: boolean }[];
  pairing: { code: string } | null; queued: number; discoveryEnabled: boolean; webAvailable: boolean; notice?: string; error?: string };
const el = <T extends HTMLElement>(id: string) => document.getElementById(id)! as T;
const status = el("status");
const list = el("shops");
let view: View;
let working = false;
let pendingStore: CartStore | RegionalRetailer | null = null;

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
  el("discovery-setting").hidden = demo || !next.webAvailable;
  el("discovery-toggle").textContent = next.discoveryEnabled ? "Turn off" : "Turn on";
  el("discovery-text").textContent = next.discoveryEnabled ? "Cartzz asks on the store’s page." : "New-store prompts are off.";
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
  const primaryGroups = demo ? [] : regionalRetailers.map(retailer =>
    next.stores.filter(item => retailerRegions(retailer).some(entry => catalogStoreId(entry) === item.store)));
  const groups = [...brands.values(), ...primaryGroups];
  const syncing = groups.filter(items => items.some(item => item.available && item.enabled)).length;
  el("summary").textContent = syncing + " of " + groups.length + " enabled";
  el<HTMLButtonElement>("sync-carts").disabled = !next.stores.some(item => item.available && item.enabled);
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
      : enabled ? syncLabel(available) : partial ? "Partially enabled" : "Paused";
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
  paintPrimary(next);
  paintWeb(next);
  if (previous) document.querySelector<HTMLButtonElement>("button.switch[data-store='" + CSS.escape(previous) + "']")?.focus();
}

const groupNames: Record<WebGroup, string> = { "india-retail": "India · fashion, electronics & home",
  "india-quick": "India · quick commerce & grocery", global: "Global", regional: "More regional storefronts" };

function syncLabel(entries: View["stores"]) {
  if (entries.some(entry => entry.attention)) return "Open the cart to refresh";
  return entries.some(entry => entry.baseline) ? "Syncing your cart" : "Waiting for the first cart read";
}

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
    : enabled ? syncLabel([entry]) : catalogEntry(store)?.needsLocation ? "Set your location on the site first" : entry ? "Paused" : "Off";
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
    return send({ type: "consent", store, enabled: on, name });
  }).finally(() => {
    if (pendingStore !== store) return;
    pendingStore = null;
    paint(view);
  });
}

/** A store with sites in many countries: one switch, with a link to each country's cart inside. */
function primaryRow(id: RegionalRetailer, name: string) {
  const row = document.createElement("div");
  row.className = "primary-store";
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  const info = document.createElement("span");
  info.className = "retailer-info";
  const title = document.createElement("strong");
  title.textContent = name;
  const state = document.createElement("span");
  state.className = "state";
  state.id = id + "-status";
  info.append(title, state);
  summary.append(logoFor(catalogStoreId(retailerRegions(id)[0]), name), info);
  const regions = document.createElement("ul");
  regions.id = id + "-regions";
  details.append(summary, regions);
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "switch retailer-switch";
  toggle.id = id + "-switch";
  toggle.dataset.store = id;
  toggle.setAttribute("role", "switch");
  toggle.setAttribute("aria-label", name);
  toggle.setAttribute("aria-describedby", state.id);
  row.append(details, toggle);
  return row;
}

function paintPrimary(next: View) {
  const primary = el("primary-stores");
  primary.hidden = demo;
  if (!primary.childElementCount) {
    primary.append(...regionalRetailers.map(id => primaryRow(id, regionalRetailerNames[id])));
  }
  for (const id of regionalRetailers) {
    const name = regionalRetailerNames[id];
    const stores = retailerRegions(id);
    const sources = stores.map(entry => next.stores.find(store => store.store === catalogStoreId(entry)));
    const available = sources.filter(source => source?.available);
    const count = available.filter(source => source?.enabled).length;
    const enabled = available.length > 0 && count === available.length;
    const busy = pendingStore === id;
    const toggle = el<HTMLButtonElement>(id + "-switch");
    toggle.setAttribute("aria-checked", String(enabled));
    toggle.disabled = !available.length || busy;
    if (busy) toggle.setAttribute("aria-busy", "true");
    else toggle.removeAttribute("aria-busy");
    toggle.onclick = () => {
      if (working) return;
      pendingStore = id;
      paint(view);
      void act(async () => {
        const origins = [...new Set(available.flatMap(source => source ? patterns(source.store) : []))];
        if (!enabled && !await chrome.permissions.request({ origins })) {
          throw new Error("Chrome access was declined.");
        }
        return send({ type: "retailer-consent", retailer: id, enabled: !enabled });
      }).finally(() => {
        pendingStore = null;
        const error = status.classList.contains("error") ? status.textContent : null;
        paint(view);
        if (error) {
          status.classList.add("error");
          status.textContent = error;
        }
        toggle.focus();
      });
    };
    const group = el(id + "-regions");
    group.replaceChildren(...stores.map(entry => {
      const row = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = entry.name;
      const link = document.createElement("a");
      link.className = "cart-link";
      link.href = entry.cart;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Open cart";
      link.setAttribute("aria-label", "Open " + entry.name + " cart");
      row.append(label, link);
      return row;
    }));
    group.setAttribute("aria-label", name + " storefronts");
    el(id + "-status").textContent = busy ? enabled ? "Pausing…" : "Turning on…" :
      enabled ? "All regions on" : count ? "Some regions on" : available.length ? "Paused" : "Unavailable";
  }
}

function paintWeb(next: View) {
  const known = new Map(next.stores.filter(item => isWebStore(item.store)).map(item => [item.store as WebStoreId, item]));
  const featured = new Set(allWebStorefronts.map(catalogStoreId));
  const mine = [...known.keys()].filter(store => !featured.has(store)).sort((a, b) => retailerName(a).localeCompare(retailerName(b)));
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
    for (const entry of allWebStorefronts.filter(item => item.group === group && !item.primary)) {
      const store = catalogStoreId(entry);
      rows.push(webRow(store, known.get(store) ?? { store, available: false, enabled: false }));
    }
  }
  popular.replaceChildren(...rows);
  const popularStores = allWebStorefronts.filter(entry => !entry.primary);
  const on = popularStores.filter(entry => known.get(catalogStoreId(entry))?.enabled).length;
  el("popular-count").textContent = on ? on + " on" : String(popularStores.length);
  el("popular-wrap").hidden = demo;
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
el("discovery-toggle").addEventListener("click", () => void act(async () => {
  const enabled = !view.discoveryEnabled;
  if (enabled && !await chrome.permissions.request({ origins: [discoveryOrigin] })) {
    throw new Error("Chrome site access is required to show new-store prompts.");
  }
  return send({ type: "discovery-setting", enabled });
}));
el("open").addEventListener("click", () => void act(() => send({ type: "openPairing" })));
el("check").addEventListener("click", () => void act(() => send({ type: "refresh" })));
el("sync-carts").addEventListener("click", () => void act(async () => {
  const result = await send({ type: "sync-carts" });
  return result.notice ? result : { ...result, notice: "Cart reads requested. Check your dashboard for updates." };
}));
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
// Upgrade the installed demo in place.
if (__LOCAL_PILOT__ && chrome.runtime.getManifest().version !== __CARTFOLIO_VERSION__) {
  status.textContent = "Updating Cartzz…";
  chrome.runtime.reload();
} else {
  void act(() => send({ type: "refresh" }));
  setInterval(() => void act(() => send({ type: view?.paired ? "status" : "refresh" }), true), 4000);
}
