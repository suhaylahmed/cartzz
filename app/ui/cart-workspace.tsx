"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, CalendarDays, ChevronDown, Heart, History, LayoutGrid, List, Loader2, Monitor,
  Pause, Search, ShoppingBag, X } from "lucide-react";
import { athleticStoreIds, cartUrl, type Cart, flipkartProductSearch, groupCarts, marketplaceStoreIds, type Item, retailerName, retailerProductUrl, storeBrand, storeCurrency, storeLogo, type CartStore, type StoreId } from "@/lib/cart";
import { AnimatedMoney, AnimatedNumber } from "@/components/ui/number-flow";
import { deliveryLabel } from "@/lib/delivery";
import { cartTotals } from "@/lib/money";
import type { ComparisonInput } from "@/lib/comparison";
import type { SavedList } from "@/lib/saved";
import { DealsButton } from "./deals-button";
import { PriceComparison } from "./price-comparison";
import { ProductThumbnail } from "./product-thumbnail";
import type { Adding } from "./dashboard";
export { ProductThumbnail } from "./product-thumbnail";

export const timestamp = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata"
});
const localDay = new Intl.DateTimeFormat("en-CA", {
  year: "numeric", month: "2-digit", day: "2-digit"
});

type Product = { store: CartStore; item: Item };
type Sort = "cart" | "delivery" | "price-low" | "price-high";
type Layout = "grid" | "list";
const layoutPreference = "cartfolio.layout";
const allCartOrder: StoreId[] = ["amazon", "flipkart", "myntra", "nykaa", ...athleticStoreIds, "culture-circle", ...marketplaceStoreIds];

export function StoreMark({ store }: { store: CartStore }) {
  const logo = storeLogo(store);
  return <span aria-hidden="true" className={"store-mark" + (logo ? "" : " store-monogram")}>
    {logo ? <img src={logo} width={28} height={28} alt="" /> : retailerName(store).slice(0, 1).toUpperCase()}
  </span>;
}

/** Stores with dedicated adapters first, in their usual order, then web stores alphabetically. */
function cartOrder(store: CartStore) {
  const index = allCartOrder.indexOf(store as StoreId);
  return index < 0 ? allCartOrder.length : index;
}

function unitPrice(item: Item) {
  return item.pricePaise === null ? "Price unavailable"
    : <AnimatedMoney minor={item.pricePaise} currency={item.priceCurrency} minimumFractionDigits={item.priceCurrency ? 0 : 2} />;
}

function storeStatus(cart: Pick<Cart, "available" | "enabled" | "attention" | "baseline" | "syncedAt">) {
  if (!cart.available) return { name: "Unavailable", tone: "neutral" };
  if (!cart.enabled) return { name: cart.syncedAt ? "Paused" : "Not connected", tone: "neutral" };
  if (cart.attention || !cart.baseline) return { name: "Needs cart refresh", tone: "needs" };
  return { name: "Tracking", tone: "ok" };
}

function sortItems(items: Product[], sort: Sort, today: string) {
  if (sort === "cart") return items;
  if (sort === "delivery") {
    const deliveryOrder = (item: Item) => item.delivery && item.delivery.to >= today ? item.delivery.from : "9999";
    return items.slice().sort((a, b) => deliveryOrder(a.item).localeCompare(deliveryOrder(b.item)));
  }
  const priceOrder = (item: Item) => item.pricePaise === null ? Number.MAX_SAFE_INTEGER
    : sort === "price-low" ? item.pricePaise : -item.pricePaise;
  return items.slice().sort((a, b) => (a.item.priceCurrency ?? storeCurrency(a.store)).localeCompare(b.item.priceCurrency ?? storeCurrency(b.store)) ||
    priceOrder(a.item) - priceOrder(b.item));
}

function RetailerLink({ store }: { store: CartStore }) {
  return <a className="button primary retailer-link" href={cartUrl(store)} target="_blank" rel="noreferrer">
    Open cart <ArrowUpRight size={16} />
  </a>;
}

function productDestination(item: Item, store: CartStore) {
  // The server validates synced URLs, including local storefront URLs in demo mode.
  const href = item.url ?? retailerProductUrl(item, store);
  if (href) return { href, search: false };
  if (store === "flipkart") return { href: flipkartProductSearch(item.name), search: true };
  return null;
}

function ProductTitle({ item, store }: Product) {
  const destination = productDestination(item, store);
  return <h3>{destination ? <a className="retailer-product-link" href={destination.href} target="_blank" rel="noreferrer"
    title={destination.search ? "Search Flipkart for " + item.name : item.name}>{item.name}</a> : item.name}</h3>;
}

function ProductCard({ item, store, today, onDetails, onCompare }: Product & { today: string; onDetails: () => void; onCompare: () => void }) {
  const currentEstimate = item.delivery && item.delivery.to >= today;
  const tomorrow = new Date(Date.parse(today + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  const singleDay = item.delivery && item.delivery.from === item.delivery.to ? item.delivery.from : null;
  const relative = singleDay === today ? "Today · " : singleDay === tomorrow ? "Tomorrow · " : "";
  const delivery = relative + deliveryLabel(item.delivery);
  return <li className="product-card">
    <button className="product-image-button" type="button" aria-label={"View details for " + item.name} onClick={onDetails}>
      <ProductThumbnail item={item} />
    </button>
    <div className="product-copy">
      <ProductTitle item={item} store={store} />
      {item.variant && <p className="variant">{item.variant}</p>}
      <p className="product-meta"><strong>{unitPrice(item)}</strong><span className="qty">Qty <AnimatedNumber value={item.quantity} /></span></p>
      <button type="button" className={"product-delivery" + (currentEstimate ? " has-delivery" : "")}
        aria-label={"Delivery details for " + item.name + " · " + delivery} onClick={onDetails}>
        <span className="delivery-icon"><CalendarDays size={15} aria-hidden="true" /></span>
        <span className="delivery-copy"><small>{item.delivery && !currentEstimate ? "Past estimate" : "Expected delivery"}</small>
          <strong>{delivery}</strong></span>
        <ArrowRight size={15} className="delivery-arrow" aria-hidden="true" />
      </button>
    </div>
    <ProductActions item={item} store={store} onCompare={onCompare} />
  </li>;
}

function ProductActions({ item, store, onCompare }: Product & { onCompare?: () => void }) {
  const destination = productDestination(item, store);
  return <div className="product-actions">
    {destination && !destination.search
      ? <a className="button outline product-open" href={destination.href} target="_blank" rel="noreferrer"
          aria-label={`View product on ${retailerName(store)} — ${item.name}`}>
          View product <ArrowUpRight size={15} aria-hidden="true" />
        </a>
      : <button type="button" className="button product-open" disabled>Product link unavailable</button>}
    {onCompare && <DealsButton onClick={onCompare} productName={item.name} />}
  </div>;
}

/** Myntra has a wishlist. Other stores keep a saved-for-later list on the cart page, shown in its own section. */
const hasWishlist = (store: CartStore) => store === "myntra";

function WishlistCard({ item, store, onCompare }: Product & { onCompare: () => void }) {
  return <li className="product-card wishlist-card">
    <div className="wishlist-photo"><ProductThumbnail item={item} /></div>
    <div className="product-copy">
      {hasWishlist(store) && <span className="wishlist-status"><Heart size={12} aria-hidden="true" /> Wishlisted</span>}
      <ProductTitle item={item} store={store} />
      <p className="product-meta"><strong>{unitPrice(item)}</strong>
        {!hasWishlist(store) && <span className="qty">Qty <AnimatedNumber value={item.quantity} /></span>}</p>
    </div>
    <ProductActions item={item} store={store} onCompare={onCompare} />
  </li>;
}

/** An add the retailer confirmed whose cart read is still on its way. */
function AddingCard({ item, store }: { item: Item; store: CartStore }) {
  return <li className="product-card adding" aria-busy="true">
    <span className="product-image-button"><ProductThumbnail item={item} /></span>
    <div className="product-copy">
      <ProductTitle item={item} store={store} />
      <p className="product-meta">{item.pricePaise !== null && <strong>{unitPrice(item)}</strong>}</p>
      <p className="adding-note" role="status"><Loader2 size={15} aria-hidden="true" />
        Added on {retailerName(store)}. Syncing details…</p>
    </div>
    <ProductActions item={item} store={store} />
  </li>;
}

function ProductDetails({ product, syncedAt, onClose, onCompare }: { product: Product; syncedAt: string | null; onClose: () => void; onCompare: () => void }) {
  const panel = useRef<HTMLDialogElement>(null);
  const { item, store } = product;
  const destination = productDestination(item, store);
  useEffect(() => {
    if (panel.current && !panel.current.open) panel.current.showModal();
  }, []);
  return <dialog ref={panel} className="product-details" aria-labelledby="product-details-title" onClose={onClose}>
    <div className="detail-top"><span><StoreMark store={store} />{retailerName(store)}</span>
      <button type="button" className="icon-button" onClick={() => panel.current?.close()} aria-label="Close product details"><X size={21} /></button>
    </div>
    <ProductThumbnail item={item} />
    <h2 id="product-details-title">{item.name}</h2>
    {item.variant && <p className="variant">{item.variant}</p>}
    <dl className="detail-data">
      <div><dt>Quantity</dt><dd><AnimatedNumber value={item.quantity} /></dd></div>
      <div><dt>Unit price</dt><dd>{unitPrice(item)}</dd></div>
      <div><dt>Expected delivery</dt><dd className={item.delivery ? "has-delivery" : undefined}>{deliveryLabel(item.delivery)}</dd></div>
      {syncedAt && <div><dt>Cart last seen</dt><dd>{timestamp.format(new Date(syncedAt))} IST</dd></div>}
    </dl>
    <DealsButton className="compare-detail-action" onClick={onCompare} productName={item.name} />
    {destination ? <a href={destination.href} target="_blank" rel="noreferrer" className="button primary">
      {destination.search ? "Search Flipkart" : "View on " + retailerName(store)} <ArrowUpRight size={17} />
    </a> : <RetailerLink store={store} />}
  </dialog>;
}

function StoreSection({ brand, items, wishlisted, pending, updating, layout, busy, today, collapsed, onToggle, onHistory, onPause, onDetails, onCompare }: {
  brand: ReturnType<typeof groupCarts>[number]; items: Product[]; wishlisted: Product[]; pending: Product[]; updating: boolean; layout: Layout; busy: boolean;
  today: string; collapsed: boolean; onToggle?: () => void;
  onHistory: () => void; onPause: () => void; onDetails: (product: Product) => void;
  onCompare: (product: Product, wishlisted?: boolean) => void;
}) {
  const [hasOpened, setHasOpened] = useState(false);
  const { store, carts } = brand;
  const active = carts.filter(cart => cart.items.length || cart.wishlisted.length);
  const latest = active.reduce((a, b) => (a.syncedAt ?? "") >= (b.syncedAt ?? "") ? a : b);
  const enabled = carts.some(cart => cart.available && cart.enabled);
  const available = active.some(cart => cart.available);
  const attention = active.some(cart => cart.attention);
  const status = updating ? { name: "Updating…", tone: "updating" }
    : storeStatus({ available, enabled, attention, baseline: active.every(cart => cart.baseline), syncedAt: latest.syncedAt });
  const name = retailerName(store);
  const titleId = "title-" + store;
  const panelId = "items-" + store;
  const summaryId = "summary-" + store;
  const statusId = "status-" + store;
  const { units, unpricedUnits, subtotal } = cartTotals(active);
  const lastSeen = latest.syncedAt ? "Last seen " + timestamp.format(new Date(latest.syncedAt)) + " IST"
    : "Waiting for the first cart sync";
  const state = <span className={"state " + status.tone} id={statusId}><i />{status.name}</span>;
  const actions = <div className="store-actions">
    <button className="button ghost" onClick={onHistory}><History size={17} /> Store history</button>
    {available && <RetailerLink store={latest.store} />}
  </div>;
  const wishlist = hasWishlist(store);
  const savedId = "saved-" + store;
  const savedCards = wishlisted.map(product => <WishlistCard key={"wishlist:" + product.store + ":" + product.item.key} {...product}
    onCompare={() => onCompare(product, true)} />);
  const contents = (!collapsed || hasOpened) && <>
    {onToggle && <div className="cart-panel-toolbar"><p>{lastSeen}</p>{actions}</div>}
    {items.length || pending.length || (wishlist && wishlisted.length) ? <ul className={"products " + layout}
      aria-label={name + (wishlist && wishlisted.length ? " cart and wishlist items" : " cart items")}>
      {pending.map(product => <AddingCard key={"adding:" + product.store + ":" + product.item.key} {...product} />)}
      {items.map(product => <ProductCard key={product.store + ":" + product.item.key} {...product} today={today} onDetails={() => onDetails(product)}
        onCompare={() => onCompare(product)} />)}
      {wishlist && savedCards}
    </ul> : null}
    {!wishlist && !carts.some(cart => cart.items.length) && !pending.length && <p className="cart-empty-note">Your {name} cart is empty.</p>}
    {!wishlist && wishlisted.length > 0 && <section className="saved-later" aria-labelledby={savedId}>
      <h3 id={savedId}>Saved for later <span><AnimatedNumber value={wishlisted.length} /></span></h3>
      <ul className={"products " + layout} aria-labelledby={savedId}>{savedCards}</ul>
    </section>}
    {enabled && <footer className="store-footer">
      <span>{attention ? "Showing the last observed items. Open the retailer’s cart to refresh."
        : items.length > 0 ? "Prices and delivery reflect your last sync." : null}</span>
      <button className="button ghost" disabled={busy} onClick={onPause}><Pause size={15} /> Pause capture</button>
    </footer>}
  </>;
  return <section className={"store-section" + (onToggle ? " store-accordion" : "")}
    data-expanded={onToggle ? !collapsed : undefined} aria-labelledby={titleId}>
    {onToggle ? <h2 className="cart-disclosure-heading">
      <button className="cart-disclosure" type="button" aria-expanded={!collapsed} aria-controls={panelId}
        aria-label={(collapsed ? "Expand " : "Collapse ") + name + " cart"} aria-describedby={statusId + " " + summaryId}
        onClick={() => { setHasOpened(true); onToggle(); }}>
        <StoreMark store={store} />
        <span className="cart-disclosure-identity"><span id={titleId}>{name}</span>{state}</span>
        <span className="cart-disclosure-summary" id={summaryId}>
          <span className="cart-disclosure-metric"><small>In cart</small><strong><AnimatedNumber value={units} /> {units === 1 ? "item" : "items"}</strong>
            {wishlisted.length > 0 && <span className="cart-wishlist-count"><AnimatedNumber value={wishlisted.length} /> {wishlist ? "wishlisted" : "saved for later"}</span>}
          </span>
          <span className="cart-disclosure-metric"><small>Est. subtotal</small>
            <strong>{!units ? "—" : !unpricedUnits ? subtotal.map(({ amount, currency }, index) => <span key={currency}>
              {index > 0 && " · "}<AnimatedMoney
                minor={amount} currency={currency} minimumFractionDigits={currency === "INR" ? 2 : 0} />
            </span>) : "Unavailable"}</strong>
          </span>
        </span>
        <span className="cart-disclosure-arrow"><ChevronDown size={17} aria-hidden="true" /></span>
      </button>
    </h2> : <header className="store-header">
      <StoreMark store={store} />
      <div className="store-heading">
        <div className="store-title"><h2 id={titleId}>{name}</h2>{state}</div>
        <p>{lastSeen}</p>
      </div>
      {actions}
    </header>}
    {onToggle ? <div id={panelId} className="cart-disclosure-panel" inert={collapsed}>
      <div className="cart-disclosure-clip">
        {contents && <div className="cart-disclosure-content">{contents}</div>}
      </div>
    </div> : <div id={panelId}>{contents}</div>}
  </section>;
}

export function CartWorkspace({ carts, adding = [], filter, paired, busy, savedLists, onConnect, onHistory, onPause, onSaved }: {
  carts: Cart[]; adding?: Adding[]; filter: CartStore | "all"; paired: boolean; busy: boolean; savedLists: SavedList[];
  onConnect: () => void; onHistory: (store: CartStore) => void; onPause: (store: CartStore) => void;
  onSaved: () => Promise<void> | void;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("cart");
  const [layout, setLayout] = useState<Layout>("grid");
  const [details, setDetails] = useState<Product | null>(null);
  const [comparison, setComparison] = useState<{ item: Item; request: ComparisonInput; wishlisted: boolean } | null>(null);
  const [expandedStores, setExpandedStores] = useState<Partial<Record<CartStore, boolean>>>({});
  const [scrollTarget, setScrollTarget] = useState<CartStore | null>(null);
  const storeList = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const detailTrigger = useRef<HTMLElement | null>(null);
  const compareTrigger = useRef<HTMLElement | null>(null);

  function compare(item: Item, store: CartStore, wishlisted = false) {
    compareTrigger.current = details ? detailTrigger.current : document.activeElement as HTMLElement | null;
    setDetails(null);
    setComparison({ item, request: { itemKey: item.key, store }, wishlisted });
  }
  const groups = groupCarts(carts);
  const brands = groups.filter(brand => (brand.lines > 0 || brand.carts.some(cart => cart.wishlisted.length > 0)) && (filter === "all" || brand.store === filter))
    .sort((a, b) => cartOrder(a.store) - cartOrder(b.store) || retailerName(a.store).localeCompare(retailerName(b.store)));
  const scoped = brands.flatMap(brand => brand.carts);
  const totalUnits = scoped.reduce((sum, cart) => sum + cart.items.reduce((qty, item) => qty + item.quantity, 0), 0);
  const hasProducts = scoped.some(cart => cart.items.length > 0 || cart.wishlisted.length > 0);
  const tracking = groups.filter(brand => brand.carts.some(cart => cart.available && cart.enabled)).length;
  const today = localDay.format(new Date());
  const needle = hasProducts ? query.trim().toLocaleLowerCase("en-IN") : "";
  const accordion = filter === "all" && !needle;
  const storesWithResults = brands.map(brand => {
    const matches = ({ item }: Product) => [item.name, item.variant, retailerName(brand.store)]
      .some(value => value?.toLocaleLowerCase("en-IN").includes(needle));
    const announced = adding.filter(entry => storeBrand(entry.store) === brand.store);
    const pending = needle ? [] : announced.flatMap(({ item, store }) => item ? [{ item, store }] : []);
    const items = brand.carts.flatMap(({ store, items }) => items.map(item => ({ store, item })));
    const wishlist = brand.carts.flatMap(({ store, wishlisted }) => wishlisted.map(item => ({ store, item })));
    return { brand, items: sortItems(items.filter(matches), sort, today),
      wishlisted: sortItems(wishlist.filter(matches), sort, today), pending, updating: announced.length > 0 };
  }).filter(({ items, wishlisted }) => !needle || items.length > 0 || wishlisted.length > 0);
  const matchCount = storesWithResults.reduce((count, result) => count + result.items.length + result.wishlisted.length, 0);
  const upcoming = scoped.flatMap(cart => cart.items
    .filter(item => item.delivery && item.delivery.to >= today)
    .map(item => ({ store: cart.store, item })))
    .sort((a, b) => a.item.delivery!.from.localeCompare(b.item.delivery!.from))[0];
  const detailCart = carts.find(cart => cart.store === details?.store);
  const detailItem = detailCart?.items.find(item => item.key === details?.item.key);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(layoutPreference);
      if (saved === "list" || saved === "grid") setLayout(saved);
    } catch {}
  }, []);

  useEffect(() => {
    const list = storeList.current;
    if (!list) return;
    if (!accordion || !scrollTarget) {
      list.style.removeProperty("padding-bottom");
      return;
    }
    const panel = document.getElementById("items-" + scrollTarget);
    const card = panel?.closest(".store-accordion");
    if (!panel || !card) return;

    const pending = new AbortController();
    const cancel = () => pending.abort();
    window.addEventListener("wheel", cancel, { passive: true, signal: pending.signal });
    window.addEventListener("touchmove", cancel, { passive: true, signal: pending.signal });
    const frame = requestAnimationFrame(async () => {
      // Measure the full card after the expanding grid track reaches its final height.
      const resizing = panel.getAnimations().filter(animation =>
        animation instanceof CSSTransition && animation.transitionProperty === "grid-template-rows");
      await Promise.allSettled(resizing.map(animation => animation.finished));
      if (pending.signal.aborted || card.getAttribute("data-expanded") !== "true") return;
      const header = document.querySelector(".app-header");
      const nav = document.querySelector(".workspace-nav");
      const top = (header?.getBoundingClientRect().bottom ?? 0) + 12;
      const bottom = (nav && getComputedStyle(nav).position === "fixed"
        ? nav.getBoundingClientRect().top : window.innerHeight) - 12;
      const bounds = card.getBoundingClientRect();
      const target = window.scrollY + bounds.top - top - Math.max(0, (bottom - top - bounds.height) / 2);
      // A short cart near the end needs enough page below it to reach the center.
      list.style.removeProperty("padding-bottom");
      const requiredHeight = target + window.innerHeight;
      const shortfall = Math.ceil(requiredHeight - document.documentElement.scrollHeight);
      if (shortfall > 0) {
        list.style.paddingBottom = shortfall + "px";
        // Existing trailing layout space can absorb part of the added padding.
        const remaining = Math.ceil(requiredHeight - document.documentElement.scrollHeight);
        if (remaining > 0) list.style.paddingBottom = shortfall + remaining + "px";
      }
      window.scrollTo({ top: target, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      pending.abort();
    });
    return () => { cancelAnimationFrame(frame); pending.abort(); };
  }, [accordion, scrollTarget]);

  function toggleStore(store: CartStore) {
    const opening = !expandedStores[store];
    setExpandedStores(previous => ({ ...previous, [store]: opening }));
    setScrollTarget(previous => opening ? store : previous === store ? null : previous);
  }

  function changeLayout(next: Layout) {
    setLayout(next);
    try { window.localStorage.setItem(layoutPreference, next); } catch {}
  }

  function showDetails(product: Product) {
    detailTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDetails(product);
  }

  function closeDetails() {
    setDetails(null);
    requestAnimationFrame(() => {
      if (detailTrigger.current?.isConnected) detailTrigger.current.focus();
    });
  }

  return <>
    <header className="cart-lead">
      <div className="cart-lead-title">
        {filter !== "all" && <StoreMark store={filter} />}
        <div><h1>{filter === "all" ? "Shopping carts" : retailerName(filter) + " cart"}</h1>
        <p><AnimatedNumber value={totalUnits} /> {totalUnits === 1 ? "item" : "items"}{filter === "all" &&
          <> · <AnimatedNumber value={tracking} /> {tracking === 1 ? "retailer syncing" : "retailers syncing"}</>}</p></div>
      </div>
      {upcoming ? <button className="upcoming" type="button" onClick={() => showDetails(upcoming)}
        aria-label={`Next expected delivery: ${upcoming.item.name} from ${retailerName(upcoming.store)}, ${deliveryLabel(upcoming.item.delivery)}`}>
        <span className="upcoming-icon"><CalendarDays size={20} aria-hidden="true" /></span>
        <span className="upcoming-date"><small>Next expected delivery</small><strong>{upcoming.item.name}</strong>
          <span className="upcoming-meta">{deliveryLabel(upcoming.item.delivery)}{filter === "all" ? " · " + retailerName(upcoming.store) : ""}</span></span>
        <ArrowRight className="upcoming-arrow" size={17} aria-hidden="true" />
      </button> : totalUnits > 0 && <div className="upcoming upcoming-empty">
        <span className="upcoming-icon"><CalendarDays size={20} aria-hidden="true" /></span>
        <span className="upcoming-date"><strong>No upcoming delivery estimates</strong>
          <span className="upcoming-meta">Check the retailer for an updated date.</span></span>
      </div>}
    </header>
    {hasProducts && <div className="cart-toolbar" aria-label="Cart display options">
      <div className="cart-search">
        <Search size={19} aria-hidden="true" />
        <input ref={search} value={query} onChange={event => { setQuery(event.target.value); setScrollTarget(null); }} placeholder="Search cart items"
          aria-label="Search cart items" />
        {query && <button type="button" className="icon-button" aria-label="Clear cart search"
          onClick={() => { setQuery(""); search.current?.focus(); }}><X size={17} /></button>}
      </div>
      <select aria-label="Sort cart items" value={sort} onChange={event => setSort(event.target.value as Sort)}>
        <option value="cart">Cart order</option>
        <option value="delivery">Soonest delivery</option>
        <option value="price-low">Price, low to high</option>
        <option value="price-high">Price, high to low</option>
      </select>
      <div className="view-toggle" role="group" aria-label="Cart layout">
        <button type="button" aria-label="Grid view" aria-pressed={layout === "grid"} onClick={() => changeLayout("grid")}><LayoutGrid size={17} /></button>
        <button type="button" aria-label="List view" aria-pressed={layout === "list"} onClick={() => changeLayout("list")}><List size={19} /></button>
      </div>
    </div>}
    {totalUnits > 0 && needle && <p className="result-count" role="status"><AnimatedNumber value={matchCount} /> {matchCount === 1 ? "matching product" : "matching products"}</p>}
    {!paired && scoped.length > 0 && <div className="notice setup"><Monitor size={21} />
      <div><strong>Connect Chrome to resume syncing</strong><p>Pair your desktop Chrome profile in the Cartzz extension.</p></div>
      <button className="button primary" onClick={onConnect}>Pairing steps <ArrowRight size={16} /></button>
    </div>}
    {storesWithResults.length ? <div ref={storeList} className={"store-list" + (accordion ? " store-list-accordion" : "")}>
      {storesWithResults.map(({ brand, items, wishlisted, pending, updating }) =>
      <StoreSection key={brand.store} brand={brand} items={items} wishlisted={wishlisted} pending={pending} updating={updating} busy={busy} layout={layout}
        onCompare={({ item, store }, wishlisted) => compare(item, store, wishlisted)}
        today={today} collapsed={accordion && !expandedStores[brand.store]}
        onToggle={accordion ? () => toggleStore(brand.store) : undefined}
        onHistory={() => onHistory(brand.store)} onPause={() => onPause(brand.store)}
        onDetails={showDetails} />)}</div>
      : <section className="empty-state cart-empty">
        {scoped.length ? <Search size={32} strokeWidth={1.4} /> : <ShoppingBag size={32} strokeWidth={1.4} />}
        <h2>{scoped.length ? "No matching products" : tracking ? "No cart items synced yet" :
          paired ? "Choose a retailer to start" : "Bring your carts into Cartzz"}</h2>
        <p>{scoped.length ? "Try a different product, variant, or retailer name."
          : tracking ? "Open a cart on an enabled retailer’s site to sync its current items."
          : paired ? "Open Cartzz in Chrome or Brave and enable a retailer to sync its cart."
            : "Pair the extension in desktop Chrome to start syncing supported retailers."}</p>
        {scoped.length ? <button className="button outline" onClick={() => { setQuery(""); search.current?.focus(); }}>Clear search</button>
          : !paired && <button className="button primary" onClick={onConnect}>See pairing steps <ArrowRight size={17} /></button>}
      </section>}
    {details && <ProductDetails product={{ ...details, item: detailItem ?? details.item }} syncedAt={detailCart?.syncedAt ?? null}
      onClose={closeDetails} onCompare={() => compare(detailItem ?? details.item, details.store)} />}
    {comparison && <PriceComparison {...comparison} lists={savedLists} onSaved={onSaved} onClose={() => {
      setComparison(null);
      requestAnimationFrame(() => compareTrigger.current?.focus());
    }} />}
  </>;
}
