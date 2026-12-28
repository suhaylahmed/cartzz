import {
  cartContents, cartStore, type CartStore, cartUrl, deliveryProductIdentity, usesAmazonCart, isAthleticStore, isMarketplaceStore, isWebStore, type Delivery, type Item, itemSchema as item, observationSchema, productIdentity, productImageUrl, productUrl, storeTimeZone, storeIds, type Observation,
  type StoreId
} from "../lib/cart";
import { catalogEntry, catalogStoreId, cleanStoreName, defaultWebStores, recipeSchema, regionalRetailers, retailerRegions, webDomain,
  type Recipe, type RegionalRetailer, type WebStoreId } from "../lib/web-stores";
import { bundledRecipe } from "./recipes";
import {
  apiUrl, cartReaderStore, demo, discoveryOrigin, frameCartPatterns, isReaderStore, origin, patterns, readerStores, type ReaderStore,
  storeFor, webCartPage, webStore
} from "./config";

declare const __LOCAL_PILOT__: boolean;
type StoreState = { store: CartStore; available: boolean; enabled: boolean; revision: number; baseline?: boolean; attention?: boolean;
  /** Products in this store's cart, by `deliveryProductIdentity`. */
  products?: string[] };
type DeviceState = { carts: StoreState[]; defaultsPending?: boolean; webAvailable?: boolean; sequence?: number };
type Pairing = { id: string; code: string; token: string; expiresAt: string };
type Saved = {
  token?: string; pairing?: Pairing; stores: StoreState[]; pause: CartStore[];
  queue: Observation[]; sequence: number; checkedAt: number; notice?: string;
  webAvailable?: boolean;
  discoveryOff?: boolean;
  discoveryDismissed?: Record<string, number>;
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
const offlineNotice = "Sync is offline. Cartzz will retry saved changes.";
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
  existingBag?: true; cartLink?: string; confirmedTabId?: number; sourceTabId?: number;
};
type CartReader = { tabId: number; request: RefreshRequest; expires: number; target?: string; startedAt?: number };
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
const recentCartTabs = new Map<number, { id: number; store: ReaderStore; expires: number }>();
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

async function rescanCartTab(tabId: number, store: ReaderStore) {
  const rescan = () => chrome.tabs.sendMessage(tabId, { type: "rescan", store }, { frameId: 0 })
    .catch(() => undefined);
  // Another content script can receive the message without answering it.
  // Only a reply from the cart reader confirms that the reader is attached.
  if ((await rescan())?.ok === true) return;
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] }).catch(() => {});
  await rescan();
}

async function scanOpenCart(tab: chrome.tabs.Tab, store: ReaderStore) {
  if (demo || tab.id === undefined || tab.incognito || tab.discarded) return;
  const id = tab.id;
  if (tab.active) recentCartTabs.set(tab.windowId, { id, store, expires: Date.now() + intentWindow });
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
    await rescanCartTab(id, store);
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

function matchesReader(store: ReaderStore, url: string | undefined, reader: CartReader) {
  if (!url) return false;
  if (cartReaderStore(url) === store) return true;
  if (!reader.target || storeFor(url) !== store) return false;
  const page = new URL(url);
  const target = new URL(reader.target);
  return page.origin === target.origin && page.pathname === target.pathname && (!target.hash || page.hash === target.hash);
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
  if (tab && !tab.active && (!tab.url || tab.url === "about:blank" || matchesReader(store, tab.url, reader) || waitingForAccess)) {
    await chrome.tabs.remove(tabId).catch(() => {});
  }
  const { request } = reader;
  // A retailer can briefly return the previous cart after its add control completes.
  const state = readers[store];
  if (retry && !state.request && request.retries && (total === undefined || (usesAmazonCart(store)
      ? request.minimumUnits === undefined && (request.previousUnits === null || total <= request.previousUnits)
      : request.minimumUnits === undefined || total < request.minimumUnits))) {
    state.request = { ...request, retries: request.retries - 1 };
  }
  if (retry && total === undefined && !state.request && !request.retries && reader.startedAt) {
    const capturedAt = new Date().toISOString();
    const queued = await write(saved => {
      const config = saved.stores.find(entry => entry.store === store && entry.enabled && entry.available);
      if (!saved.token || !config || saved.pause.includes(store) || saved.queue.length >= 25) return false;
      saved.queue.push({ kind: "attention", id: crypto.randomUUID(), store, sequence: ++saved.sequence,
        revision: config.revision, documentStartedAt: reader.startedAt!, capturedAt });
      return true;
    });
    if (queued) void sync(false);
  }
  if (state.request) scheduleCartRefresh(store, retryDelay(store, state.request));
}

async function scanCartReader(store: ReaderStore, tabId: number) {
  const reader = await cartReader(store);
  if (reader?.tabId !== tabId || reader.expires <= Date.now() || !await canRun(store)) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return;
  if (matchesReader(store, tab.url, reader)) await rescanCartTab(tabId, store);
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
    const target = request.cartLink ?? await readerCartUrl(store);
    if (!target) { if (state.request === request) state.request = undefined; return; }
    const tab = await chrome.tabs.create({ url: "about:blank", active: false, windowId: request.windowId });
    if (state.request === request) state.request = undefined;
    if (tab.id === undefined) return;
    const id = tab.id;
    const slowReader = store === "flipkart" || store === "culture-circle" || isAthleticStore(store) ||
      isMarketplaceStore(store) || isWebStore(store);
    // A hidden tab can fail to render a cart at all. Retry promptly and give the final
    // attempt the full timeout for large carts that genuinely take longer to render.
    let lifetime = slowReader ? 20000 : 12000;
    if (slowReader && request.retries > 0) lifetime = store === "flipkart" ? 4500 : 5500;
    const startedAt = Date.now();
    await chrome.storage.session.set({ [store + "Reader"]: { tabId: id, request, target, startedAt, expires: startedAt + lifetime } satisfies CartReader });
    setTimeout(() => void closeReader(store, id).catch(() => {}), lifetime);
    // The reader is recorded before the cart loads, so its first read already counts.
    // A browser short of memory unloads hidden tabs, and nothing would ever be read from this one.
    await chrome.tabs.update(id, { url: target, autoDiscardable: false }).catch(() => closeReader(store, id));
    void scanCartReader(store, id).catch(() => {});
  } finally { state.opening = false; }
}

/**
 * The page a background reader opens. A web store uses the cart page last read in this profile, then its
 * recipe's or catalog's cart. With none known, Cartzz waits for the shopper to open the cart once.
 */
async function readerCartUrl(store: ReaderStore) {
  if (!isWebStore(store)) return cartUrl(store);
  const { cartPages } = await read();
  const seen = cartPages?.[store];
  if (seen && storeFor(seen) === store && (!catalogEntry(store)?.cart.includes("#") || webCartPage(store, new URL(seen)))) return seen;
  const recipe = await webRecipe(store);
  const domain = webDomain(store);
  const catalog = catalogEntry(store);
  if (recipe?.cartUrl) {
    const target = new URL(recipe.cartUrl, "https://" + (catalog?.hosts[0] ?? "www." + domain));
    if (storeFor(target.href) === store) return target.origin + target.pathname;
  }
  return catalog?.cart ?? null;
}

const recipeFreshness = 6 * 3600_000;
/** The Web Store build uses bundled recipes. Local pilots can also learn recipes from the server. */
async function webRecipe(store: WebStoreId, refresh = false): Promise<Recipe | null> {
  const bundled = bundledRecipe(store);
  if (bundled) return bundled;
  if (__LOCAL_PILOT__) {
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
  return null;
}

async function importExistingBag(store: CartStore, delay = confirmedDelay) {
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
  scheduleCartRefresh(store, delay);
}

async function syncPreviouslyReadCarts() {
  if (demo) return;
  const state = await read();
  const stores = state.stores.filter(entry => entry.enabled && entry.available && !state.pause.includes(entry.store) &&
    (entry.attention || entry.baseline));
  await Promise.all(stores.map(async ({ store }, index) => {
    if (await canRun(store)) await importExistingBag(store, confirmedDelay + index * 1300);
  }));
}

function observedCartLink(store: WebStoreId, value: unknown) {
  if (typeof value !== "string" || value.length > 1000 || storeFor(value) !== store) return undefined;
  const candidate = new URL(value);
  if (!webCartPage(store, candidate) || /(?:^|\/)(?:add|update|edit|delete|remove|clear|empty)(?:\/|$)/i.test(candidate.pathname)) return undefined;
  // A configured hash cart has already matched webCartPage. Other fragments are unnecessary.
  const cart = catalogEntry(store)?.cart;
  const hash = cart && new URL(cart).hash === candidate.hash ? candidate.hash : "";
  return candidate.origin + candidate.pathname + hash;
}

async function requestCartRefresh({ previousUnits, key, minimumUnits, confirmed, preview, noReader, cartLink, edited }: Record<string, unknown>,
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
  const link = isWebStore(store) ? observedCartLink(store, cartLink) : undefined;
  // An edit in a store's side cart can also be a removal, so the next reading is accepted whatever it shows. An add
  // that is still being checked keeps its own rules.
  if (edited === true) {
    readers[store].request ??= { windowId: sender.tab.windowId, key: null, previousUnits: null, retries: 2, existingBag: true, cartLink: link };
    scheduleCartRefresh(store, confirmedDelay);
    return { ok: true };
  }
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
    cartLink: link ?? pending?.cartLink,
    confirmedTabId: acknowledged ? sender.tab.id : pending?.confirmedTabId,
    sourceTabId: sender.tab.id,
  };
  if (sender.tab.id !== undefined && !acknowledged) rememberPreview(store, sender.tab.id, preview);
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
  if (!parsed.success) { previews.delete(tabId); return; }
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

type SeenEstimate = Delivery & { sent?: boolean; expires?: number };
const estimatesKey = "productEstimates";
const addEstimateKey = (store: CartStore, tab: number, product: string) => `add|${store}|${tab}|${product}`;
let estimateWrites: Promise<unknown> = Promise.resolve();
/** Delivery dates seen on product pages, kept only for this browser session and never uploaded unless the product is in a cart. */
async function seenEstimates() {
  const values = await chrome.storage.session.get(estimatesKey).catch(() => ({} as Record<string, unknown>));
  return (values[estimatesKey] ?? {}) as Record<string, SeenEstimate>;
}

function changeEstimates(change: (seen: Record<string, SeenEstimate>) => void) {
  const task = estimateWrites.catch(() => {}).then(async () => {
    const seen = await seenEstimates();
    change(seen);
    // The newest entries are last.
    await chrome.storage.session.set({ [estimatesKey]: Object.fromEntries(Object.entries(seen).slice(-300)) });
  });
  estimateWrites = task;
  return task;
}

const storeDay = (store: CartStore) => new Intl.DateTimeFormat("en-CA", { timeZone: storeTimeZone(store), year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** Remembers a product page's delivery date, and adds it to the cart straight away when the product is already there. */
async function receiveEstimate(message: Record<string, unknown>, sender: chrome.runtime.MessageSender) {
  const store = sender.url && storeFor(sender.url);
  const tabId = sender.tab?.id;
  if (!store || demo || sender.frameId !== 0 || tabId === undefined || sender.tab?.incognito || !await canRun(store)) return { ok: false };
  const product = typeof message.url === "string" ? deliveryProductIdentity(message.url, store) : null;
  const parsed = item.shape.delivery.safeParse(message.delivery);
  if (!product || !parsed.success || !parsed.data || parsed.data.to < storeDay(store)) return { ok: false };
  const delivery = parsed.data;
  const key = store + "|" + product;
  const saved = await read();
  const config = saved.stores.find(entry => entry.store === store);
  if (!saved.token || !config?.enabled || !config.available || saved.pause.includes(store)) return { ok: false };
  const known = (await seenEstimates())[key];
  const unchanged = known?.from === delivery.from && known.to === delivery.to;
  if (!unchanged || message.adding === true) await changeEstimates(seen => {
    if (!unchanged) { delete seen[key]; seen[key] = delivery; }
    if (message.adding === true) {
      const clickKey = addEstimateKey(store, tabId, product);
      delete seen[clickKey];
      seen[clickKey] = { ...delivery, expires: Date.now() + intentWindow };
    }
  });
  if (unchanged && known.sent) return { ok: true };
  const queued = await write(state => {
    const config = state.stores.find(entry => entry.store === store);
    if (!state.token || !config?.enabled || !config.available || state.pause.includes(store) || state.queue.length >= 25 ||
        !config.products?.includes(product)) return false;
    const now = Date.now();
    const observation = observationSchema.safeParse({ kind: "delivery", product, delivery, id: crypto.randomUUID(), store,
      sequence: state.sequence + 1, revision: config.revision, documentStartedAt: now, capturedAt: new Date(now).toISOString() });
    if (!observation.success) return false;
    state.sequence++;
    state.queue.push(observation.data);
    return true;
  });
  if (queued) {
    await changeEstimates(seen => { if (seen[key]) seen[key].sent = true; });
    void sync(false);
  }
  return { ok: true };
}

/** Gives cart lines without a date the one seen on their product page. A date the cart prints is left alone. */
function addEstimates(observation: Observation, seen: Record<string, SeenEstimate>) {
  const today = storeDay(observation.store);
  const lines = observation.kind === "snapshot" ? [...observation.items, ...observation.saved ?? []]
    : "item" in observation && observation.kind !== "wishlist" ? [observation.item] : [];
  const products = lines.map(line => deliveryProductIdentity(line.url, observation.store, line.variant));
  for (const [index, line] of lines.entries()) {
    const product = products[index];
    if (line.delivery || !product || products.indexOf(product) !== products.lastIndexOf(product)) continue;
    const estimate = seen[observation.store + "|" + product];
    if (estimate && estimate.to >= today) {
      line.delivery = { from: estimate.from, to: estimate.to };
      line.deliveryEstimated = true;
    }
  }
  return products.filter(product => product !== null);
}

/** Some stores omit the selected option from the URL. Bind that estimate only to the new cart line from its add. */
function addClickedEstimates(observation: Observation, seen: Record<string, SeenEstimate>, previous: string | undefined,
  source: number | undefined) {
  if (observation.kind !== "snapshot" || previous === undefined || source === undefined) return;
  const oldKeys = new Set((JSON.parse(previous) as [string, number][]).map(([key]) => key));
  const newLines = observation.items.filter(line => !oldKeys.has(line.key));
  const products = newLines.map(line => deliveryProductIdentity(line.url, observation.store));
  const today = storeDay(observation.store);
  for (const [index, line] of newLines.entries()) {
    const product = products[index];
    if (line.delivery || !product || products.indexOf(product) !== products.lastIndexOf(product)) continue;
    const estimate = seen[addEstimateKey(observation.store, source, product)];
    if (estimate?.expires && estimate.expires > Date.now() && estimate.to >= today) {
      line.delivery = { from: estimate.from, to: estimate.to };
      line.deliveryEstimated = true;
    }
  }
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
  // The server lists newer storefronts only for a version that knows them.
  const headers: Record<string, string> = { "X-Cartzz-Version": chrome.runtime.getManifest().version };
  if (token) headers.Authorization = "Bearer " + token;
  if (payload) headers["Content-Type"] = "application/json";
  const response = await fetch(apiUrl(path), {
    ...(payload ? { method: "POST", body: JSON.stringify(payload) } : {}),
    credentials: "omit", headers, cache: "no-store", signal: AbortSignal.timeout(10000)
  });
  const data = await response.json();
  if (!response.ok) throw new ApiError(response.status, data.error || "Cartzz is unavailable.");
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
const discoveryScriptId = "cartfolio-store-discovery";
const discoveryAccess = () => !demo && chrome.permissions.contains({ origins: [discoveryOrigin] });
async function canRun(store: CartStore) {
  return demo || chrome.permissions.contains({ origins: patterns(store) });
}

function syncScripts(rebind = false) {
  const task = registration.catch(() => {}).then(async () => {
    const state = await read();
    const desired: CartStore[] = [];
    if (state.token && Date.now() - state.checkedAt < 86400000) {
      const enabled = state.stores.filter(config => config.enabled && config.available && !state.pause.includes(config.store));
      const grants = await Promise.all(enabled.map(config => canRun(config.store)));
      for (const [index, config] of enabled.entries()) if (grants[index]) desired.push(config.store);
    }
    const existing = await chrome.scripting.getRegisteredContentScripts();
    const hadDiscovery = existing.some(script => script.id === discoveryScriptId);
    const wantDiscovery = !!state.token && !!state.webAvailable && !state.discoveryOff && await discoveryAccess();
    if (hadDiscovery && !wantDiscovery) await chrome.scripting.unregisterContentScripts({ ids: [discoveryScriptId] });
    if (wantDiscovery && !hadDiscovery) {
      await chrome.scripting.registerContentScripts([{ id: discoveryScriptId, matches: [discoveryOrigin],
        js: ["store-discovery.js"], runAt: "document_idle", allFrames: false, persistAcrossSessions: true }]);
    }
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
    const frameMatches = demo ? [] : [...new Set(desired.flatMap(frameCartPatterns))];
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
    if (remove.length || add.length || (rebind && desired.length) || hadDiscovery !== wantDiscovery || (wantDiscovery && rebind)) {
      const tabs = await chrome.tabs.query({});
      const bind = new Set(rebind ? desired : add);
      await Promise.all(tabs.map(async ({ id, url, active, incognito, discarded }) => {
        if (id === undefined || incognito || discarded) return;
        if (hadDiscovery && !wantDiscovery) {
          await chrome.tabs.sendMessage(id, { type: "store-discovery-stop" }, { frameId: 0 }).catch(() => {});
        }
        const store = url && storeFor(url);
        if (!store) return;
        if (remove.includes(scriptId(store))) {
          await chrome.tabs.sendMessage(id, { type: "suspend", store }, { frameId: 0 }).catch(() => {});
        }
        if (bind.has(store)) {
          await chrome.scripting.executeScript({ target: { tabId: id }, files: ["content.js"] }).catch(() => {});
          await chrome.tabs.sendMessage(id, { type: "resume", store }, { frameId: 0 }).catch(() => {});
        }
        if (active && wantDiscovery && (!hadDiscovery || rebind) && isWebStore(store) && !defaultWebStores.includes(store)) {
          await chrome.scripting.executeScript({ target: { tabId: id }, files: ["store-discovery.js"] }).catch(() => {});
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
    delete state.webAvailable;
    delete state.discoveryDismissed;
    state.stores = []; state.queue = []; state.pause = []; state.sequence = 0; state.checkedAt = 0;
    state.notice = "Chrome was disconnected. Pair again to resume.";
  });
  await chrome.storage.session.remove(estimatesKey).catch(() => {});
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
      let settings = await api<DeviceState>("state", token);
      if (settings.defaultsPending) {
        settings = await api<DeviceState>("defaults", token, {});
        changed = true;
      }
      const { carts, webAvailable, sequence = 0 } = settings;
      await write(state => {
        if (state.token !== token && state.pairing?.token !== token) return;
        if (state.pairing?.token === token) { delete state.pairing; delete state.discoveryDismissed; state.sequence = 0; }
        // The browser can restore an older copy of this storage after a crash or a full disk. The server ignores numbers
        // it has already passed, so new changes continue from its last one.
        state.sequence = Math.max(state.sequence, sequence);
        state.token = token;
        state.webAvailable = webAvailable;
        state.checkedAt = Date.now();
        // A cart still waiting to upload is newer than the server's list of its products.
        const waiting = new Map(state.stores.filter(entry => state.queue.some(queued => queued.store === entry.store)).map(entry => [entry.store, entry.products]));
        state.stores = carts.map(cart => waiting.has(cart.store) ? { ...cart, products: waiting.get(cart.store) } : cart);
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
          if (result.status === "applied" || result.status === "attention") notifyDashboards();
          if (observation.kind === "delivery" && (result.status === "duplicate" || result.status === "paused")) {
            const key = observation.store + "|" + observation.product;
            await changeEstimates(seen => { delete seen[key]?.sent; });
          }
          // The server rejects a write for a paused store or an older consent revision.
          if (result.status === "paused") refreshState = true;
          await write(state => {
            if (state.token !== token) return;
            const current = state.stores.find(entry => entry.store === observation.store && entry.revision === observation.revision);
            if (current && result.status === "applied" && observation.kind === "snapshot") {
              current.baseline = true;
              current.attention = false;
            } else if (current && result.status === "attention") current.attention = true;
            if (result.status === "attention") {
              state.notice = "Open or reload the store’s cart to confirm its items.";
            } else if (result.status === "applied" && (observation.kind === "snapshot" || state.notice === offlineNotice)) {
              delete state.notice;
            }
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
  // The content script sends this for a trusted cart interaction. The tab can lose focus before the message arrives.
  if (!store || sender.frameId !== 0 || tabId === undefined || sender.tab?.incognito ||
      (sender.documentLifecycle && sender.documentLifecycle !== "active")) return { ok: false };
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
  void importExistingBag(store).catch(() => {});
}

async function retailerConsent(retailer: RegionalRetailer, enabled: boolean) {
  await synchronization?.catch(() => {});
  const { token, stores } = await read();
  if (!token) throw new Error("Pair Chrome first.");
  const regionIds = new Set<CartStore>(retailerRegions(retailer).map(catalogStoreId));
  const available = stores.filter(entry => entry.available && regionIds.has(entry.store));
  if (enabled && !(await Promise.all(available.map(entry => canRun(entry.store)))).every(Boolean)) {
    throw new Error("Allow Chrome site access to turn on this retailer.");
  }
  const result = await api<DeviceState>("retailer-consent", token, { retailer, enabled });
  await write(state => {
    if (state.token !== token) return;
    const updated = new Map(result.carts.filter(entry => regionIds.has(entry.store)).map(entry => [entry.store, entry]));
    state.stores = [...state.stores.filter(entry => !regionIds.has(entry.store)), ...updated.values()];
    state.pause = state.pause.filter(store => !regionIds.has(store));
    state.queue = state.queue.filter(entry => !regionIds.has(entry.store) ||
      (enabled && updated.get(entry.store)?.revision === entry.revision));
  });
  await syncScripts();
  if (enabled) void recoverOpenCarts(undefined, true).catch(() => {});
  notifyDashboards();
}

async function trackDiscoveredStore(message: Record<string, unknown>, sender: chrome.runtime.MessageSender) {
  const store = sender.url && webStore(sender.url);
  if (!store || defaultWebStores.includes(store) || sender.frameId !== 0 || !sender.tab?.active ||
      sender.tab.incognito || !await discoveryAccess()) return { ok: false };
  const eligible = (state: Saved) => !!state.token && !!state.webAvailable && !state.discoveryOff && !state.pause.includes(store) &&
    !state.stores.some(entry => entry.store === store) && (state.discoveryDismissed?.[store] ?? 0) <= Date.now();
  if (message.type === "store-discovery-check") {
    if (!eligible(await read())) return { ok: false };
    const domain = webDomain(store);
    return { ok: true, store, domain, name: catalogEntry(store)?.name ?? cleanStoreName(message.name, domain) };
  }
  if (message.store !== store) return { ok: false };
  if (message.type === "store-discovery-dismiss") {
    return write(state => {
      if (!eligible(state)) return { ok: false };
      const now = Date.now();
      const recent = Object.entries(state.discoveryDismissed ?? {}).filter(([, expiry]) => expiry > now).slice(-199);
      state.discoveryDismissed = { ...Object.fromEntries(recent), [store]: now + 30 * 86400000 };
      return { ok: true };
    });
  }
  if (!eligible(await read())) return { ok: false };
  if (message.type === "store-discovery-accept") {
    await consent(store, true, typeof message.name === "string" ? message.name : undefined);
  }
  return { ok: true };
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
  const readerStore = !demo ? store : undefined;
  const reader = readerStore ? await cartReader(readerStore) : undefined;
  const owned = reader?.tabId === tabId && reader.expires > Date.now() && matchesReader(store, sender.url, reader);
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
  const amazon = usesAmazonCart(store);
  const lastCart = store === "flipkart" || compareContents ? await lastStoreCart(store) : undefined;
  await estimateWrites.catch(() => {});
  const estimates = await seenEstimates();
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
    if (owned && amazon && !reader.request.existingBag && observation.data.kind === "snapshot") {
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
    if ((owned || (sampled && !tab.active && !intended)) && (store === "culture-circle" || isMarketplaceStore(store) || isWebStore(store))
        && observation.data.kind === "snapshot" && !observation.data.items.length
        && !partialSettled(tabId, "[]")) return false;
    if (owned && readerStore && !amazon && !reader.request.existingBag && observation.data.kind === "snapshot") {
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
      const unchanged = retrying && (compareContents || readerStore === "flipkart") && (lastCart !== undefined ? !changed :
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
    if (observation.data.kind === "snapshot" && isWebStore(store) && !amazon && !config.baseline) {
      const source = owned ? reader.request.confirmedTabId : tabId;
      const preview = source === undefined ? undefined : previews.get(source);
      const product = preview?.store === store && preview.announced && preview.expires > Date.now()
        ? productIdentity(preview.item.url, store) : null;
      const matching = product ? observation.data.items.filter(item => productIdentity(item.url, store) === product) : [];
      observation.data.confirmedAddedKey = matching.length === 1 ? matching[0].key : undefined;
    }
    const products = addEstimates(observation.data, estimates);
    const estimateSource = owned ? reader.request.confirmedTabId ?? reader.request.sourceTabId : intended ? tabId : undefined;
    addClickedEstimates(observation.data, estimates, lastCart, estimateSource);
    if (observation.data.kind === "snapshot") config.products = [...new Set(products)];
    else if (products.length) config.products = [...new Set([...config.products ?? [], ...products])];
    state.sequence++;
    state.queue.push(observation.data);
    return observation.data;
  });
  if (ok) {
    void sync(false);
    if ((store === "flipkart" || compareContents) && ok.kind === "snapshot") {
      await chrome.storage.session.set({ [store + "Cart"]: cartContents(ok.items) }).catch(() => {});
    }
    // Remember where a web store's cart lives so later adds can re-read it in a background tab.
    if (isWebStore(store) && ok.kind === "snapshot" && sender.url && (owned || cartReaderStore(sender.url) === store)) {
      const cartPage = observedCartLink(store, sender.url);
      if (cartPage) await write(state => {
        if (state.cartPages?.[store] !== cartPage) state.cartPages = { ...state.cartPages, [store]: cartPage };
      });
    }
    if (owned && readerStore && ok.kind === "snapshot") {
      // Flipkart already retries unchanged snapshots above. Once its cart changes, a spare read can
      // run after the next click and compete with that click's reader.
      const retry = !compareContents && !settledShort && (readerStore !== "flipkart" || lastCart === undefined);
      await closeReader(readerStore, tabId, ok.items.reduce((total, item) => total + item.quantity, 0),
        retry);
    }
  }
  if (retryReader && readerStore && (readerStore === "myntra" || amazon || !rejected || partialSettled(tabId, rejected))) {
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
  if (message.type === "sync-carts") {
    await sync();
    await syncScripts(true);
    await recoverOpenCarts(undefined, true);
    await syncPreviouslyReadCarts();
  }
  if (message.type === "pair") await newPairing();
  if (message.type === "consent") {
    await consent(cartStore.parse(message.store), message.enabled === true, typeof message.name === "string" ? message.name : undefined);
  }
  if (message.type === "retailer-consent") {
    const retailer = regionalRetailers.find(brand => brand === message.retailer);
    if (!retailer || typeof message.enabled !== "boolean") throw new Error("Select a retailer and tracking setting.");
    await retailerConsent(retailer, message.enabled);
  }
  if (message.type === "discovery-setting") {
    await write(state => { state.discoveryOff = message.enabled !== true; });
    await syncScripts(true);
  }
  if (message.type === "openPairing") {
    const { pairing } = await read();
    if (pairing) await chrome.tabs.create({ url: origin + "/pair/" + pairing.id });
  }
  const state = await read();
  return {
    paired: !!state.token, discoveryEnabled: !state.discoveryOff && await discoveryAccess(), webAvailable: !!state.webAvailable,
    stores: await Promise.all(state.stores.map(async item => ({
      ...item, enabled: item.enabled && !state.pause.includes(item.store) && await canRun(item.store)
    }))),
    queued: state.queue.length, notice: state.notice, pairing: state.pairing ? { code: state.pairing.code } : null
  };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message !== "object") return;
  const fromPopup = sender.url === chrome.runtime.getURL("popup.html");
  const readerStore = sender.frameId === 0 && sender.url ? storeFor(sender.url) : undefined;
  const response = message.type === "reading" ? receiveReading(message, sender)
    : ["store-discovery-check", "store-discovery-accept", "store-discovery-dismiss"].includes(message.type)
      ? trackDiscoveredStore(message, sender)
    : message.type === "capture-ready" && isWebStore(readerStore) ? read().then(async state => ({
      ok: !!state.token && !state.pause.includes(readerStore) && state.stores.some(entry => entry.store === readerStore && entry.enabled && entry.available) && await canRun(readerStore)
    }))
    : message.type === "cart-refresh" ? requestCartRefresh(message, sender)
    : message.type === "product-estimate" ? receiveEstimate(message, sender)
    : message.type === "cart-intent" ? Promise.resolve(recordIntent(sender))
    : __LOCAL_PILOT__ && message.type === "web-recipe" ? recipeFor(sender, message.refresh === true)
    : __LOCAL_PILOT__ && message.type === "learn-recipe" ? learnRecipe(message, sender)
    : __LOCAL_PILOT__ && message.type === "recipe-result" ? recipeResult(message, sender)
    : message.type === "cart-reader" && readerStore
      ? cartReader(readerStore).then(reader => {
        const openScan = sender.tab?.id === undefined ? undefined : openScans.get(sender.tab.id);
        return { expires: Math.max(reader && reader.tabId === sender.tab?.id && matchesReader(readerStore, sender.url, reader) ? reader.expires : 0,
          openScan?.store === readerStore ? openScan.expires : 0) };
      })
      : fromPopup ? popup(message) : null;
  if (!response) return;
  void response.then(reply, error => reply({ error: error instanceof Error ? error.message : "Cartzz is unavailable." }));
  return true;
});
chrome.permissions.onAdded.addListener(() => void syncScripts().catch(() => {}));
chrome.permissions.onRemoved.addListener(() => void syncScripts().catch(() => {}));
async function boot() {
  if (!await chrome.alarms.get("cartfolio-sync")) await chrome.alarms.create("cartfolio-sync", { periodInMinutes: 1 });
  await syncScripts(true);
  await sync();
  await recoverOpenCarts(undefined, true);
}

chrome.tabs.onActivated.addListener(({ tabId }) => {
  void chrome.tabs.get(tabId).then(async tab => {
    const store = openCartStore(tab.url, true);
    if (store) { await scanOpenCart(tab, store); return; }
    // When the shopper jumps back to Cartzz, finish sampling the cart they were just looking at.
    if (!tab.url || new URL(tab.url).origin !== origin) return;
    const recent = recentCartTabs.get(tab.windowId);
    recentCartTabs.delete(tab.windowId);
    if (!recent || recent.expires < Date.now()) return;
    const previous = await chrome.tabs.get(recent.id).catch(() => null);
    if (previous && openCartStore(previous.url, true) === recent.store) await scanOpenCart(previous, recent.store);
  }).catch(() => {});
});
chrome.windows.onRemoved.addListener(windowId => { recentCartTabs.delete(windowId); });
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (change.url && tab.id !== undefined && isWebStore(storeFor(change.url))) {
    const store = storeFor(change.url);
    void read().then(state => {
      if (state.stores.some(entry => entry.store === store && entry.enabled && entry.available) && store && !state.pause.includes(store)) {
        return chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: ["content.js"] });
      }
    }).catch(() => {});
  }
  if (change.status !== "complete") return;
  const store = openCartStore(tab.url);
  if (store) void scanOpenCart(tab, store).catch(() => {});
});
/**
 * A local pilot is loaded unpacked from extension-dist, and Chrome keeps running the old code after a rebuild until the
 * extension is reloaded. Unpacked files are read from disk, so a rebuilt manifest shows up here. Carts, pairing and
 * waiting uploads are in local storage and survive the reload. A cart being read in the background finishes first.
 */
async function loadRebuild(reading: boolean) {
  if (!__LOCAL_PILOT__ || reading) return;
  const response = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" });
  const { version } = await response.json() as { version?: string };
  if (version && version !== chrome.runtime.getManifest().version) chrome.runtime.reload();
}
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name !== "cartfolio-sync") return;
  void sync();
  void read().then(async ({ stores }) => {
    const all = [...new Set<CartStore>([...readerStores, ...stores.map(entry => entry.store)])];
    const reading = await Promise.all(all.map(async store => {
      const reader = await cartReader(store).catch(() => undefined);
      if (!reader) return false;
      if (reader.expires > Date.now()) return true;
      await closeReader(store, reader.tabId).catch(() => {});
      return false;
    }));
    await loadRebuild(reading.includes(true));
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
