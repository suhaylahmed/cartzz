"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, Check, ChevronRight, CircleAlert, History as HistoryIcon,
  Bookmark, LayoutGrid, Link2, Minus, Monitor, Plus, Settings, ShoppingBag, Trash2, UserRound, X } from "lucide-react";
import { type Cart, coreStoreIds, type History, type Item, flipkartProductSearch, groupCarts, priceCurrency as currencySchema, productImageUrl, productUrl, retailerName, retailerProductUrl, storeBrand, storeIds, isWebStore, type CartStore } from "@/lib/cart";
import { deliveryLabel } from "@/lib/delivery";
import { AnimatedNumber } from "@/components/ui/number-flow";
import { TextShimmer } from "./agent-status";
import { Brand } from "./brand";
import { CartWorkspace, ProductThumbnail, StoreMark, timestamp } from "./cart-workspace";
import { AdminLogin } from "./admin-login";
import { GoogleButton } from "./google-button";
import { Landing } from "./landing";
import { Overview } from "./overview";
import type { SavedList } from "@/lib/saved";
import { SavedListView } from "./saved-lists";

type DashboardData = { carts: Cart[]; saved: SavedList[]; device: { pairedAt: string } | null; email: string | null; demo: boolean };
type HistoryPage = { entries: History[]; next: string | null };
type View = "carts" | "history" | "settings" | "saved";
type Confirmation = "disconnect" | "delete";
const historyDay = new Intl.DateTimeFormat("en-IN", { dateStyle: "full", timeZone: "Asia/Kolkata" });
const historyTime = new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: "Asia/Kolkata" });
const eventType = {
  added: { label: "Added", Icon: Plus },
  removed: { label: "Removed", Icon: Minus },
  quantity: { label: "Quantity changed", Icon: ShoppingBag }
};

class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const unavailable = "Cartfolio is temporarily unavailable. Try again.";

async function api<T>(path: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/" + path, body ? {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    } : { cache: "no-store" });
  } catch { throw new RequestError(0, "Can’t reach Cartfolio. Check your connection."); }
  // A gateway or proxy error page is not JSON. Report it as an outage rather than a parse error.
  const data = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !data) throw new RequestError(response.status, data?.error || unavailable);
  return data;
}

// Polling is only a fallback: the paired extension signals open dashboards as soon as a cart change is saved.
const pollInterval = 5000;

/**
 * An add the retailer confirmed, announced by the extension before its cart read is saved. It is shown
 * until the store's next sync lands (or the item appears), and for no longer than `addingLimit`.
 */
export type Adding = { id: number; store: CartStore; item: Item | null; at: number; syncedAt: string | null; units: number };
const addingLimit = 25_000;
let addingId = 0;
const units = (cart?: Cart) => cart?.items.reduce((total, item) => total + item.quantity, 0) ?? 0;

/** Reads an announcement from the extension. It is display-only, so anything unexpected is dropped. */
function announcedItem(store: CartStore, value: unknown): Item | null {
  if (!value || typeof value !== "object") return null;
  const { key, name, pricePaise, priceCurrency, url, imageUrl } = value as Record<string, unknown>;
  if (typeof key !== "string" || !/^[a-z0-9._:-]{1,180}$/i.test(key) || typeof name !== "string" || !name.trim()) return null;
  return {
    key, name: name.trim().slice(0, 220), variant: null, quantity: 1, delivery: null,
    pricePaise: typeof pricePaise === "number" && Number.isSafeInteger(pricePaise) && pricePaise >= 0 ? pricePaise : null,
    priceCurrency: currencySchema.safeParse(priceCurrency).data,
    url: typeof url === "string" ? productUrl(url, store) : null,
    imageUrl: typeof imageUrl === "string" ? productImageUrl(imageUrl, store) : null,
  };
}

/** Whether the store has synced since the announcement, or the announced item is already listed. */
function settled(entry: Adding, carts: Cart[]) {
  const cart = carts.find(cart => cart.store === entry.store);
  if (!cart) return true;
  const synced = cart.syncedAt !== entry.syncedAt;
  if (!entry.item) return synced;
  return cart.items.some(item => item.key === entry.item!.key) || (synced && units(cart) > entry.units);
}

function WelcomePreview({ pairing }: { pairing: boolean }) {
  return <section className="welcome-preview" aria-labelledby="preview-title">
    <div className="preview-heading">
      <span className="preview-icon"><ShoppingBag size={27} strokeWidth={1.6} /></span>
      <h2 id="preview-title">{pairing ? "After you pair Chrome" : "Keep your carts in sight"}</h2>
      <p>See your products, last observed prices, and delivery estimates together.</p>
    </div>
    <ul className="preview-retailers" aria-label="Cartfolio retailers">{coreStoreIds.map(store =>
      <li key={store}><StoreMark store={store} /><span>{retailerName(store)}</span></li>)}</ul>
    <div className="preview-sync"><Monitor size={20} /><span>Choose which stores to sync in the Chrome extension.</span></div>
  </section>;
}

function HistoryTimeline({ history, failed, carts }: { history: HistoryPage | null; failed: boolean; carts: Cart[] }) {
  if (!history) return <p className="empty-state compact" role="status">{failed ? "History unavailable." : "Loading history…"}</p>;
  if (!history.entries.length) return <div className="empty-state cart-empty">
    <HistoryIcon size={32} strokeWidth={1.5} /><h2>No cart changes yet</h2>
    <p>Additions, removals, and quantity changes appear here as Cartfolio observes them.</p>
  </div>;
  const days = new Map<string, History[]>();
  const knownLinks = new Map<string, string>();
  for (const cart of carts) {
    for (const item of cart.items) {
      const url = retailerProductUrl(item, cart.store);
      if (url) knownLinks.set(cart.store + ":" + item.key, url);
    }
  }
  for (const entry of history.entries) {
    const key = entry.store + ":" + entry.item.key;
    const url = retailerProductUrl(entry.item, entry.store);
    if (url && !knownLinks.has(key)) knownLinks.set(key, url);
    const day = historyDay.format(new Date(entry.observedAt));
    const entries = days.get(day);
    if (entries) entries.push(entry);
    else days.set(day, [entry]);
  }
  return <div className="timeline">{Array.from(days, ([day, entries]) => <section key={day}>
    <h2><CalendarDays size={17} />{day}</h2>
    <ol className="events">{entries.map(entry => {
      const { label, Icon } = eventType[entry.kind];
      const href = retailerProductUrl(entry.item, entry.store) ?? knownLinks.get(entry.store + ":" + entry.item.key);
      const search = !href && entry.store === "flipkart" ? flipkartProductSearch(entry.item.name) : undefined;
      return <li key={entry.id}>
        <span className={"event-icon " + entry.kind}><Icon size={17} /></span>
        {entry.item.imageUrl && <ProductThumbnail item={entry.item} />}
        <div className="event-copy"><strong>{href || search
          ? <a className="retailer-product-link" href={href ?? search} target="_blank" rel="noreferrer"
              title={search ? "Search Flipkart for " + entry.item.name : entry.item.name}>{entry.item.name}</a>
          : entry.item.name}</strong>
          <p>{label} · {entry.kind === "quantity" ? entry.previousQuantity + " to " + entry.item.quantity : "Qty " + entry.item.quantity}
            {entry.item.variant && " · " + entry.item.variant}</p>
          {entry.item.delivery && <p>Expected {deliveryLabel(entry.item.delivery)}</p>}
        </div>
        <time dateTime={entry.observedAt}>{historyTime.format(new Date(entry.observedAt))} IST</time>
      </li>;
    })}</ol>
  </section>)}</div>;
}

export default function Dashboard({ pairId }: { pairId?: string }) {
  const [data, setData] = useState<DashboardData | null | undefined>(undefined);
  const [auth, setAuth] = useState({ demo: false, admin: false, google: false, adminEmail: "" });
  const [selectedStore, setFilter] = useState<CartStore | "all">("all");
  const [allCartsVisit, setAllCartsVisit] = useState(0);
  const [view, setView] = useState<View>("carts");
  const [historySelection, setHistoryStore] = useState<CartStore | null>(null);
  const [history, setHistory] = useState<HistoryPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [offline, setOffline] = useState(false);
  const [code, setCode] = useState("");
  const [approved, setApproved] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [savedListId, setSavedListId] = useState<string | null>(null);
  const [adding, setAdding] = useState<Adding[]>([]);
  const carts = useRef<Cart[]>([]);
  carts.current = data?.carts ?? [];
  const main = useRef<HTMLElement>(null);
  const historyStore = storeBrand(historySelection ?? data?.carts.find(cart => cart.enabled || cart.items.length)?.store
    ?? data?.carts.find(cart => cart.available)?.store ?? "amazon");

  const loading = useRef<Promise<void> | null>(null);
  const reloadAfter = useRef(false);
  const snapshot = useRef("");

  // One request at a time. A change signalled during a request triggers exactly one more,
  // so responses can never arrive out of order and overwrite newer data.
  const refresh = useCallback((): Promise<void> => {
    if (loading.current) {
      reloadAfter.current = true;
      return loading.current;
    }
    const run = (async () => {
      try {
        const next = await api<DashboardData>("dashboard");
        setOffline(false);
        const text = JSON.stringify(next);
        // Skip re-rendering when nothing changed.
        if (text !== snapshot.current) {
          snapshot.current = text;
          setData(next);
        }
      } catch (error) {
        if (error instanceof RequestError && error.status === 401) {
          snapshot.current = "";
          setData(null);
        } else {
          setOffline(true);
          // With nothing loaded yet, explain why the page could not open.
          if (!snapshot.current) setProblem((error as Error).message);
          setData(current => current ?? null);
        }
      } finally {
        loading.current = null;
        if (reloadAfter.current) {
          reloadAfter.current = false;
          void refresh();
        }
      }
    })();
    loading.current = run;
    return run;
  }, []);

  // Google sends the shopper back here with a reason when sign-in didn't finish.
  useEffect(() => {
    const url = new URL(window.location.href);
    const reason = url.searchParams.get("sign-in");
    if (!reason) return;
    setProblem(reason === "cancelled" ? "Google sign-in was cancelled. You can try again whenever you’re ready."
      : reason === "expired" ? "That Google sign-in expired. Try again."
      : "Google sign-in didn’t finish. Try again.");
    url.searchParams.delete("sign-in");
    window.history.replaceState(window.history.state, "", url);
  }, []);

  useEffect(() => {
    void api<{ demo: boolean; admin: boolean; google: boolean; adminEmail?: string }>("config")
      .then(config => setAuth({ demo: config.demo, admin: config.admin, google: config.google, adminEmail: config.adminEmail ?? "" }))
      .catch(() => {});
    void refresh();
    const visible = () => { if (!document.hidden) void refresh(); };
    // Sent by the extension in this browser right after it saves a cart change.
    const changed = () => { void refresh(); };
    // Sent by the extension the moment a retailer confirms an add, while it reads that store's cart.
    const announced = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail as Record<string, unknown> | null;
      const store = storeIds.find(store => store === detail?.store) ?? (isWebStore(detail?.store) ? detail.store : undefined);
      if (!store) return;
      const item = announcedItem(store, detail?.item);
      const cart = carts.current.find(cart => cart.store === store);
      if (!cart?.enabled) return;
      const entry: Adding = { id: ++addingId, store, item, at: Date.now(), syncedAt: cart.syncedAt, units: units(cart) };
      setAdding(current => [...current.filter(other => other.store !== store
        || (item ? other.item?.key !== item.key : !!other.item)), entry]);
    };
    const interval = window.setInterval(visible, pollInterval);
    window.addEventListener("cartfolio:changed", changed);
    window.addEventListener("cartfolio:adding", announced);
    window.addEventListener("focus", visible);
    window.addEventListener("online", visible);
    window.addEventListener("pageshow", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("cartfolio:changed", changed);
      window.removeEventListener("cartfolio:adding", announced);
      window.removeEventListener("focus", visible);
      window.removeEventListener("online", visible);
      window.removeEventListener("pageshow", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh]);

  // Drop announcements once their sync lands, and any the extension never followed up.
  useEffect(() => {
    if (!adding.length) return;
    const prune = () => setAdding(current => {
      const next = current.filter(entry => Date.now() - entry.at < addingLimit && !settled(entry, carts.current));
      return next.length === current.length ? current : next;
    });
    prune();
    const timer = window.setInterval(prune, 1000);
    return () => window.clearInterval(timer);
  }, [adding.length, data]);

  useEffect(() => {
    if (data && selectedStore !== "all" && !data.carts.some(cart => storeBrand(cart.store) === selectedStore && (cart.items.length || cart.wishlisted.length))) {
      setFilter("all");
    }
  }, [data, selectedStore]);

  const historyKey = view === "history" ? historyStore : null;
  const historySyncedAt = historyKey ? data?.carts.filter(cart => storeBrand(cart.store) === historyKey)
    .map(cart => cart.syncedAt ?? "").join("|") : null;
  useEffect(() => { setHistory(null); }, [historyKey]);
  useEffect(() => {
    if (!historyKey) return;
    let stale = false;
    api<HistoryPage>("history?store=" + historyKey).then(page => {
      if (stale) return;
      setHistory(current => {
        if (!current) return page;
        // Keep any earlier pages already loaded and add only the newer changes on top.
        const newest = current.entries[0] ? BigInt(current.entries[0].id) : 0n;
        const newer = page.entries.filter(entry => BigInt(entry.id) > newest);
        if (current.entries.length && newer.length === page.entries.length && page.next) return page;
        return newer.length ? { entries: [...newer, ...current.entries], next: current.next } : current;
      });
    }).catch(error => { if (!stale) setProblem(error.message); });
    return () => { stale = true; };
  }, [historyKey, historySyncedAt]);

  async function act<Task>(work: () => Promise<Task>) {
    setProblem("");
    setBusy(true);
    try { await work(); } catch (error) { setProblem((error as Error).message); }
    finally { setBusy(false); }
  }

  function changeView(next: View) {
    setProblem("");
    setConfirm(null);
    setView(next);
    requestAnimationFrame(() => {
      main.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
  }

  function showHistory(store: CartStore) {
    setHistoryStore(store);
    changeView("history");
  }

  const status = problem ? <p className="notice error" role="alert"><CircleAlert size={17} />{problem}</p>
    : offline && data ? <p className="notice error" role="status"><CircleAlert size={17} />
      Can’t reach Cartfolio right now. Showing your last synced carts and retrying.</p> : null;

  const nextPath = pairId ? "/pair/" + pairId : "/";
  const googleFirst = auth.google || (!auth.admin && !auth.demo);
  function signIn() {
    void act(async () => {
      const result = await api<{ url: string }>("auth/sign-in", { next: nextPath });
      window.location.assign(result.url);
    });
  }
  function signInGoogle() {
    void act(async () => {
      const result = await api<{ url: string }>("auth/google", { next: nextPath });
      window.location.assign(result.url);
    });
  }
  function signInAdmin(email: string, password: string) {
    void act(async () => {
      const result = await api<{ url: string }>("auth/admin", { email, password, next: nextPath });
      window.location.assign(result.url);
    });
  }

  if (!pairId && data === undefined) return <div className="splash" role="status">
    <span className="splash-mark"><ShoppingBag size={26} strokeWidth={1.75} aria-hidden="true" /></span>
    <TextShimmer className="splash-text">Loading your carts</TextShimmer>
  </div>;

  if (!pairId && data === null) return <Landing demo={auth.demo} admin={auth.admin} google={auth.google}
    adminEmail={auth.adminEmail} busy={busy} problem={problem} onStart={signIn} onGoogle={signInGoogle} onAdmin={signInAdmin} />;

  if (!data || pairId) return <>
    <header className="topbar"><Brand /><a className="plain-link" href="/privacy">Privacy</a></header>
    <div className="welcome-page"><main className="welcome" id="main">
      <div className="welcome-copy">
        {data === null && !pairId && <div className="welcome-eyebrow"><span>4 stores</span>Amazon · Flipkart · Myntra · Nykaa</div>}
        {data === undefined ? <><h1>Cartfolio</h1><p role="status">Loading your dashboard…</p></>
          : pairId && data ? <>
            <h1>{approved ? "Chrome is paired." : "Pair your Chrome profile."}</h1>
            {approved ? <><p>Supported stores are on. Open a store’s cart to sync its items.</p>
              <a href="/" className="button primary">Open dashboard <ArrowRight size={17} /></a></>
              : <><p>Enter the eight-character code shown in the Cartfolio extension. {data.device && "This will disconnect your current profile."}</p>
                <form onSubmit={event => {
                  event.preventDefault();
                  void act(async () => { await api("device/approve", { id: pairId, code }); setApproved(true); });
                }}>
                  <label className="field">Pairing code<input required autoComplete="off" minLength={8} maxLength={8}
                    pattern="[A-F0-9]{8}" value={code} onChange={event => setCode(event.target.value.toUpperCase().replace(/[^A-F0-9]/g, ""))} /></label>
                  <button className="button primary" disabled={busy || code.length !== 8}><Link2 size={17} />{busy ? "Pairing…" : "Pair Chrome"}</button>
                </form></>}
          </> : <>
            <h1>{pairId ? "Sign in to pair Chrome." : "All your carts, together."}</h1>
            <p>{pairId ? "Once you’re signed in, enter the code shown in the extension."
              : "Add products as you shop. Come back to Cartfolio to see what’s in each cart and when it’s expected to arrive."}</p>
            {googleFirst && <GoogleButton busy={busy} onClick={signInGoogle} />}
            {auth.demo && !googleFirst && !auth.admin && <button className="button primary" disabled={busy} onClick={signIn}>
              {busy ? "Opening…" : "Open local dashboard"} <ArrowRight size={17} /></button>}
            {auth.admin && <AdminLogin busy={busy} emailHint={auth.adminEmail} secondary={googleFirst} onSubmit={signInAdmin} />}
            {auth.demo && (googleFirst || auth.admin) && <button className="button ghost" disabled={busy} onClick={signIn}>Open local dashboard</button>}
            {!pairId && <ul className="welcome-points">
              <li><Check size={14} strokeWidth={3} aria-hidden="true" />Every cart in one view, grouped by store</li>
              <li><Check size={14} strokeWidth={3} aria-hidden="true" />Prices and expected delivery dates at a glance</li>
              <li><Check size={14} strokeWidth={3} aria-hidden="true" />Read-only. Cartfolio never asks for store passwords</li>
            </ul>}
          </>}
        {status}
      </div>
      <WelcomePreview pairing={Boolean(pairId)} />
    </main></div>
  </>;

  const savedList = view === "saved" ? data.saved.find(list => list.id === savedListId) : undefined;
  const brands = groupCarts(data.carts);
  const activeBrands = brands.filter(brand => (brand.lines > 0 || brand.carts.some(cart => cart.wishlisted.length > 0)));
  const filter = activeBrands.some(brand => brand.store === selectedStore) ? selectedStore : "all";
  const pageTitle = view === "history" ? "History" : view === "settings" ? "Settings" : view === "saved" ? savedList?.name ?? "Saved"
    : filter === "all" ? "All carts" : retailerName(filter);
  const showOverview = view === "carts" && filter === "all" && activeBrands.some(brand => brand.lines > 0);

  return <>
    <a href="#main" className="skip">Skip to content</a>
    <div className="workspace app-shell" data-cart-theme={view === "carts" ? filter : undefined}>
      <aside className="sidebar">
        <div className="sidebar-brand"><Brand /></div>
        <p className="sidebar-label">Workspace</p>
        <nav className="workspace-nav" aria-label="Dashboard">
          <button className="nav-entry" aria-current={view === "carts" && filter === "all" ? "page" : undefined}
            onClick={() => { changeView("carts"); setFilter("all"); setAllCartsVisit(visit => visit + 1); }}><LayoutGrid size={18} />All carts</button>
          <button className="nav-entry" aria-current={view === "history" ? "page" : undefined}
            onClick={() => changeView("history")}><HistoryIcon size={18} />History</button>
          <button className="nav-entry" aria-current={view === "settings" ? "page" : undefined}
            onClick={() => changeView("settings")}><Settings size={18} />Settings</button>
        </nav>
        {activeBrands.length > 0 && <nav className="retailer-nav" aria-label="Retailers">
          <h2>Retailers</h2>
          {activeBrands.map(({ store, lines, carts }) => <button key={store} className="nav-entry retailer-entry"
            aria-current={view === "carts" && filter === store ? "page" : undefined}
            onClick={() => { changeView("carts"); setFilter(store); }}><StoreMark store={store} />
            <span>{retailerName(store)}</span><small aria-hidden="true"><AnimatedNumber value={lines || carts.reduce((sum, c) => sum + c.wishlisted.length, 0)} /></small>
          </button>)}
        </nav>}
        <nav className="retailer-nav saved-nav" aria-label="Saved lists">
          <h2>Saved</h2>
          {data.saved.map(list => <button key={list.id} className="nav-entry retailer-entry"
            aria-current={view === "saved" && savedListId === list.id ? "page" : undefined}
            onClick={() => { changeView("saved"); setSavedListId(list.id); }}><span className="saved-mark"><Bookmark size={14} /></span>
            <span>{list.name}</span>{list.items.length > 0 && <small aria-hidden="true"><AnimatedNumber value={list.items.length} /></small>}
          </button>)}
          {!data.saved.length && <p className="saved-hint">Choose <strong>Find better deals</strong> on a cart item, then <strong>Save</strong> a result to keep it here.</p>}
        </nav>
        <div className="sidebar-foot">
          <button type="button" className={"chrome-card" + (data.device ? " paired" : "")} onClick={() => changeView("settings")}>
            <span className="chrome-card-icon"><Monitor size={17} aria-hidden="true" /></span>
            <span><strong>{data.device ? "Chrome paired" : "Connect Chrome"}</strong>
              <small>{data.device ? "Syncing your enabled stores" : "Pair the extension to sync"}</small></span>
            <ArrowRight size={15} aria-hidden="true" />
          </button>
          <a className="privacy-link" href="/privacy">Privacy <ArrowUpRight size={13} /></a>
        </div>
      </aside>
      <div className="app-column">
        <header className="app-header">
          <div className="app-header-brand"><Brand /></div>
          <div className="app-crumb"><span>Cartfolio</span><ChevronRight size={14} aria-hidden="true" /><strong>{pageTitle}</strong></div>
          <div className="topbar-tools">
            {auth.demo && <span className="local-tag">Local testing</span>}
            <button className={data.device ? "button outline connection" : "button primary"} onClick={() => changeView("settings")}><Monitor size={17} />
              <span>{data.device ? "Chrome paired" : "Connect Chrome"}</span></button>
          </div>
        </header>
      <main id="main" className={"main-content" + (showOverview ? " with-overview" : "")} ref={main} tabIndex={-1}>
        {status}
        {showOverview && <Overview carts={data.carts} onStore={store => { changeView("carts"); setFilter(store); }} />}
        {view === "carts" && <CartWorkspace key={filter === "all" ? allCartsVisit : filter}
          carts={data.carts} filter={filter} busy={busy} paired={Boolean(data.device)}
          adding={adding.filter(entry => !settled(entry, data.carts))}
          savedLists={data.saved} onSaved={refresh}
          onConnect={() => changeView("settings")} onHistory={showHistory}
          onPause={store => void act(async () => {
            await Promise.all(data.carts.filter(cart => storeBrand(cart.store) === store && cart.enabled)
              .map(cart => api("stores/pause", { store: cart.store })));
            await refresh();
          })} />}
        {view === "history" && <>
          <header className="page-title"><h1>Cart history</h1><p>Observed additions, removals, and quantity changes.</p></header>
          <nav className="history-stores" aria-label="History by retailer">
            {brands.map(({ store }) => <button className="history-store" key={store} aria-pressed={store === historyStore}
              onClick={() => { setProblem(""); setHistoryStore(store); }}><StoreMark store={store} />{retailerName(store)}</button>)}
          </nav>
          <section aria-label={retailerName(historyStore) + " observed changes"}>
            <HistoryTimeline history={history} failed={Boolean(problem)} carts={data.carts} />
            {history?.next && <button className="button outline more" disabled={busy} onClick={() => void act(async () => {
              const next = await api<HistoryPage>("history?store=" + historyStore + "&before=" + history.next);
              setHistory(current => current === history ? { entries: [...current.entries, ...next.entries], next: next.next } : current);
            })}>{busy ? "Loading…" : "Load earlier changes"}</button>}
          </section>
        </>}
        {view === "saved" && (savedList ? <SavedListView key={savedList.id} list={savedList} busy={busy}
          onRemove={itemId => void act(async () => { await api("saved/remove", { itemId }); await refresh(); })}
          onDelete={() => void act(async () => {
            await api("saved/delete-list", { listId: savedList.id }); await refresh();
            changeView("carts"); setFilter("all");
          })} /> : <div className="empty-state cart-empty">
            <Bookmark size={32} strokeWidth={1.5} /><h2>This list isn’t available</h2><p>It may have been deleted.</p>
          </div>)}
        {view === "settings" && <>
          <header className="page-title"><h1>Settings</h1><p>Manage your Chrome connection, account, and cart data.</p></header>
          <div className="settings-list">
            <section className="settings-row">
              <span className="settings-icon"><Monitor size={21} /></span>
              <div><h2>Chrome profile</h2>
                {data.device ? <p>Paired {timestamp.format(new Date(data.device.pairedAt))} IST. Pairing a new profile replaces this connection.</p>
                  : <ol><li>{auth.demo ? "Load the Cartfolio local extension in desktop Chrome." : "Install the Cartfolio extension in desktop Chrome."}</li>
                    <li>Open the extension and choose Pair Chrome.</li><li>Enter the displayed code on the page that opens.</li></ol>}</div>
              {data.device && <button className="button outline" disabled={busy} onClick={() => setConfirm("disconnect")}>Disconnect Chrome</button>}
              {confirm === "disconnect" && <div className="notice confirmation" role="group" aria-label="Confirm disconnect">
                <div><strong>Disconnect this Chrome profile?</strong><p>Your saved carts and history stay in the dashboard.</p></div>
                <button className="button outline" disabled={busy} onClick={() => setConfirm(null)}><X size={15} />Cancel</button>
                <button className="button primary" disabled={busy} onClick={() => void act(async () => {
                  await api("device/disconnect", {}); setConfirm(null); await refresh();
                })}>{busy ? "Working…" : "Disconnect"}</button>
              </div>}
            </section>
            <section className="settings-row">
              <span className="settings-icon"><UserRound size={21} /></span>
              <div><h2>Account</h2><p>{data.email ?? "Local account"}</p><a className="plain-link" href="/privacy">Privacy policy</a></div>
              <button className="button outline" disabled={busy} onClick={() => void act(async () => {
                await api("auth/sign-out", {}); window.location.assign("/");
              })}><ArrowLeft size={16} /> Sign out</button>
            </section>
            <section className="settings-row">
              <span className="settings-icon"><Trash2 size={20} /></span>
              <div><h2>Cart data</h2><p>Delete all synced carts, saved lists and history. This also disconnects your Chrome profile.</p></div>
              <button className="button outline danger" disabled={busy} onClick={() => setConfirm("delete")}>Delete cart data</button>
              {confirm === "delete" && <div className="notice confirmation" role="group" aria-label="Confirm deletion">
                <div><strong>Permanently delete your cart data?</strong><p>This removes your carts, saved lists and history.</p></div>
                <button className="button outline" disabled={busy} onClick={() => setConfirm(null)}><X size={15} />Cancel</button>
                <button className="button primary" disabled={busy} onClick={() => void act(async () => {
                  await api("data/delete", {}); setConfirm(null); await refresh();
                })}>{busy ? "Working…" : "Delete data"}</button>
              </div>}
            </section>
          </div>
        </>}
      </main>
      </div>
    </div>
  </>;
}
