"use client";

import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight, Bookmark, BookmarkCheck, Check, Info, Loader2, MapPin, Pencil, Plus, Search, ShoppingBag, Star, X,
} from "lucide-react";
import { type Item, retailerName, storeCurrency } from "@/lib/cart";
import { agentEvent, type AgentStep, type ComparisonInput, type ComparisonMode, type LiveOffer } from "@/lib/comparison";
import { byRating, landedPaise, rankDeals } from "@/lib/deals";
import { deliveryLabel } from "@/lib/delivery";
import { formatMoney } from "@/lib/money";
import { AnimatedMoney, AnimatedNumber } from "@/components/ui/number-flow";
import type { SavedList, SavedOffer } from "@/lib/saved";
import { AgentStatus } from "./agent-status";
import { RetailerLogo } from "./brand";
import { ProductThumbnail } from "./product-thumbnail";

const clock = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const indiaDay = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Kolkata" });
const unavailable = "Live prices couldn’t be checked right now.";
const modes: { id: ComparisonMode; label: string; empty: string }[] = [
  { id: "exact", label: "Exact match", empty: "No store showed this exact item with a price we could confirm." },
  { id: "similar", label: "Similar", empty: "No other colours, sizes or storage options were found for this model." },
  { id: "used", label: "Second-hand", empty: "No used or refurbished listings for this item could be confirmed." },
];

type Phase = "running" | "done" | "failed";
type Sort = "price" | "delivery" | "saving" | "rating";
const sorts: { id: Sort; label: string }[] = [
  { id: "price", label: "Lowest price" }, { id: "delivery", label: "Fastest delivery" }, { id: "saving", label: "Biggest discount" },
  { id: "rating", label: "Top rated" },
];
const ratingCount = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });
const saving = (offer: LiveOffer) => offer.mrpPaise ? 1 - offer.pricePaise / offer.mrpPaise : 0;
type Failure = { message: string; canRetry: boolean; retryAt?: number };

function failureFor(response: Response): Failure {
  if (response.status === 401) return { message: "Sign in again to check live prices.", canRetry: false };
  if (response.status === 404) return { message: "This item is no longer available.", canRetry: false };
  if (response.status === 429) {
    const seconds = Number(response.headers.get("Retry-After"));
    return { message: "Price search limit reached.", canRetry: true,
      retryAt: Date.now() + (Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 60) * 1000 };
  }
  return { message: unavailable, canRetry: true };
}

function relativeDelivery(delivery: LiveOffer["delivery"]) {
  if (!delivery) return null;
  const today = indiaDay.format(new Date());
  const tomorrow = indiaDay.format(new Date(Date.now() + 86_400_000));
  if (delivery.from === delivery.to && delivery.from === today) return "Today";
  if (delivery.from === delivery.to && delivery.from === tomorrow) return "Tomorrow";
  return deliveryLabel(delivery);
}

function OfferImage({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
  return <span className="product-thumb" aria-hidden="true">
    {src && !failed
      ? <img src={src} alt="" width={256} height={256} loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onError={() => setFailed(true)} />
      : <ShoppingBag size={24} strokeWidth={1.5} />}
  </span>;
}

/** Streams one agent run (one mode, one search wording) and keeps its progress, offers and plan. */
function useAgentRun(request: ComparisonInput, mode: ComparisonMode, query: string | undefined, attempt: number) {
  const [steps, setSteps] = useState<AgentStep[]>([]);
  const [offers, setOffers] = useState<LiveOffer[]>([]);
  const [plan, setPlan] = useState<{ query: string; edited: boolean; identity?: string; kind?: "model" | "generic" }>();
  const [phase, setPhase] = useState<Phase>("running");
  const [failure, setFailure] = useState<Failure>();
  const [summary, setSummary] = useState<{ checked: number; found: number; cachedAt?: string }>();
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [finishedAt, setFinishedAt] = useState<number>();

  useEffect(() => {
    const abort = new AbortController();
    let finished = false;
    setSteps([]); setOffers([]); setPlan(undefined); setSummary(undefined);
    setFailure(undefined); setFinishedAt(undefined); setPhase("running"); setStartedAt(Date.now());
    const finish = (next: Phase, issue?: Failure) => {
      if (finished || abort.signal.aborted) return;
      finished = true;
      setPhase(next);
      setFailure(issue);
      setFinishedAt(Date.now());
    };
    const apply = (raw: string) => {
      if (!raw.trim()) return;
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { return; }
      const event = agentEvent.safeParse(parsed);
      if (!event.success || abort.signal.aborted) return;
      const data = event.data;
      if (data.type === "step") {
        setSteps(current => {
          const index = current.findIndex(step => step.id === data.id);
          if (index < 0) return [...current, data];
          const next = current.slice();
          next[index] = data;
          return next;
        });
      } else if (data.type === "offer") {
        if ((data.offer.priceCurrency ?? "INR") !== storeCurrency(request.store)) return;
        setOffers(current => [...current.filter(offer => offer.id !== data.offer.id), data.offer]);
      } else if (data.type === "plan") {
        setPlan({ query: data.query, edited: data.edited, identity: data.identity, kind: data.kind });
      } else if (data.type === "done") {
        setSummary({ checked: data.checked, found: data.found, cachedAt: data.cachedAt });
        finish("done");
      } else {
        finish("failed", { message: data.message, canRetry: true });
      }
    };
    // Deferred so React's development double-mount cancels the first run before it costs a search.
    const start = setTimeout(async () => {
      try {
        const response = await fetch("/api/compare", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
          // A retry or a new search wording checks the stores again rather than replaying a recent result.
          body: JSON.stringify({ ...request, mode, ...(query ? { query } : {}), ...(attempt ? { fresh: true } : {}) }),
          signal: abort.signal,
        });
        if (!response.ok || !response.body) return finish("failed", failureFor(response));
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += value;
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          lines.forEach(apply);
        }
        apply(buffer);
        finish("failed", { message: "The price check ended early. Try again.", canRetry: true });
      } catch {
        finish("failed", { message: unavailable, canRetry: true });
      }
    }, 0);
    return () => { clearTimeout(start); abort.abort(); };
  }, [request, mode, query, attempt]);

  return { steps, offers, plan, phase, failure, summary, startedAt, finishedAt };
}

function toSaved(offer: LiveOffer, mode: ComparisonMode, item: Item, request: ComparisonInput): SavedOffer {
  return {
    title: offer.title, store: offer.store, url: offer.url, imageUrl: offer.imageUrl, pricePaise: offer.pricePaise,
    priceCurrency: offer.priceCurrency,
    mrpPaise: offer.mrpPaise, condition: offer.condition, variant: offer.variant, location: offer.location,
    deliveryText: offer.deliveryText, delivery: offer.delivery, checkedAt: offer.checkedAt, mode,
    foundFor: item.name.slice(0, 220), foundIn: request.store,
  };
}

function SaveButton({ offer, lists, onSave }: {
  offer: LiveOffer; lists: SavedList[];
  onSave: (target: { listId: string } | { newList: string }) => Promise<string | null>;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const menu = useRef<HTMLDivElement>(null);
  const savedIn = lists.filter(list => list.items.some(entry => entry.url === offer.url));

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !menu.current?.contains(event.target as Node)) {
        // Escape closes only this menu, not the whole price dialog.
        if (event instanceof KeyboardEvent) { event.preventDefault(); event.stopPropagation(); }
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close, true);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close, true); };
  }, [open]);

  async function save(target: { listId: string } | { newList: string }) {
    setPending(true);
    setError(undefined);
    const problem = await onSave(target);
    setPending(false);
    if (problem) setError(problem);
    else { setOpen(false); setName(""); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) void save({ newList: name.trim() });
  }

  return <div className="lc-save" ref={menu}>
    <button type="button" className={"button outline lc-save-button" + (savedIn.length ? " saved" : "")}
      aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(value => !value)}>
      {savedIn.length ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
      {savedIn.length ? "Saved" : "Save"}
    </button>
    {open && <div className="lc-save-menu" role="group" aria-label="Save to a list">
      <p>Save to a list</p>
      {lists.length > 0 && <ul>{lists.map(list => {
        const here = savedIn.includes(list);
        return <li key={list.id}><button type="button" disabled={pending}
          onClick={() => void save({ listId: list.id })}>
          {here ? <Check size={14} aria-hidden="true" /> : <Bookmark size={14} aria-hidden="true" />}
          <span>{list.name}</span><small>{here ? "Update" : <AnimatedNumber value={list.items.length} />}</small>
        </button></li>;
      })}</ul>}
      <form onSubmit={submit}>
        <input value={name} maxLength={60} placeholder={lists.length ? "New list name" : "Name your first list"}
          aria-label="New list name" onChange={event => setName(event.target.value)} autoFocus={!lists.length} />
        <button type="submit" className="button primary" disabled={pending || !name.trim()}>
          {pending ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}Create</button>
      </form>
      {error && <small className="lc-save-error" role="alert">{error}</small>}
    </div>}
  </div>;
}

function ModeRun({ item, request, mode, hidden, lists, onSaved, onCount, wishlisted }: {
  item: Item; request: ComparisonInput; mode: ComparisonMode; hidden: boolean; lists: SavedList[]; wishlisted: boolean;
  onSaved: () => Promise<void> | void; onCount: (mode: ComparisonMode, count: number | null) => void;
}) {
  const [query, setQuery] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [retryPending, setRetryPending] = useState(false);
  const run = useAgentRun(request, mode, query, attempt);
  const { steps, offers, plan, phase, failure, summary } = run;

  useEffect(() => {
    if (phase !== "running") return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [phase]);
  useEffect(() => { setExpanded(phase === "failed"); }, [phase]);
  useEffect(() => { onCount(mode, phase === "running" ? null : offers.length); }, [mode, phase, offers.length, onCount]);
  const retryAt = failure?.retryAt;
  useEffect(() => {
    setRetryPending(Boolean(retryAt));
    if (!retryAt) return;
    const timer = setTimeout(() => setRetryPending(false), Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [retryAt]);

  const [sort, setSort] = useState<Sort>("price");
  const cartPrice = item.pricePaise;
  // Ranked by what the shopper pays (price plus any stated delivery charge); prices far below every other store
  // are flagged as possible fake shops and never shown as the cheapest.
  const { sorted, suspicious, cheapest } = useMemo(() => rankDeals(offers, cartPrice, mode), [offers, cartPrice, mode]);
  const ordered = useMemo(() => sort === "price" ? sorted : sorted.slice().sort((a, b) => sort === "delivery"
    ? (a.delivery?.from ?? "9999").localeCompare(b.delivery?.from ?? "9999") || landedPaise(a) - landedPaise(b)
    : sort === "rating" ? byRating(a, b)
    : saving(b) - saving(a) || landedPaise(a) - landedPaise(b)), [sorted, sort]);
  const inStock = sorted.filter(offer => offer.stock !== "out_of_stock" && !suspicious.has(offer.id));
  const fastest = mode === "exact" ? inStock.filter(offer => offer.delivery)
    .sort((a, b) => a.delivery!.from.localeCompare(b.delivery!.from) || landedPaise(a) - landedPaise(b))[0] : undefined;
  const generic = plan?.kind === "generic";
  const seconds = Math.max(0, Math.round(((run.finishedAt ?? now) - run.startedAt) / 1000));
  const pages = steps.filter(step => step.kind === "page");
  const empty = modes.find(entry => entry.id === mode)!.empty;

  let headline: string;
  if (phase === "running") headline = "";
  else if (phase === "failed") headline = failure?.message ?? unavailable;
  else headline = `Cartfolio checked ${pages.length} ${pages.length === 1 ? "page" : "pages"} · ${summary?.found ?? 0} ${
    summary?.found === 1 ? "result" : "results"}`;

  function search(event: FormEvent) {
    event.preventDefault();
    const next = draft.trim().replace(/\s+/g, " ");
    if (next.length < 2) return;
    setEditing(false);
    setQuery(next);
    setAttempt(value => value + 1);
  }

  async function save(offer: LiveOffer, target: { listId: string } | { newList: string }) {
    try {
      const response = await fetch("/api/saved/add", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...target, offer: toSaved(offer, mode, item, request) }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null) as { error?: string } | null;
        return data?.error ?? "Couldn’t save this item. Try again.";
      }
      await onSaved();
      return null;
    } catch {
      return "Couldn’t reach Cartfolio. Check your connection.";
    }
  }

  const originalPrice = wishlisted ? "wishlisted price" : "cart price";
  const cheapestTotal = cheapest ? landedPaise(cheapest) : 0;
  const cheapestNote = cartPrice === null ? "Live price"
    : cheapest && cheapestTotal < cartPrice ? formatMoney(cartPrice - cheapestTotal, item.priceCurrency) + " less than your " + originalPrice
    : cheapest && cheapestTotal > cartPrice ? "Your " + originalPrice + " is lower" : "Same as your " + originalPrice;

  return <div role="tabpanel" id={"lc-panel-" + mode} aria-labelledby={"lc-tab-" + mode} hidden={hidden} className="lc-mode">
    <div className="lc-query">
      {editing ? <form className="lc-query-form" onSubmit={search}>
        <Search size={15} aria-hidden="true" />
        <input value={draft} maxLength={200} aria-label="Search wording" autoFocus
          onChange={event => setDraft(event.target.value)} />
        <button type="submit" className="button primary" disabled={draft.trim().length < 2}>Search</button>
        <button type="button" className="icon-button" aria-label="Cancel editing" onClick={() => setEditing(false)}><X size={16} /></button>
      </form> : <>
        <Search size={15} aria-hidden="true" />
        <span className="lc-query-copy">
          <span className="lc-query-label">{plan?.edited ? "Your search" : "Searching for"}</span>
          <strong>{plan?.query ?? (phase === "running" ? "Working out the best search wording…" : item.name)}</strong>
          {plan?.identity && !plan.edited && <small>{plan.identity}</small>}
        </span>
        <button type="button" className="button outline lc-query-edit" disabled={!plan && phase === "running"}
          onClick={() => { setDraft(plan?.query ?? item.name); setEditing(true); }}><Pencil size={14} />Edit</button>
        {query && <button type="button" className="plain-link lc-query-reset"
          onClick={() => { setQuery(undefined); setAttempt(value => value + 1); }}>Use suggested</button>}
      </>}
    </div>

    <AgentStatus id={"agent-steps-" + mode} steps={steps} phase={phase} headline={headline} seconds={seconds}
      expanded={expanded} onToggle={() => setExpanded(value => !value)} live={!hidden}>
      {phase === "failed" && failure?.canRetry && <div className="agent-retry">
        {retryPending && retryAt && <small>Try again after {new Date(retryAt).toLocaleTimeString([], {
          hour: "numeric", minute: "2-digit", second: "2-digit" })}.</small>}
        <button type="button" className="button outline" disabled={retryPending}
          onClick={() => setAttempt(value => value + 1)}>Try again</button>
      </div>}
    </AgentStatus>

    {cheapest && <div className="lc-highlights">
      <a className="lc-highlight cheapest" href={cheapest.url} target="_blank" rel="noreferrer">
        <small>{mode === "used" ? "Lowest second-hand price" : mode === "similar"
          ? (generic ? "Cheapest similar product" : "Cheapest variant") : "Cheapest"}</small>
        <strong><AnimatedMoney minor={cheapestTotal} currency={cheapest.priceCurrency} /> <span>at {cheapest.store}</span></strong>
        <span className="lc-highlight-note">{mode === "similar" && cheapest.variant ? cheapest.variant + " · " : ""}
          {cheapest.shippingPaise ? "Incl. " + formatMoney(cheapest.shippingPaise, cheapest.priceCurrency) + " delivery · " : ""}{cheapestNote}</span>
      </a>
      {mode === "exact" ? <div className={"lc-highlight fastest" + (fastest ? "" : " empty")}>
        <small>Fastest delivery</small>
        {fastest ? <>
          <strong>{relativeDelivery(fastest.delivery)} <span>from {fastest.store}</span></strong>
          <span className="lc-highlight-note"><AnimatedMoney minor={fastest.pricePaise} currency={fastest.priceCurrency} /> · as shown on the store page</span>
        </> : <span className="lc-highlight-note">{phase === "running" ? "Looking for delivery dates…"
          : "No store showed a delivery date without a delivery address."}</span>}
      </div> : <div className="lc-highlight fastest empty">
        <small>{mode === "used" ? "Before you buy" : generic ? "Similar products found" : "Variants found"}</small>
        <span className="lc-highlight-note">{mode === "used"
          ? "Second-hand listings change fast. Check the condition, warranty and seller before paying."
          : generic ? `${sorted.length} ${sorted.length === 1 ? "product" : "products"} from ${
            new Set(sorted.map(offer => offer.store)).size} ${new Set(sorted.map(offer => offer.store)).size === 1 ? "store" : "stores"}`
          : `${new Set(sorted.map(offer => offer.variant ?? offer.title)).size} other ${sorted.length === 1 ? "option" : "options"} of this model`}</span>
      </div>}
    </div>}

    {(offers.length > 1 || (offers.length && phase !== "running")) && <div className="lc-toolbar">
      <span className="lc-toolbar-count"><AnimatedNumber value={offers.length} /> {offers.length === 1 ? "result" : "results"}
        {phase === "running" && " so far"}</span>
      <div className="lc-sort" role="group" aria-label="Sort results">
        {sorts.filter(entry => entry.id !== "delivery" || mode === "exact").map(entry =>
          <button key={entry.id} type="button" aria-pressed={sort === entry.id}
            disabled={(entry.id === "delivery" && !offers.some(offer => offer.delivery))
              || (entry.id === "rating" && !offers.some(offer => offer.rating))}
            onClick={() => setSort(entry.id)}>{entry.label}</button>)}
      </div>
    </div>}

    <ul className="lc-results" aria-label="Results by store" aria-busy={phase === "running"}>
      {ordered.map(offer => {
        const when = relativeDelivery(offer.delivery);
        const off = offer.mrpPaise ? Math.round((1 - offer.pricePaise / offer.mrpPaise) * 100) : 0;
        return <li key={offer.id} className={"product-card compare-card compare-offer-card lc-card" +
          (offer === cheapest ? " is-cheapest" : "")}>
          <OfferImage src={offer.imageUrl} />
          <div className="product-copy">
            <span className="lc-badges">
              {offer === cheapest && <span className="lc-badge cheapest">Cheapest</span>}
              {offer === fastest && <span className="lc-badge fastest">Fastest</span>}
              {suspicious.has(offer.id) && <span className="lc-badge warning"
                title="Much lower than the other stores and your cart. Fake shops often do this, so check the seller before paying.">
                Unusually low price</span>}
              {offer.condition !== "new" && <span className={"lc-badge " + offer.condition}>
                {offer.condition === "used" ? "Used" : "Refurbished"}</span>}
              {offer.cartStore && mode === "exact" && <span className="lc-badge cart">{wishlisted ? "Wishlist store" : "Your cart store"}</span>}
            </span>
            <h3><a href={offer.url} target="_blank" rel="noreferrer" title={offer.title}>{offer.title}</a></h3>
            <p className="variant"><RetailerLogo url={offer.url} />{offer.store}{offer.seller && offer.seller.toLowerCase() !== offer.store.toLowerCase()
              && <span className="lc-seller"> · Sold by {offer.seller}</span>}</p>
            {offer.rating && <p className="lc-rating" title="Rating from the store page's product data">
              <Star size={12} aria-hidden="true" /><strong>{offer.rating.value.toFixed(1)}</strong>
              <span>({ratingCount.format(offer.rating.count)} {offer.rating.count === 1 ? "rating" : "ratings"})</span></p>}
            {offer.variant && <p className="lc-variant">{offer.variant}</p>}
            {offer.location && <p className="lc-location"><MapPin size={12} aria-hidden="true" />{offer.location}</p>}
          </div>
          <div className="compare-price">
            <strong><AnimatedMoney minor={offer.pricePaise} currency={offer.priceCurrency} /></strong>
            {offer.mrpPaise && <small><s><AnimatedMoney minor={offer.mrpPaise} currency={offer.priceCurrency} /></s>{off > 0 && <> · <AnimatedNumber value={off} suffix="%" /> off</>}</small>}
            {offer.shippingPaise === 0 && <small className="lc-shipping" title={"The page says: “" + offer.shippingText + "”"}>
              Free delivery</small>}
            {!!offer.shippingPaise && <small className="lc-shipping" title={"The page says: “" + offer.shippingText + "”"}>
              + <AnimatedMoney minor={offer.shippingPaise} currency={offer.priceCurrency} /> delivery ·{" "}
              <AnimatedMoney minor={landedPaise(offer)} currency={offer.priceCurrency} /> total</small>}
            {offer.offerPricePaise && <small className="lc-offer" title={"The page says: “" + offer.offerText + "”"}>
              With offers <AnimatedMoney minor={offer.offerPricePaise} currency={offer.priceCurrency} /></small>}
            {offer.stock === "out_of_stock" && <small className="lc-stock">Out of stock</small>}
          </div>
          <p className={"compare-card-delivery" + (when ? " has-delivery" : "")}>
            {when ? <>Delivery · {when}<small>“{offer.deliveryText}” · store’s default location</small></>
              : offer.deliveryText ? offer.deliveryText
              : offer.condition === "used" ? "Arrange pickup or delivery with the seller" : "Delivery estimate unavailable"}
          </p>
          <div className="lc-actions">
            <a className="button outline lc-open" href={offer.url} target="_blank" rel="noreferrer">
              View <ArrowUpRight size={15} />
            </a>
            <SaveButton offer={offer} lists={lists} onSave={target => save(offer, target)} />
          </div>
        </li>;
      })}
      {phase === "running" && offers.length < 3 && [0, 1, 2].slice(offers.length).map(index =>
        <li key={"skeleton-" + index} className="product-card compare-card lc-card lc-skeleton" aria-hidden="true">
          <span /><span /><span /><span />
        </li>)}
      {phase !== "running" && !offers.length && <li className="product-card compare-card lc-card lc-empty">
        <p>{phase === "failed" ? failure?.message ?? unavailable : empty}</p>
        {phase === "done" && <button type="button" className="button outline"
          onClick={() => { setDraft(plan?.query ?? item.name); setEditing(true); }}><Pencil size={14} />Edit search</button>}
      </li>}
    </ul>

    <footer className="lc-footnote">
      <Info size={14} aria-hidden="true" />
      <p>{phase === "done" && run.finishedAt ? `Read from each page at ${clock.format(summary?.cachedAt
          ? new Date(summary.cachedAt) : run.finishedAt)}, as a signed-out shopper at the store’s default location. `
        : "Prices are read as a signed-out shopper at each store’s default location. "}
        Account offers and delivery to your address can differ.{" "}
        {mode === "used" ? "Check the condition, seller and price before you pay." : "Confirm at checkout."}
        {phase === "done" && summary?.cachedAt && <>{" "}<button type="button" className="lc-recheck"
          onClick={() => setAttempt(value => value + 1)}>Check prices again</button></>}</p>
    </footer>
  </div>;
}

export function PriceComparison({ item, request, lists, onSaved, onClose, wishlisted }: {
  item: Item; request: ComparisonInput; lists: SavedList[]; onSaved: () => Promise<void> | void; onClose: () => void; wishlisted: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<ComparisonMode>("exact");
  // A tab's search starts the first time it's opened and keeps its results while you switch tabs.
  const [started, setStarted] = useState<ComparisonMode[]>(["exact"]);
  const [counts, setCounts] = useState<Partial<Record<ComparisonMode, number | null>>>({});
  const tabs = useRef<Partial<Record<ComparisonMode, HTMLButtonElement | null>>>({});

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  const onCount = useMemo(() => (which: ComparisonMode, count: number | null) =>
    setCounts(current => current[which] === count ? current : { ...current, [which]: count }), []);

  function open(next: ComparisonMode) {
    setMode(next);
    setStarted(current => current.includes(next) ? current : [...current, next]);
  }

  function keyNav(event: React.KeyboardEvent) {
    const index = modes.findIndex(entry => entry.id === mode);
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = modes[(index + step + modes.length) % modes.length].id;
    open(next);
    tabs.current[next]?.focus();
  }

  return <dialog ref={dialog} className="product-details price-comparison live-compare"
    aria-labelledby="live-compare-title" onClose={onClose}>
    <header className="lc-head">
      <ProductThumbnail item={item} />
      <div>
        <h2 id="live-compare-title">{item.name}</h2>
        <p>{item.variant && <>{item.variant} · </>}In your {retailerName(request.store)} {wishlisted ? "wishlist" : "cart"}
          {item.pricePaise !== null && <> · <strong><AnimatedMoney minor={item.pricePaise} currency={item.priceCurrency} /></strong></>}</p>
      </div>
      <button type="button" className="icon-button" aria-label="Close price comparison"
        onClick={() => dialog.current?.close()}><X size={20} /></button>
    </header>

    <div className="lc-tabs" role="tablist" aria-label="What to search for" onKeyDown={keyNav}
      style={{ "--tab": modes.findIndex(entry => entry.id === mode) } as React.CSSProperties}>
      {modes.map(entry => {
        const count = counts[entry.id];
        return <button key={entry.id} type="button" role="tab" id={"lc-tab-" + entry.id}
          ref={element => { tabs.current[entry.id] = element; }}
          aria-selected={mode === entry.id} aria-controls={"lc-panel-" + entry.id} tabIndex={mode === entry.id ? 0 : -1}
          className="lc-tab" onClick={() => open(entry.id)}>
          {entry.label}
          {started.includes(entry.id) && (count === null || count === undefined
            ? <Loader2 size={12} className="spin" aria-label="Searching" />
            : <span className="lc-tab-count"><AnimatedNumber value={count} /></span>)}
        </button>;
      })}
    </div>

    {modes.filter(entry => started.includes(entry.id)).map(entry =>
      <ModeRun key={entry.id} item={item} request={request} mode={entry.id} hidden={mode !== entry.id}
        lists={lists} onSaved={onSaved} onCount={onCount} wishlisted={wishlisted} />)}
  </dialog>;
}
