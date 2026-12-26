"use client";

import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { CalendarDays, Check, ChevronDown, CircleAlert, History as HistoryIcon, Minus, Plus, ArrowLeftRight, Store } from "lucide-react";
import { type Cart, type CartStore, type History, type HistoryPage, type HistoryScope,
  flipkartProductSearch, isAmazonStore, retailerName, retailerProductUrl, storeBrand } from "@/lib/cart";
import { deliveryLabel } from "@/lib/delivery";
import { StoreMark } from "./cart-workspace";
import { ProductThumbnail } from "./product-thumbnail";

const historyDay = new Intl.DateTimeFormat("en-IN", { dateStyle: "full", timeZone: "Asia/Kolkata" });
const historyTime = new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: "Asia/Kolkata" });
const eventType = {
  added: { label: "Added", Icon: Plus },
  removed: { label: "Removed", Icon: Minus },
  quantity: { label: "Quantity changed", Icon: ArrowLeftRight }
};
const amazonMarket = {
  amazon: "India", "amazon-us": "US", "amazon-ca": "Canada", "amazon-uk": "UK",
  "amazon-de": "Germany", "amazon-ae": "UAE"
};

function HistoryTimeline({ entries, carts }: { entries: History[]; carts: Cart[] }) {
  const days = new Map<string, History[]>();
  const knownLinks = new Map<string, string>();
  for (const cart of carts) {
    for (const item of cart.items) {
      const url = retailerProductUrl(item, cart.store);
      if (url) knownLinks.set(cart.store + ":" + item.key, url);
    }
  }
  const sorted = [...entries].sort((a, b) => b.observedAt.localeCompare(a.observedAt));
  for (const entry of sorted) {
    const key = entry.store + ":" + entry.item.key;
    const url = retailerProductUrl(entry.item, entry.store);
    if (url && !knownLinks.has(key)) knownLinks.set(key, url);
    const day = historyDay.format(new Date(entry.observedAt));
    const group = days.get(day);
    if (group) group.push(entry);
    else days.set(day, [entry]);
  }
  return <div className="history-timeline">{Array.from(days, ([day, group]) => <section key={day}>
    <h3><CalendarDays size={16} aria-hidden="true" />{day}</h3>
    <ol className="history-events">{group.map(entry => {
      const { label, Icon } = eventType[entry.kind];
      const href = retailerProductUrl(entry.item, entry.store) ?? knownLinks.get(entry.store + ":" + entry.item.key);
      const search = !href && entry.store === "flipkart" ? flipkartProductSearch(entry.item.name) : undefined;
      const retailer = isAmazonStore(entry.store) ? "Amazon " + amazonMarket[entry.store] : retailerName(entry.store);
      const quantity = entry.kind === "quantity" && entry.previousQuantity !== null
        ? entry.previousQuantity + " → " + entry.item.quantity : "Qty " + entry.item.quantity;
      return <li key={entry.id}>
        <ProductThumbnail item={entry.item} />
        <div className="history-item"><strong>{href || search
          ? <a className="retailer-product-link" href={href ?? search} target="_blank" rel="noreferrer"
              title={search ? "Search Flipkart for " + entry.item.name : entry.item.name}>{entry.item.name}</a>
          : entry.item.name}</strong>
          <div className="history-item-meta">
            <span className="history-retailer"><StoreMark store={entry.store} />{retailer}</span>
            {entry.item.variant && <span>{entry.item.variant}</span>}
            {entry.item.delivery && <span>Expected {deliveryLabel(entry.item.delivery)}</span>}
          </div>
        </div>
        <div className="history-change">
          <span className={"history-event " + entry.kind}><Icon size={14} aria-hidden="true" />{label}</span>
          <span className="history-quantity">{quantity}</span>
        </div>
        <time dateTime={entry.observedAt}>{historyTime.format(new Date(entry.observedAt))}</time>
      </li>;
    })}</ol>
  </section>)}</div>;
}

type LoadHistory = (scope: HistoryScope, before?: string) => Promise<HistoryPage>;

function HistoryFeed({ scope, carts, paired, loadHistory, onConnect }: {
  scope: HistoryScope; carts: Cart[]; paired: boolean; loadHistory: LoadHistory; onConnect: () => void;
}) {
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [error, setError] = useState("");
  const [moreError, setMoreError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, retry] = useState(0);
  const synced = carts.filter(cart => scope === "all" || storeBrand(cart.store) === scope)
    .map(cart => cart.syncedAt ?? "").join("|");

  useEffect(() => {
    let active = true;
    setError("");
    loadHistory(scope).then(latest => {
      if (!active) return;
      setPage(previous => {
        if (!previous?.entries.length) return latest;
        const newest = BigInt(previous.entries[0].id);
        const additions = latest.entries.filter(entry => BigInt(entry.id) > newest);
        // An entire page can arrive while the tab is idle. Use its cursor so no page is skipped.
        if (additions.length === latest.entries.length && latest.next) return latest;
        return additions.length ? { entries: [...additions, ...previous.entries], next: previous.next } : previous;
      });
    }).catch((error: Error) => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [scope, synced, loadHistory, attempt]);

  async function loadEarlier() {
    const cursor = page?.next;
    if (!cursor) return;
    setMoreError("");
    setLoadingMore(true);
    try {
      const earlier = await loadHistory(scope, cursor);
      setPage(current => current?.next === cursor
        ? { entries: [...current.entries, ...earlier.entries], next: earlier.next } : current);
    } catch (error) { setMoreError((error as Error).message); }
    finally { setLoadingMore(false); }
  }

  if (!page && !error) return <p className="history-feedback" role="status">Loading history…</p>;
  return <>
    {error && <div className="history-feedback" role="alert"><CircleAlert size={17} /> <span>{error}</span>
      <button className="button outline" onClick={() => retry(count => count + 1)}>Try again</button></div>}
    {page && (page.entries.length
      ? <HistoryTimeline entries={page.entries} carts={carts} />
      : <div className="history-empty">
        <span className="history-empty-icon"><HistoryIcon size={24} aria-hidden="true" /></span>
        <h3>{scope === "all" ? "No cart activity yet" : "No cart activity for " + retailerName(scope)}</h3>
        <p>{paired ? "Changes appear here as Cartzz syncs your shopping carts." : "Connect Chrome to start recording activity from your shopping carts."}</p>
        {!paired && <button className="button outline" onClick={onConnect}>Connect Chrome</button>}
      </div>)}
    {moreError && <p className="history-feedback" role="alert"><CircleAlert size={17} /> {moreError}</p>}
    {page?.next && <div className="history-more">
      <button className="button outline" disabled={loadingMore} onClick={() => void loadEarlier()}>
        {loadingMore ? "Loading…" : "Load earlier changes"}<ChevronDown size={16} aria-hidden="true" />
      </button>
    </div>}
  </>;
}

function RetailerFilterLabel({ scope }: { scope: HistoryScope }) {
  return <>
    {scope === "all" ? <span className="store-mark history-filter-all" aria-hidden="true"><Store size={16} /></span>
      : <StoreMark store={scope} />}
    <span className="history-filter-name">{scope === "all" ? "All retailers" : retailerName(scope)}</span>
  </>;
}

function RetailerFilter({ scope, stores, onScope }: {
  scope: HistoryScope; stores: CartStore[]; onScope: (scope: HistoryScope) => void;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const filter = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef({ text: "", time: 0 });
  const options: HistoryScope[] = ["all", ...stores];

  useEffect(() => {
    if (!open) return;
    search.current = { text: "", time: 0 };
    list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !filter.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  function close() {
    trigger.current?.focus();
    setOpen(false);
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Tab") {
      close();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
    const current = buttons.findIndex(button => button === document.activeElement);
    let next: HTMLButtonElement | undefined;
    switch (event.key) {
      case "ArrowDown": next = buttons[Math.min(current + 1, buttons.length - 1)]; break;
      case "ArrowUp": next = buttons[Math.max(current - 1, 0)]; break;
      case "Home": next = buttons[0]; break;
      case "End": next = buttons.at(-1); break;
      default: {
        if (event.key.length !== 1 || event.key === " " || event.altKey || event.ctrlKey || event.metaKey) return;
        const now = Date.now();
        const key = event.key.toLocaleLowerCase();
        const prefix = now - search.current.time < 500 ? search.current.text + key : key;
        search.current = { text: prefix, time: now };
        const repeated = [...prefix].every(letter => letter === key);
        const start = Math.max(0, current + (repeated ? 1 : 0));
        next = [...buttons.slice(start), ...buttons.slice(0, start)]
          .find(button => button.querySelector(".history-filter-name")?.textContent?.toLocaleLowerCase()
            .startsWith(repeated ? key : prefix));
      }
    }
    event.preventDefault();
    next?.focus();
  }

  return <div className="history-filter" ref={filter} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button className="history-filter-trigger" type="button" ref={trigger} aria-haspopup="listbox"
      aria-expanded={open} aria-controls={listId} aria-label={"Filter by retailer, " + (scope === "all" ? "All retailers" : retailerName(scope))}
      onClick={() => setOpen(value => !value)}
      onKeyDown={event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setOpen(true);
        }
      }}>
      <RetailerFilterLabel scope={scope} />
      <ChevronDown className="history-filter-chevron" size={16} aria-hidden="true" />
    </button>
    <div id={listId} className="history-filter-list" ref={list} role="listbox" aria-label="Filter by retailer"
      hidden={!open} onKeyDown={navigate}>
      {options.map(option => <button key={option} type="button" className="history-filter-option" role="option"
        aria-selected={option === scope} tabIndex={-1} onClick={() => { close(); onScope(option); }}>
        <RetailerFilterLabel scope={option} />
        {option === scope && <Check className="history-filter-check" size={16} aria-hidden="true" />}
      </button>)}
    </div>
  </div>;
}

export function CartHistory({ scope, carts, paired, loadHistory, onScope, onConnect }: {
  scope: HistoryScope; carts: Cart[]; paired: boolean; loadHistory: LoadHistory;
  onScope: (scope: HistoryScope) => void; onConnect: () => void;
}) {
  const stores = new Set<CartStore>(carts.filter(cart => cart.syncedAt || cart.items.length).map(cart => storeBrand(cart.store)));
  if (scope !== "all") stores.add(scope);
  const options = [...stores].sort((a, b) => retailerName(a).localeCompare(retailerName(b)));
  return <div className="history-page">
    <header className="page-title history-title"><h1>Cart history</h1>
      <p>See what you added, removed, or changed across your retailers.</p></header>
    <section className="history-panel" aria-labelledby="history-heading">
      <div className="history-toolbar">
        <div><h2 id="history-heading" aria-live="polite">{scope === "all" ? "All activity" : retailerName(scope) + " activity"}</h2>
          <p>Newest changes first <span aria-hidden="true">·</span> India time (IST)</p>
        </div>
        <RetailerFilter scope={scope} stores={options} onScope={onScope} />
      </div>
      <HistoryFeed key={scope} scope={scope} carts={carts} paired={paired} loadHistory={loadHistory} onConnect={onConnect} />
    </section>
  </div>;
}
