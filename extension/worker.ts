import {
  cartStore, type CartStore, cartUrl, isAmazonStore, isAthleticStore, isMarketplaceStore, isWebStore, type AthleticStore, type MarketplaceStore, type Item, itemSchema as item, observationSchema, productImageUrl, productUrl, storeIds, type Observation,
  type StoreId
} from "../lib/cart";
import { catalogEntry, recipeSchema, type Recipe, type WebStoreId } from "../lib/web-stores";
import { bundledRecipe } from "./recipes";
import {
  apiUrl, cartReaderStore, demo, frameCartPatterns, isReaderStore, origin, patterns, readerStores, type ReaderStore, storeFor
} from "./config";

declare const __LOCAL_PILOT__: boolean;
type StoreState = { store: CartStore; available: boolean; enabled: boolean; revision: number; baseline?: boolean; attention?: boolean };
type Pairing = { id: string; code: string; token: string; expiresAt: string };
type Saved = {
  token?: string; pairing?: Pairing; stores: StoreState[]; pause: CartStore[];
  queue: Observation[]; sequence: number; checkedAt: number; notice?: string;
  /** The cart page last read for each web store, used to read its cart in a background tab. */
  cartPages?: Record<string, string>;
  /** Recipes fetched from the server for web stores, with when they were fetched. */
  recipes?: Record<string, { recipe: Recipe | null; version: number; fetchedAt: number }>;
};
const empty: Saved = { stores: [], pause: [], queue: [], sequence: 0, checkedAt: 0 };
const startup = chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
let writes: Promise<unknown> = startup;
let synchronization: Promise<void> | undefined;
let followUp: Promise<void> | undefined;
let fullRequested = false;
const offlineNotice = "Sync is offline. Cartfolio will retry saved changes.";
// Store settings are re-read from the server at most this often when only uploading captured changes.
const stateFreshness = 5 * 60_000;
// A tab that just used an add or quantity control may report that change even after the shopper switches tabs.
const intentWindow = 15_000;
const intents = new Map<number, { store: CartStore; expires: number }>();
let registration: Promise<unknown> = Promise.resolve();
/**
 * `confirmed` means the retailer itself acknowledged the change (its cart badge grew, it showed an
 * "Added to cart" message, or it opened its post-add page), so its cart page already lists the item.
 */
type RefreshRequest = {
  windowId: number; previousUnits: number | null; key: string | null; retries: number; minimumUnits?: number; confirmed?: boolean;
  existingBag?: true;
};
type CartReader = { tabId: number; request: RefreshRequest; expires: number };
type ReaderState = {
  request?: RefreshRequest; timer?: ReturnType<typeof setTimeout>; due?: number; opening?: boolean;
};
const readerStates = new Map<ReaderStore, ReaderState>();
const readers = new Proxy({} as Record<ReaderStore, ReaderState>, {
  get(_target, store: string) {
    let state = readerStates.get(store as ReaderStore);
    if (!state) readerStates.set(store as ReaderStore, state = {});
    return state;
  }
});
const openScans = new Map<number, { store: ReaderStore; expires: number }>();
// A click alone can precede the retailer's own update, so its cart read waits briefly. Once the
// retailer confirms the change, its cart is read at once.
const clickDelay = 1600;
const confirmedDelay = 40;
// How often a hidden reader tab is asked to read its cart. The worker's timers are not throttled the
// way timers in a background tab are.
const readerPing = 250;

function openCartStore(url: string | undefined, includeDrawer = false) {
  if (!url) return undefined;
  const store = cartReaderStore(url) ?? (includeDrawer ? storeFor(url) : undefined);
  return isReaderStore(store) && (cartReaderStore(url) === store || store === "culture-circle" || store === "desertcart")
    ? store : undefined;
}

async function scanOpenCart(tab: chrome.tabs.Tab, store: ReaderStore) {
  if (demo || tab.id === undefined || tab.incognito || tab.discarded) return;
  const id = tab.id;
  const current = openScans.get(id);
  if (current && current.store === store && current.expires > Date.now()) return;
  const saved = await read();
  if (!saved.token || saved.pause.includes(store) || !saved.stores.some(cart => cart.store === store && cart.enabled && cart.available)
      || !await canRun(store) || (await cartReader(store))?.tabId === id) return;
  const scan = { store, expires: Date.now() + 8500 };
  openScans.set(id, scan);
  const sample = async () => {
    if (openScans.get(id) !== scan || Date.now() >= scan.expires) return;
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab || openCartStore(tab.url, true) !== store) return;
    const message = { type: "rescan", store };
    await chrome.tabs.sendMessage(id, message, { frameId: 0 }).catch(async () => {
      await chrome.scripting.executeScript({ target: { tabId: id }, files: ["content.js"] }).catch(() => {});
      await chrome.tabs.sendMessage(id, message, { frameId: 0 }).catch(() => {});
    });
  };
  for (const delay of [800, 2300, 5300]) setTimeout(() => void sample().catch(() => {}), delay);
  setTimeout(() => { if (openScans.get(id) === scan) openScans.delete(id); }, 8500);
  await sample();
}

async function recoverOpenCarts(onlyStore?: ReaderStore, rescanAll = false) {
  if (demo) return false;
  const { stores } = await read();
  const tabs = await chrome.tabs.query({ discarded: false, windowType: "normal" });
  let foundCart = false;
  for (const entry of stores) {
    if (!entry.enabled || !isReaderStore(entry.store) ||
        (onlyStore ? entry.store !== onlyStore : !rescanAll && entry.baseline && !entry.attention)) continue;
    const matches = tabs.filter(tab => !tab.incognito && openCartStore(tab.url, true) === entry.store);
    const tab = matches.find(tab => openCartStore(tab.url) === entry.store) ?? matches.find(tab => tab.active) ?? matches[0];
    if (!tab) continue;
    foundCart ||= openCartStore(tab.url) === entry.store;
    void scanOpenCart(tab, entry.store).catch(() => {});
  }
  return foundCart;
}

function retryDelay(store: ReaderStore, request: RefreshRequest) {
  if (request.confirmed) return request.retries ? 600 : 1400;
  return store !== "myntra" && !request.retries ? 3200 : 1600;
}

async function cartReader(store: ReaderStore): Promise<CartReader | undefined> {
  const key = store + "Reader";
  return (await chrome.storage.session.get(key))[key] as CartReader | undefined;
}

async function closeReader(store: ReaderStore, tabId: number, total?: number, retry = true) {
  partialReads.delete(tabId);
  const reader = await cartReader(store);
  if (!reader || reader.tabId !== tabId) return;
  await chrome.storage.session.remove(store + "Reader");
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const waitingForAccess = tab?.url && storeFor(tab.url) === store &&
    ((store === "temu" && new URL(tab.url).pathname === "/bgn_verification.html") ||
     (store === "meesho" && new URL(tab.url).pathname === "/auth"));
  if (tab && !tab.active && (!tab.url || tab.url === "about:blank" || cartReaderStore(tab.url) === store || waitingForAccess)) {
    await chrome.tabs.remove(tabId).catch(() => {});
  }
  const { request } = reader;
  // A retailer can briefly return the previous cart after its add control completes.
  const state = readers[store];
  if (retry && !state.request && request.retries && (total === undefined || (isAmazonStore(store)
      ? request.minimumUnits === undefined && (request.previousUnits === null || total <= request.previousUnits)
      : request.minimumUnits === undefined || total < request.minimumUnits))) {
    state.request = { ...request, retries: request.retries - 1 };
  }
  if (state.request) scheduleCartRefresh(store, retryDelay(store, state.request));
}

async function scanCartReader(store: ReaderStore, tabId: number) {
  const reader = await cartReader(store);
  if (reader?.tabId !== tabId || reader.expires <= Date.now() || !await canRun(store)) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return;
  if (tab.url && cartReaderStore(tab.url) === store) {
    const rescan = () => chrome.tabs.sendMessage(tabId, { type: "rescan", store }, { frameId: 0 });
    // The registered content script normally answers. A hidden tab may finish navigating after
    // registered injection would run, so inject it only when nothing is listening yet.
    await rescan().catch(async () => {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] }).catch(() => {});
      await rescan().catch(() => {});
    });
  }
  setTimeout(() => void scanCartReader(store, tabId).catch(() => {}), readerPing);
}

/** Schedules a cart read. An earlier pending read is never pushed back by a later request. */
function scheduleCartRefresh(store: ReaderStore, delay = clickDelay) {
  const state = readers[store];
  const due = Date.now() + delay;
  if (state.timer && state.due !== undefined && state.due <= due) return;
  if (state.timer) clearTimeout(state.timer);
  state.due = due;
  state.timer = setTimeout(() => {
    state.timer = undefined;
    state.due = undefined;
    void openCartReader(store).catch(() => {});
  }, delay);
}

async function activeCartInWindow(store: ReaderStore, windowId: number, readerId?: number) {
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  return !!tab?.url && tab.id !== readerId && cartReaderStore(tab.url) === store;
}

async function openCartReader(store: ReaderStore) {
  const state = readers[store];
  if (!state.request || state.opening) return;
  state.opening = true;
  try {
    if (await cartReader(store)) return;
    const { token, stores, pause } = await read();
    if (!token || pause.includes(store) || !stores.some(entry => entry.store === store && entry.enabled && entry.available)
        || !await canRun(store)) { state.request = undefined; return; }
    const request = state.request;
    if (!request) return;
    // A shopper who already opened the cart should drive reconciliation through that tab.
    if (await activeCartInWindow(store, request.windowId)) {
      if (state.request === request) state.request = undefined;
      return;
    }
    const target = await readerCartUrl(store);
    if (!target) { if (state.request === request) state.request = undefined; return; }
    const tab = await chrome.tabs.create({ url: "about:blank", active: false, windowId: request.windowId });
    if (state.request === request) state.request = undefined;
    if (tab.id === undefined) return;
    const id = tab.id;
    // A signed-in Flipkart cart with many items can take longer to load and render in a hidden tab.
    const lifetime = store === "flipkart" || store === "culture-circle" || isAthleticStore(store) || isMarketplaceStore(store) || isWebStore(store) ? 20000 : 12000;
    await chrome.storage.session.set({ [store + "Reader"]: { tabId: id, request, expires: Date.now() + lifetime } satisfies CartReader });
    setTimeout(() => void closeReader(store, id).catch(() => {}), lifetime);
    // The reader is recorded before the cart loads, so its first read already counts.
    await chrome.tabs.update(id, { url: target }).catch(() => closeReader(store, id));
    void scanCartReader(store, id).catch(() => {});
  } finally { state.opening = false; }
}

/**
 * The page a background reader opens. A web store uses the cart page last read in this profile, then its
 * recipe's or catalog's cart. With none known, Cartfolio waits for the shopper to open the cart once.
 */
async function readerCartUrl(store: ReaderStore) {
  if (!isWebStore(store)) return cartUrl(store);
  const { cartPages } = await read();
  const seen = cartPages?.[store];
  if (seen) return seen;
  const recipe = await webRecipe(store);
  const domain = store.slice(4);
  if (recipe?.cartUrl) return "https://" + (catalogEntry(store)?.hosts[0] ?? "www." + domain) + recipe.cartUrl;
  const catalog = catalogEntry(store);
  return catalog && !catalog.needsLocation ? catalog.cart : null;
}

const recipeFreshness = 6 * 3600_000;
/** A bundled recipe wins; otherwise the server's learned recipe for the domain, refreshed every few hours. */
async function webRecipe(store: WebStoreId, refresh = false): Promise<Recipe | null> {
  const bundled = bundledRecipe(store);
  if (bundled) return bundled;
  const saved = await read();
  const cached = saved.recipes?.[store];
  if (cached && !refresh && Date.now() - cached.fetchedAt < recipeFreshness) return cached.recipe;
  if (!saved.token || demo) return cached?.recipe ?? null;
  try {
    const result = await api<{ recipe: unknown; version: number }>("recipe?store=" + encodeURIComponent(store), saved.token);
    const parsed = recipeSchema.safeParse(result.recipe);
    const recipe = parsed.success ? parsed.data : null;
    await write(state => { state.recipes = { ...state.recipes, [store]: { recipe, version: result.version, fetchedAt: Date.now() } }; });
    return recipe;
  } catch { return cached?.recipe ?? null; }
}

async function importExistingBag(store: AthleticStore | MarketplaceStore | WebStoreId | "culture-circle") {
  if (demo) return;
  if (await recoverOpenCarts(store)) return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true, windowType: "normal" });
  if (!tab || tab.incognito) return;
  if (tab.url && cartReaderStore(tab.url) === store) {
    if (tab.id !== undefined) await chrome.tabs.sendMessage(tab.id, { type: "rescan", store }, { frameId: 0 }).catch(() => {});
    return;
  }
  const reader = await cartReader(store);
  const state = readers[store];
  if (reader || state.request || state.opening) return;
  state.request = { windowId: tab.windowId, previousUnits: null, key: null, retries: 1, existingBag: true };
  scheduleCartRefresh(store, confirmedDelay);
}

async function requestCartRefresh({ previousUnits, key, minimumUnits, confirmed, preview, noReader }: Record<string, unknown>,
  sender: chrome.runtime.MessageSender) {
  if (demo || !sender.url || cartReaderStore(sender.url) || !sender.tab || sender.frameId !== 0) return { ok: false };
  const store = storeFor(sender.url);
  if (!isReaderStore(store)) return { ok: false };
  const intent = sender.tab.id === undefined ? undefined : intents.get(sender.tab.id);
  const intended = intent?.store === store && intent.expires > Date.now();
  if (!sender.tab.active && !intended) return { ok: false };
  // A confirmation counts only for an add this tab just made, for example when the shopper reloads a
  // retailer's post-add page later.
  if (confirmed === true && !intended) return { ok: false };
  const item = typeof key === "string" && /^[a-z0-9._:-]{1,180}$/i.test(key) ? key : null;
  const minimum = store !== "myntra" && typeof minimumUnits === "number" && Number.isInteger(minimumUnits)
    && minimumUnits > 0 && minimumUnits <= 999 ? minimumUnits : undefined;
  const existing = readers[store].request;
  const pending = existing?.windowId === sender.tab.windowId ? existing : undefined;
  const keysDisagree = store !== "myntra" && !!item && !!pending?.key && pending.key !== item;
  // A grown cart badge or the retailer's own confirmation shows that its cart already has the change.
  const acknowledged = intended && confirmed === true;
  readers[store].request = { windowId: sender.tab.windowId,
    key: keysDisagree ? null : item ?? pending?.key ?? null,
    previousUnits: typeof previousUnits === "number" && Number.isSafeInteger(previousUnits) ? previousUnits
      : pending?.previousUnits ?? null,
    retries: store === "myntra" ? 1 : 2,
    minimumUnits: minimum ?? pending?.minimumUnits,
    confirmed: acknowledged || pending?.confirmed,
  };
  if (sender.tab.id !== undefined) rememberPreview(store, sender.tab.id, preview);
  if (acknowledged) announceAdd(store, sender.tab.id);
  // A web store whose cart the page itself can fetch (a platform cart API) needs no background tab.
  if (noReader === true && isWebStore(store)) { readers[store].request = undefined; return { ok: true }; }
  scheduleCartRefresh(store, acknowledged ? confirmedDelay : clickDelay);
  return { ok: true };
}

// What the shopper clicked, kept briefly so open dashboards can show the add while the cart is read.
type Preview = { store: ReaderStore; item: Item; expires: number; announced?: boolean };
const previews = new Map<number, Preview>();
const previewItem = item.pick({ key: true, name: true, pricePaise: true, priceCurrency: true, url: true, imageUrl: true });

function rememberPreview(store: ReaderStore, tabId: number, value: unknown) {
  const now = Date.now();
  for (const [id, entry] of previews) if (entry.expires <= now) previews.delete(id);
  const parsed = previewItem.safeParse(value);
  if (!parsed.success) return;
  const { key, name, pricePaise, priceCurrency, url, imageUrl } = parsed.data;
  previews.set(tabId, { store, expires: now + intentWindow, item: {
    key, name, pricePaise, priceCurrency, quantity: 1, variant: null, delivery: null,
    url: productUrl(url, store), imageUrl: productImageUrl(imageUrl, store),
  } });
}

/** Shows a confirmed add on open dashboards right away, before its cart read finishes. */
function announceAdd(store: ReaderStore, tabId: number | undefined) {
  const preview = tabId === undefined ? undefined : previews.get(tabId);
  const fresh = preview?.store === store && preview.expires > Date.now() && !preview.announced;
  if (fresh) preview.announced = true;
  void signalDashboards({ kind: "adding", store, item: fresh ? preview.item : null });
}

async function read(): Promise<Saved> {
  await startup;
  const result = await chrome.storage.local.get("cartfolio");
  return (result.cartfolio as Saved | undefined) ?? empty;
}

function write<T>(operation: (state: Saved) => T) {
  const task = writes.catch(() => {}).then(async () => {
    const state = structuredClone(await read());
    const result = operation(state);
    await chrome.storage.local.set({ cartfolio: state });
    return result;
  });
  writes = task;
  return task;
}

class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function api<T>(path: string, token?: string, payload?: object): Promise<T> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (payload) headers["Content-Type"] = "application/json";
  const response = await fetch(apiUrl(path), {
    ...(payload ? { method: "POST", body: JSON.stringify(payload) } : {}),
    credentials: "omit", headers, cache: "no-store", signal: AbortSignal.timeout(10000)
  });
  const data = await response.json();
  if (!response.ok) throw new ApiError(response.status, data.error || "Cartfolio is unavailable.");
  return data as T;
}

const scriptId = (store: CartStore) => "cartfolio-" + store;
const scriptStore = (id: string): CartStore | undefined => {
  const store = id.slice("cartfolio-".length);
  return id.startsWith("cartfolio-") && (storeIds.some(known => known === store) || isWebStore(store)) ? store as CartStore : undefined;
};
// Web stores are read by the generic engine, which needs the parsed page.
const runAt = (store: CartStore) => isWebStore(store) ? "document_idle" : "document_start";
// Flipkart's cart renders only after an animation frame, and a background tab gets none. Without this
// page-world shim, the hidden tab that re-reads the cart after an add never shows any items.
const frameScriptId = "cartfolio-flipkart-frames";
async function canRun(store: CartStore) {
  return demo || chrome.permissions.contains({ origins: patterns(store) });
}

function syncScripts(rebind = false) {
  const task = registration.catch(() => {}).then(async () => {
    const state = await read();
    const desired: CartStore[] = [];
    if (state.token && Date.now() - state.checkedAt < 86400000) {
      for (const config of state.stores) {
        if (config.enabled && config.available && !state.pause.includes(config.store) && await canRun(config.store)) {
          desired.push(config.store);
        }
      }
    }
    const existing = await chrome.scripting.getRegisteredContentScripts();
    const ids = new Set(desired.map(scriptId));
    const remove = existing.filter(script => {
      const store = scriptStore(script.id);
      if (!store || !ids.has(script.id)) return !!store;
      const expected = patterns(store);
      return script.runAt !== runAt(store) || script.matches?.length !== expected.length ||
        expected.some(match => !script.matches?.includes(match));
    }).map(script => script.id);
    if (remove.length) await chrome.scripting.unregisterContentScripts({ ids: remove });
    const existingIds = new Set(existing.filter(script => !remove.includes(script.id)).map(script => script.id));
    const add = desired.filter(store => !existingIds.has(scriptId(store)));
    if (add.length) {
      await chrome.scripting.registerContentScripts(add.map(store => ({
        id: scriptId(store), matches: patterns(store), js: ["content.js"], runAt: runAt(store), persistAcrossSessions: true
      })));
    }
    const frames = existing.find(script => script.id === frameScriptId);
    const frameMatches = demo ? [] : desired.flatMap(frameCartPatterns);
    const wantFrames = frameMatches.length > 0;
    const framesCurrent = !!frames && frames.world === "MAIN" && frames.runAt === "document_start" &&
      frames.matches?.length === frameMatches.length && frameMatches.every(match => frames.matches?.includes(match));
    if (frames && (!wantFrames || !framesCurrent)) await chrome.scripting.unregisterContentScripts({ ids: [frameScriptId] });
    if (wantFrames && !framesCurrent) {
      await chrome.scripting.registerContentScripts([{
        id: frameScriptId, matches: frameMatches, js: ["reader-shim.js"], runAt: "document_start", world: "MAIN",
        persistAcrossSessions: true
      }]);
    }
    if (remove.length || add.length || (rebind && desired.length)) {
      const tabs = await chrome.tabs.query({});
      const bind = rebind ? desired : add;
      await Promise.all(tabs.map(async ({ id, url }) => {
        const store = url && storeFor(url);
        if (id === undefined || !store) return;
        if (remove.includes(scriptId(store))) {
          await chrome.tabs.sendMessage(id, { type: "suspend", store }, { frameId: 0 }).catch(() => {});
        }
        if (bind.includes(store)) {
          await chrome.scripting.executeScript({ target: { tabId: id }, files: ["content.js"] }).catch(() => {});
          await chrome.tabs.sendMessage(id, { type: "resume", store }, { frameId: 0 }).catch(() => {});
        }
      }));
    }
  });
  registration = task;
  return task;
}

async function revoke(token: string) {
  await write(state => {
    if (state.token !== token) return;
    delete state.token;
    state.stores = []; state.queue = []; state.pause = []; state.sequence = 0; state.checkedAt = 0;
    state.notice = "Chrome was disconnected. Pair again to resume.";
  });
  await syncScripts();
}

/**
 * Runs one synchronization at a time. A request made while a run is active schedules exactly one
 * follow-up run, so an observation queued near the end of a run is never left for the next alarm.
 * `full` refreshes store settings and content scripts; otherwise only queued observations are uploaded.
 */
function sync(full = true): Promise<void> {
  fullRequested ||= full;
  if (!synchronization) return startSync();
  return followUp ??= synchronization.catch(() => {}).then(() => {
    followUp = undefined;
    return synchronization ?? startSync();
  });
}

function startSync() {
  const full = fullRequested;
  fullRequested = false;
  const task = runSync(full).finally(() => {
    if (synchronization === task) synchronization = undefined;
  });
  synchronization = task;
  return task;
}

async function runSync(requestedFull: boolean) {
  let saved = await read();
  const pairing = saved.pairing;
  const token = saved.token ?? pairing?.token;
  if (!token) return;
  if (!saved.token && (!pairing || Date.parse(pairing.expiresAt) < Date.now())) {
    await write(state => { if (state.pairing?.token === token) delete state.pairing; });
    return;
  }
  const full = requestedFull || !saved.token;
  // Settings that are merely due for a refresh are re-read after the queued changes upload, so a new
  // capture never waits on that extra round trip. The server rejects a write that settings no longer allow.
  const stale = !full && Date.now() - saved.checkedAt > stateFreshness;
  let changed = false;
  let refreshState = false;
  try {
    if (full) {
      const { carts } = await api<{ carts: StoreState[] }>("state", token);
      await write(state => {
        if (state.token !== token && state.pairing?.token !== token) return;
        if (state.pairing?.token === token) { delete state.pairing; state.sequence = 0; }
        state.token = token;
        state.checkedAt = Date.now();
        state.stores = carts;
        state.queue = state.queue.filter(entry =>
          carts.some(cart => cart.enabled && cart.available && cart.store === entry.store && cart.revision === entry.revision));
        delete state.notice;
      });
      saved = await read();
      if (saved.token !== token) return;
      for (const store of saved.pause) {
        await api("consent", token, { store, enabled: false });
        changed = true;
        await write(state => {
          if (state.token !== token) return;
          state.pause = state.pause.filter(item => item !== store);
          state.stores = state.stores.map(item => item.store === store ? { ...item, enabled: false } : item);
        });
      }
      await syncScripts();
    }
    while (true) {
      saved = await read();
      const observation = saved.queue[0];
      if (saved.token !== token || !observation) break;
      if (await canRun(observation.store) && !saved.pause.includes(observation.store)) {
        try {
          const result = await api<{ status: string }>("observe", token, observation);
          if (result.status === "applied" || result.status === "attention") changed = true;
          // The server rejects a write for a paused store or an older consent revision.
          if (result.status === "paused") refreshState = true;
          await write(state => {
            if (result.status === "stale" || result.status === "attention") {
              state.notice = "Open or reload the store’s cart to confirm its items.";
            } else if (result.status === "applied" && state.notice === offlineNotice) delete state.notice;
          });
        } catch (error) {
          if (!(error instanceof ApiError) || ![400, 413].includes(error.status)) throw error;
          await write(state => { state.notice = "Some cart details could not sync. Reload the store’s cart."; });
        }
      }
      await write(state => {
        if (state.token === token) state.queue = state.queue.filter(entry => entry.id !== observation.id);
      });
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      if (saved.token) await revoke(token);
      notifyDashboards();
      return;
    }
    await write(state => {
      if (state.token === token) state.notice = offlineNotice;
    });
    if (full) await syncScripts();
  } finally {
    if (changed) notifyDashboards();
  }
  if ((refreshState || stale) && !full) void sync(true);
}

/**
 * Dispatches an event in every open dashboard tab in this profile. Without a detail it is
 * `cartfolio:changed`, which makes the dashboard fetch its carts at once instead of waiting for its
 * next poll. With a detail it is `cartfolio:adding`, which shows an add the retailer just confirmed.
 */
async function signalDashboards(detail?: { kind: "adding"; store: ReaderStore; item: Item | null }) {
  const tabs = await chrome.tabs.query({}).catch(() => []);
  await Promise.all(tabs.map(async ({ id, url, discarded }) => {
    if (id === undefined || discarded || !url) return;
    try { if (new URL(url).origin !== origin) return; } catch { return; }
    await chrome.scripting.executeScript({
      target: { tabId: id }, world: "MAIN", args: [detail ?? null],
      func: (detail: object | null) => {
        window.dispatchEvent(detail ? new CustomEvent("cartfolio:adding", { detail }) : new CustomEvent("cartfolio:changed"));
      }
    }).catch(() => {});
  }));
}

let notifyTimer: ReturnType<typeof setTimeout> | undefined;
/** Tells open dashboards to fetch the cart. Changes saved within a few milliseconds share one signal. */
function notifyDashboards() {
  if (notifyTimer) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = undefined;
    void signalDashboards();
  }, 20);
}

function recordIntent(sender: chrome.runtime.MessageSender) {
  const store = sender.url && storeFor(sender.url);
  const tabId = sender.tab?.id;
  if (!store || sender.frameId !== 0 || tabId === undefined || !sender.tab?.active) return { ok: false };
  const now = Date.now();
  for (const [id, intent] of intents) if (intent.expires <= now) intents.delete(id);
  intents.set(tabId, { store, expires: now + intentWindow });
  return { ok: true };
}

async function pause(store: CartStore) {
  await write(state => {
    if (state.token && state.stores.some(item => item.store === store && item.enabled) && !state.pause.includes(store)) {
      state.pause.push(store);
    }
    state.queue = state.queue.filter(entry => entry.store !== store);
  });
  await syncScripts();
  void sync();
}

async function consent(store: CartStore, enabled: boolean, name?: string) {
  if (!enabled) { await pause(store); return; }
  await synchronization?.catch(() => {});
  const { token } = await read();
  if (!token) throw new Error("Pair Chrome first.");
  if (!await canRun(store)) throw new Error("Allow access to this store in Chrome first.");
  const next = await api<{ enabled: boolean; revision: number }>("consent", token,
    { store, enabled, ...(isWebStore(store) && name ? { name: name.slice(0, 200) } : {}) });
  await write(state => {
    if (state.token !== token) return;
    // A web store turned on for the first time is not yet in the server's list.
    if (!state.stores.some(item => item.store === store)) state.stores.push({ store, available: true, enabled: false, revision: 0 });
    state.stores = state.stores.map(item => item.store === store ? { ...item, ...next } : item);
    state.pause = state.pause.filter(item => item !== store);
    state.queue = state.queue.filter(entry => entry.store !== store || entry.revision === next.revision);
  });
  await syncScripts();
  notifyDashboards();
  if (store === "culture-circle" || isAthleticStore(store) || isMarketplaceStore(store) || isWebStore(store)) void importExistingBag(store).catch(() => {});
}

function randomHex(count: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(count)), value => value.toString(16).padStart(2, "0")).join("");
}
async function hash(text: string) {
  const result = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(result), value => value.toString(16).padStart(2, "0")).join("");
}
async function newPairing() {
  const token = randomHex(32);
  const code = randomHex(4).toUpperCase();
  const { id, expiresAt } = await api<{ id: string; expiresAt: string }>("pair", undefined, {
    tokenDigest: await hash(token), codeDigest: await hash(code)
  });
  await write(state => {
    state.pairing = { token, code, id, expiresAt };
    delete state.notice;
  });
}

const cartContents = (items: { key: string; quantity: number }[]) =>
  JSON.stringify(items.map(item => [item.key, item.quantity]).sort());

/** The contents of the last cart accepted from any tab, kept for this browser session. */
async function lastStoreCart(store: CartStore) {
  const key = store + "Cart";
  const values = await chrome.storage.session.get(key).catch(() => ({} as Record<string, unknown>));
  const contents = values[key];
  return typeof contents === "string" ? contents : undefined;
}

// A hidden cart can render its rows over a few seconds, so an early read can show fewer units than
// the cart badge. A reader stays open while that short cart keeps changing, and is closed and retried
// only once the same short cart has been seen for this long.
const partialSettle = 2500;
const partialReads = new Map<number, { contents: string; since: number }>();

function partialSettled(tabId: number, contents: string) {
  const now = Date.now();
  const previous = partialReads.get(tabId);
  if (previous?.contents === contents) return now - previous.since >= partialSettle;
  partialReads.set(tabId, { contents, since: now });
  return false;
}

async function receiveReading(message: Record<string, unknown>, sender: chrome.runtime.MessageSender) {
  const store = sender.url && storeFor(sender.url);
  const tabId = sender.tab?.id;
  if (!store || sender.frameId !== 0 || tabId === undefined) return { ok: false };
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const readerStore = !demo && sender.url ? cartReaderStore(sender.url) : undefined;
  const reader = readerStore ? await cartReader(readerStore) : undefined;
  const owned = reader?.tabId === tabId && reader.expires > Date.now();
  const openScan = openScans.get(tabId);
  const sampled = openScan?.store === store && openScan.expires > Date.now()
    && openCartStore(sender.url, true) === store && openCartStore(tab?.url, true) === store;
  const intent = intents.get(tabId);
  const intended = intent?.store === store && intent.expires > Date.now();
  if (!tab || (!tab.active && !owned && !intended && !sampled) || (tab.url && storeFor(tab.url) !== store) || !await canRun(store)) return { ok: false };
  const incoming = message.reading as { kind?: string } | null;
  if ((owned || (!tab.active && sampled && !intended)) && incoming?.kind !== "snapshot") return { ok: false };
  if (owned && readerStore && await activeCartInWindow(readerStore, tab.windowId, tabId)) {
    await closeReader(readerStore, tabId, undefined, false);
    return { ok: false };
  }
  let retryReader = false;
  let rejected = "";
  let settledShort = false;
  const compareContents = store === "nykaa" || isAthleticStore(store) || isMarketplaceStore(store) || isWebStore(store);
  const lastCart = store === "flipkart" || compareContents ? await lastStoreCart(store) : undefined;
  const ok = await write(state => {
    const config = state.stores.find(item => item.store === store);
    if (!state.token || !config?.enabled || !config.available || state.pause.includes(store)
        || Date.now() - state.checkedAt > 86400000) return false;
    if (state.queue.length >= 25) {
      state.notice = "The offline queue is full. Reload your cart when you’re back online.";
      return false;
    }
    const observation = observationSchema.safeParse({
      ...(message.reading as object), id: crypto.randomUUID(), store, sequence: state.sequence + 1,
      revision: config.revision, documentStartedAt: message.documentStartedAt, capturedAt: message.capturedAt
    });
    if (!observation.success) return false;
    if ((store === "flipkart" || store === "reebok" || store === "shopsy" || store === "ozon" || store === "meesho") && observation.data.kind === "snapshot") {
      const now = Date.now();
      const recent = [...previews.values()].filter(entry => entry.store === store && entry.expires > now && entry.item.url);
      const lines = observation.data.items;
      const linkByName = store === "shopsy" || store === "ozon" || store === "meesho";
      const title = (name: string) => name.normalize("NFKC").toLowerCase();
      for (const line of lines) {
        if (line.url) continue;
        if (linkByName && lines.filter(item => title(item.name) === title(line.name)).length !== 1) continue;
        const previewKey = store === "reebok" ? line.key.split(":")[0] : line.key;
        const links = new Set(recent.filter(entry => linkByName
          ? title(entry.item.name) === title(line.name)
          : entry.item.key === previewKey).map(entry => entry.item.url));
        if (links.size === 1) line.url = links.values().next().value ?? null;
      }
    }
    if (owned && readerStore && isAmazonStore(readerStore) && !reader.request.existingBag && observation.data.kind === "snapshot") {
      const { items } = observation.data;
      const total = items.reduce((units, item) => units + item.quantity, 0);
      const { key, minimumUnits, previousUnits, retries } = reader.request;
      if ((minimumUnits !== undefined && total < minimumUnits) ||
          (key && !items.some(item => item.key === key) && (minimumUnits === undefined || retries > 0)) ||
          (minimumUnits === undefined && previousUnits !== null && total <= previousUnits && retries > 0)) {
        retryReader = true;
        return false;
      }
    }
    if ((owned || (sampled && !tab.active)) && (store === "culture-circle" || isMarketplaceStore(store) || isWebStore(store))
        && observation.data.kind === "snapshot" && !observation.data.items.length
        && !partialSettled(tabId, "[]")) return false;
    if (owned && readerStore && !isAmazonStore(readerStore) && !reader.request.existingBag && observation.data.kind === "snapshot") {
      const { items } = observation.data;
      const expected = reader.request.key;
      const retrying = readerStore === "myntra" || reader.request.retries > 0;
      // The header badge can count more than this cart page lists (for example Grocery items), so
      // fewer units than the badge only means Flipkart's cart is stale when it is also unchanged.
      // On the final attempt, accept a complete cart even when the badge is ahead.
      // Nykaa's header badge counts distinct products even when a product's quantity increases.
      const count = readerStore === "nykaa" ? items.length : items.reduce((units, item) => units + item.quantity, 0);
      const short = reader.request.minimumUnits !== undefined && count < reader.request.minimumUnits;
      const changed = lastCart !== undefined && cartContents(items) !== lastCart;
      const unchanged = compareContents && retrying && (lastCart !== undefined ? !changed :
        reader.request.previousUnits !== null && count <= reader.request.previousUnits);
      const belowBadge = short && !(readerStore === "flipkart" && changed) && retrying;
      if (short && !belowBadge) settledShort = true;
      // The clicked tile can use a different ID from the cart variant. Use the key to allow the
      // cart time to settle, then accept a complete cart on the last retry.
      const waitForKey = expected && retrying &&
        !items.some(item => item.key === expected || /^title:[a-f0-9]+$/.test(item.key));
      if (!items.length || belowBadge || waitForKey || unchanged) {
        retryReader = true;
        // Too few units can mean the cart is still rendering. A missing key alone means it has settled.
        if (!items.length || belowBadge || unchanged) rejected = cartContents(items);
        return false;
      }
    }
    state.sequence++;
    state.queue.push(observation.data);
    return observation.data;
  });
  if (ok) {
    void sync(false);
    if (sampled && ok.kind === "snapshot" && openScans.get(tabId) === openScan) openScans.delete(tabId);
    if ((store === "flipkart" || compareContents) && ok.kind === "snapshot") {
      await chrome.storage.session.set({ [store + "Cart"]: cartContents(ok.items) }).catch(() => {});
    }
    // Remember where a web store's cart lives so later adds can re-read it in a background tab.
    if (isWebStore(store) && ok.kind === "snapshot" && sender.url && cartReaderStore(sender.url) === store) {
      const page = new URL(sender.url);
      const cartPage = page.origin + page.pathname;
      await write(state => {
        if (state.cartPages?.[store] !== cartPage) state.cartPages = { ...state.cartPages, [store]: cartPage };
      });
    }
    if (owned && readerStore && ok.kind === "snapshot") {
      // A changed cart that stays below the badge is final: more reads cannot reach the badge's count.
      await closeReader(readerStore, tabId, ok.items.reduce((total, item) => total + item.quantity, 0),
        !compareContents && !settledShort);
    }
  }
  if (retryReader && readerStore && (readerStore === "myntra" || isAmazonStore(readerStore) || !rejected || partialSettled(tabId, rejected))) {
    await closeReader(readerStore, tabId);
  }
  return { ok: !!ok };
}

/** Answers a web store's content script with the recipe for its own store only. */
async function recipeFor(sender: chrome.runtime.MessageSender, refresh: boolean) {
  const store = sender.url && sender.frameId === 0 ? storeFor(sender.url) : undefined;
  if (!isWebStore(store)) return { recipe: null };
  const { stores } = await read();
  if (!stores.some(entry => entry.store === store && entry.enabled) || !await canRun(store)) return { recipe: null };
  return { recipe: await webRecipe(store, refresh) };
}

const learnAttempts = new Map<string, number>();
/** Sends a masked cart outline to be turned into a recipe, at most once per store every ten minutes. */
async function learnRecipe(message: Record<string, unknown>, sender: chrome.runtime.MessageSender) {
  const store = sender.url && sender.frameId === 0 ? storeFor(sender.url) : undefined;
  if (!isWebStore(store) || bundledRecipe(store) || demo) return { recipe: null };
  const saved = await read();
  if (!saved.token || !saved.stores.some(entry => entry.store === store && entry.enabled) || !await canRun(store)) return { recipe: null };
  if ((learnAttempts.get(store) ?? 0) > Date.now() - 600_000) return { recipe: null };
  learnAttempts.set(store, Date.now());
  const { path, skeleton, rows } = message;
  if (typeof path !== "string" || typeof skeleton !== "string" || typeof rows !== "number") return { recipe: null };
  try {
    const result = await api<{ recipe: unknown; version: number }>("recipe/learn", saved.token,
      { store, path: path.slice(0, 300), skeleton: skeleton.slice(0, 60_000), rows });
    const parsed = recipeSchema.safeParse(result.recipe);
    if (!parsed.success) return { recipe: null };
    await write(state => { state.recipes = { ...state.recipes, [store]: { recipe: parsed.data, version: result.version, fetchedAt: Date.now() } }; });
    return { recipe: parsed.data };
  } catch { return { recipe: null }; }
}

/** Reports whether a learned recipe read this store's cart; repeated failures make the server re-learn it. */
async function recipeResult(message: Record<string, unknown>, sender: chrome.runtime.MessageSender) {
  const store = sender.url && sender.frameId === 0 ? storeFor(sender.url) : undefined;
  if (!isWebStore(store) || bundledRecipe(store) || demo) return { ok: false };
  const saved = await read();
  const cached = saved.recipes?.[store];
  if (!saved.token || !cached?.recipe) return { ok: false };
  await api("recipe/result", saved.token, { store, version: cached.version, works: message.works === true }).catch(() => {});
  if (message.works !== true) await write(state => { if (state.recipes?.[store]) state.recipes[store].fetchedAt = 0; });
  return { ok: true };
}

async function popup(message: Record<string, unknown>) {
  if (message.type === "refresh") {
    await sync();
    await syncScripts(true);
    void recoverOpenCarts().catch(() => {});
  }
  if (message.type === "pair") await newPairing();
  if (message.type === "consent") {
    await consent(cartStore.parse(message.store), message.enabled === true, typeof message.name === "string" ? message.name : undefined);
  }
  if (message.type === "openPairing") {
    const { pairing } = await read();
    if (pairing) await chrome.tabs.create({ url: origin + "/pair/" + pairing.id });
  }
  const state = await read();
  return {
    paired: !!state.token, stores: await Promise.all(state.stores.map(async item => ({
      ...item, enabled: item.enabled && !state.pause.includes(item.store) && await canRun(item.store)
    }))),
    queued: state.queue.length, notice: state.notice, pairing: state.pairing ? { code: state.pairing.code } : null
  };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message !== "object") return;
  const fromPopup = sender.url === chrome.runtime.getURL("popup.html");
  const readerStore = sender.frameId === 0 ? openCartStore(sender.url, true) : undefined;
  const response = message.type === "reading" ? receiveReading(message, sender)
    : message.type === "cart-refresh" ? requestCartRefresh(message, sender)
    : message.type === "cart-intent" ? Promise.resolve(recordIntent(sender))
    : message.type === "web-recipe" ? recipeFor(sender, message.refresh === true)
    : message.type === "learn-recipe" ? learnRecipe(message, sender)
    : message.type === "recipe-result" ? recipeResult(message, sender)
    : message.type === "cart-reader" && readerStore
      ? cartReader(readerStore).then(reader => {
        const openScan = sender.tab?.id === undefined ? undefined : openScans.get(sender.tab.id);
        return { expires: Math.max(reader?.tabId === sender.tab?.id ? reader?.expires ?? 0 : 0,
          openScan?.store === readerStore ? openScan.expires : 0) };
      })
      : fromPopup ? popup(message) : null;
  if (!response) return;
  void response.then(reply, error => reply({ error: error instanceof Error ? error.message : "Cartfolio is unavailable." }));
  return true;
});
chrome.permissions.onRemoved.addListener(() => {
  void (async () => {
    const { stores } = await read();
    for (const store of new Set<CartStore>([...storeIds, ...stores.map(entry => entry.store)])) if (!await canRun(store)) await pause(store);
  })();
});
async function boot() {
  if (!await chrome.alarms.get("cartfolio-sync")) await chrome.alarms.create("cartfolio-sync", { periodInMinutes: 1 });
  await syncScripts(true);
  await sync();
  await recoverOpenCarts(undefined, true);
}

chrome.tabs.onActivated.addListener(({ tabId }) => {
  void chrome.tabs.get(tabId).then(tab => {
    const store = openCartStore(tab.url, true);
    if (store) return scanOpenCart(tab, store);
  }).catch(() => {});
});
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (change.status !== "complete") return;
  const store = openCartStore(tab.url);
  if (store) void scanOpenCart(tab, store).catch(() => {});
});
const rebuiltNotice = "Cartfolio was rebuilt. Reload it on chrome://extensions to use the new version.";
/**
 * A local pilot is loaded unpacked from extension-dist, and Chrome keeps running the old code after a
 * rebuild until someone reloads it on chrome://extensions. Unpacked files are read from disk, so a
 * rebuilt manifest shows up here, and the popup says that a reload is needed.
 */
async function noticeRebuild() {
  if (!__LOCAL_PILOT__) return;
  const response = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" });
  const { version } = await response.json() as { version?: string };
  if (version && version !== chrome.runtime.getManifest().version) await write(state => { state.notice = rebuiltNotice; });
}
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name !== "cartfolio-sync") return;
  void noticeRebuild().catch(() => {});
  void sync();
  void read().then(({ stores }) => new Set<CartStore>([...readerStores, ...stores.map(entry => entry.store)])).then(all => {
    for (const store of all) void cartReader(store).then(reader => {
      if (reader && reader.expires <= Date.now()) return closeReader(store, reader.tabId);
    }).catch(() => {});
  }).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => { void boot(); });
chrome.runtime.onInstalled.addListener(() => { void boot(); });
if (__LOCAL_PILOT__) chrome.commands.onCommand.addListener(command => {
  if (command !== "enable-amazon-india") return;
  const amazonStores = ["amazon", "amazon-us"] as const;
  void chrome.permissions.request({ origins: amazonStores.flatMap(patterns) }).then(async allowed => {
    if (allowed) for (const store of amazonStores) await consent(store, true);
  }).catch(error => write(state => { state.notice = (error as Error).message; }));
});
