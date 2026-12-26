"use client";

import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight, ScanLine, Layers, RefreshCw, ArrowUpRight, Bookmark, BookmarkCheck, Check, Info, Loader2, MapPin, Pencil, Plus, Search, ShoppingBag, Star, X,
} from "lucide-react";
import { type Item, type PriceCurrency, retailerName, storeCurrency } from "@/lib/cart";
import { agentEvent, comparisonMarket, conditionLabel, type AgentLead, type AgentStep, type ComparisonInput, type ComparisonMode, type LiveOffer } from "@/lib/comparison";
import { byRating, landedPaise, rankDeals } from "@/lib/deals";
import { deliveryLabel } from "@/lib/delivery";
import { formatMoney } from "@/lib/money";
import { AnimatedMoney, AnimatedNumber } from "@/components/ui/number-flow";
import { resaleLinks } from "@/lib/resale";
import type { SavedList, SavedOffer } from "@/lib/saved";
import { AgentStatus } from "./agent-status";
import { RetailerLogo } from "./brand";
import { ProductThumbnail } from "./product-thumbnail";

const zones: Record<string, string> = { INR: "Asia/Kolkata", CAD: "America/Toronto", USD: "America/New_York",
  GBP: "Europe/London", EUR: "Europe/Berlin", AED: "Asia/Dubai", RUB: "Europe/Moscow" };
const stockLabel = { in_stock: "In stock", unknown: "Availability unknown", preorder: "Preorder",
  backorder: "Backorder", out_of_stock: "Out of stock" };
const unavailable = "Live prices couldn’t be checked right now.";
const modes: { id: ComparisonMode; label: string; empty: string }[] = [
  { id: "exact", label: "Exact match", empty: "No store showed this exact item with a price we could confirm." },
  { id: "similar", label: "Similar", empty: "No compatible alternatives were confirmed. Try a broader product type or remove optional features." },
  { id: "used", label: "Second-hand", empty: "No used or refurbished listings for this item could be confirmed." },
];

type Phase = "running" | "done" | "failed";
type Sort = "recommended" | "price" | "delivery" | "saving" | "rating";
const sorts: { id: Sort; label: string }[] = [
  { id: "recommended", label: "Recommended" }, { id: "price", label: "Lowest price" }, { id: "delivery", label: "Fastest delivery" }, { id: "saving", label: "Biggest discount" },
  { id: "rating", label: "Top rated" },
];
const ratingCount = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });
const saving = (offer: LiveOffer) => offer.mrpPaise ? 1 - offer.pricePaise / offer.mrpPaise : 0;
type Failure = { message: string; canRetry: boolean; retryAt?: number };

function failureFor(response: Response, sample: boolean): Failure {
  if (response.status === 401 && !sample) return { message: "Sign in again to check live prices.", canRetry: false };
  if (response.status === 404) return { message: "This item is no longer available.", canRetry: false };
  if (response.status === 429) {
    const seconds = Number(response.headers.get("Retry-After"));
    return { message: "Price search limit reached.", canRetry: true,
      retryAt: Date.now() + (Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 60) * 1000 };
  }
  return { message: unavailable, canRetry: true };
}

function relativeDelivery(delivery: LiveOffer["delivery"], timeZone: string) {
  if (!delivery) return null;
  const day = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone });
  const today = day.format(new Date());
  const tomorrow = day.format(new Date(Date.now() + 86_400_000));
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
function useAgentRun(request: ComparisonInput, mode: ComparisonMode, currency: PriceCurrency, query: string | undefined,
  attempt: number, sample: boolean) {
  const [steps, setSteps] = useState<AgentStep[]>([]);
  const [offers, setOffers] = useState<LiveOffer[]>([]);
  const [leads, setLeads] = useState<AgentLead[]>([]);
  const [plan, setPlan] = useState<{ query: string; edited: boolean; identity?: string; kind?: "model" | "generic"; brand?: string; alternatives?: string[] }>();
  const [phase, setPhase] = useState<Phase>("running");
  const [failure, setFailure] = useState<Failure>();
  const [summary, setSummary] = useState<{ checked: number; found: number; cachedAt?: string; partial?: boolean; rejected?: number }>();
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [finishedAt, setFinishedAt] = useState<number>();

  useEffect(() => {
    const abort = new AbortController();
    let finished = false;
    setSteps([]); setOffers([]); setLeads([]); setPlan(undefined); setSummary(undefined);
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
        if ((data.offer.priceCurrency ?? "INR") !== currency) return;
        setOffers(current => [...current.filter(offer => offer.id !== data.offer.id), data.offer]);
      } else if (data.type === "lead") {
        setLeads(current => [...current.filter(lead => lead.url !== data.url), data]);
      } else if (data.type === "plan") {
        setPlan({ query: data.query, edited: data.edited, identity: data.identity, kind: data.kind,
          brand: data.brand, alternatives: data.alternatives });
      } else if (data.type === "done") {
        setSummary(data);
        finish("done");
      } else {
        finish("failed", { message: data.message, canRetry: true });
      }
    };
    // Deferred so React's development double-mount cancels the first run before it costs a search.
    const start = setTimeout(async () => {
      try {
        const search = sample ? { product: request.itemKey, mode } : { ...request, mode, ...(query ? { query } : {}) };
        const response = await fetch(sample ? "/api/try/compare" : "/api/compare", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
          // A retry or a new search wording checks the stores again rather than replaying a recent result.
          body: JSON.stringify({ ...search, ...(attempt ? { fresh: true } : {}) }),
          signal: abort.signal,
        });
        if (!response.ok || !response.body) return finish("failed", failureFor(response, sample));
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
  }, [request, mode, currency, query, attempt, sample]);

  return { steps, offers, leads, plan, phase, failure, summary, startedAt, finishedAt };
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

function ModeRun({ item, request, mode, hidden, lists, onSaved, onCount, onTry, wishlisted, sample }: {
  item: Item; request: ComparisonInput; mode: ComparisonMode; hidden: boolean; lists: SavedList[]; wishlisted: boolean;
  onSaved?: () => Promise<void> | void; onCount: (mode: ComparisonMode, count: number | null) => void;
  onTry: (mode: ComparisonMode) => void;
  sample: boolean;
}) {
  const [query, setQuery] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [retryPending, setRetryPending] = useState(false);
  const currency = item.priceCurrency ?? storeCurrency(request.store);
  const run = useAgentRun(request, mode, currency, query, attempt, sample);
  const { steps, offers, leads, plan, phase, failure, summary } = run;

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

  const [sort, setSort] = useState<Sort>(mode === "similar" ? "recommended" : "price");
  // Without a plan (the search failed early), the part of the title before the marketing text is the product's name.
  const resale = mode === "used" && (plan || phase !== "running")
    ? resaleLinks(currency, plan?.query ?? item.name.split(/[,|(]/)[0], item.name) : [];
  const timeZone = comparisonMarket(request.store, currency)?.timeZone ?? zones[currency] ?? "UTC";
  const clock = useMemo(() => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit",
    timeZone, timeZoneName: "short" }), [timeZone]);
  const cartPrice = item.pricePaise;
  const { sorted, suspicious, cheapest, total, listed, best, fastest, recommended, tier } = useMemo(
    () => rankDeals(offers, cartPrice, mode), [offers, cartPrice, mode]);
  const lowest = sample ? total ?? cheapest : cheapest;
  const lead = mode === "similar" ? best : lowest;
  const runnerUp = mode === "exact" && lead && lead === total && sorted.find(offer => offer.host !== lead.host &&
    tier(offer) === 0 && offer.shippingPaise != null && landedPaise(offer) >= landedPaise(lead));
  const ordered = sorted.slice().sort((a, b) => tier(a) - tier(b) || (sort === "recommended"
    ? recommended.indexOf(a) - recommended.indexOf(b)
    : sort === "delivery" ? (a.delivery?.to ?? "9999").localeCompare(b.delivery?.to ?? "9999")
    : sort === "rating" ? byRating(a, b) : sort === "saving" ? saving(b) - saving(a) : 0));
  const otherBrands = "From other brands";
  const groups = new Map<string, LiveOffer[]>();
  // Other brands lead the Similar tab, whichever brand has the top-ranked product.
  if (mode === "similar" && offers.some(offer => tier(offer) === 0 && !offer.sameBrand && !offer.variantOfOriginal)) groups.set(otherBrands, []);
  for (const offer of ordered) {
    const heading = tier(offer) === 3 ? "Unusually low prices" : tier(offer) === 2 ? "Unavailable now"
      : tier(offer) === 1 ? "Needs confirmation" : mode !== "similar" ? "Confirmed offers"
      : offer.variantOfOriginal ? "Other variants"
      : offer.sameBrand ? (plan?.brand ? `More from ${plan.brand}` : "More from the same brand") : otherBrands;
    if (!groups.has(heading)) groups.set(heading, []);
    groups.get(heading)!.push(offer);
  }
  const seconds = Math.max(0, Math.round(((run.finishedAt ?? now) - run.startedAt) / 1000));
  const pages = steps.filter(step => step.kind === "page");
  const empty = summary?.partial ? "The search ended before all stores could be checked. Try again."
    : pages.length && pages.every(p => p.status === "blocked" || p.status === "failed")
      ? "Stores were unavailable for this check. Try again later."
      : modes.find(entry => entry.id === mode)!.empty;

  const checked = Math.max(pages.length, summary?.checked ?? 0);
  let headline: string;
  if (phase === "running") headline = "";
  else if (phase === "failed") headline = failure?.message ?? unavailable;
  else headline = `${summary?.partial ? "Partial results · " : ""}Cartzz checked ${checked} ${checked === 1 ? "page" : "pages"} · ${summary?.found ?? 0} ${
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
      await onSaved?.();
      return null;
    } catch {
      return "Couldn’t reach Cartzz. Check your connection.";
    }
  }

  const originalPrice = sample ? "sample price" : !wishlisted ? "cart price" : request.store === "myntra" ? "wishlisted price" : "saved price";
  const priceLabel = total && lowest === total ? "Lowest confirmed total" : "Lowest listed price";
  function difference(offer: LiveOffer) {
    if (!cartPrice || tier(offer) !== 0) return "";
    const delta = cartPrice - landedPaise(offer);
    const basis = offer.shippingPaise == null ? " before delivery" : " including stated delivery";
    if (!delta) return "Same as your " + originalPrice + basis;
    return formatMoney(Math.abs(delta), currency) + (delta > 0 ? " below your " : " above your ") + originalPrice + basis;
  }
  const keep = mode === "exact" && !wishlisted && phase === "done" && !summary?.partial && cartPrice != null
    && recommended.length > 0 && recommended.every(o => landedPaise(o) >= cartPrice);
  // `best` prefers an option at or below the original price, so a dearer one means nothing suitable was cheaper.
  const dearer = mode === "similar" && phase === "done" && cartPrice != null && best != null && landedPaise(best) > cartPrice;
  const showTotal = mode !== "similar" && total && lead !== total;
  const showListed = listed && total && listed.shippingPaise == null && listed.pricePaise < landedPaise(total);
  return <div role="tabpanel" id={"lc-panel-" + mode} aria-labelledby={"lc-tab-" + mode} hidden={hidden} className="lc-mode">
    {sample && <aside className="lc-sample-note">
      <strong>How to read the check</strong>
      <p>Search wording shows the item Cartzz identified. Expand the activity log to see which pages it checked. Results show the matched variant, stock and any stated delivery charge.</p>
    </aside>}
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
          {plan?.alternatives && plan.alternatives.length > 0 && <small>Comparing with {plan.alternatives.join(", ")}</small>}
        </span>
        {!sample && <button type="button" className="button outline lc-query-edit" disabled={!plan && phase === "running"}
          onClick={() => { setDraft(plan?.query ?? item.name); setEditing(true); }}><Pencil size={14} />Edit</button>}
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

    {keep && <p className="lc-advice">{sample ? "No confirmed offer beat the sample price."
      : "No confirmed offer beat the last observed item price in your cart."}</p>}
    {dearer && <p className="lc-advice">No confirmed similar option costs less than the {originalPrice} of {formatMoney(cartPrice, currency)}.</p>}
    {lead && <div className="lc-highlights">
      <a className="lc-highlight cheapest" href={lead.url} target="_blank" rel="noreferrer">
        <small>{mode === "similar" ? dearer ? "Closest alternative" : "Best alternative" : priceLabel}</small>
        <strong><AnimatedMoney minor={landedPaise(lead)} currency={currency} /> <span>at {lead.store}</span></strong>
        {lead.variant && <span className="lc-highlight-note">{lead.variant}</span>}
        <span className="lc-highlight-note">{lead.shippingPaise == null ? "Delivery cost unknown"
          : `${formatMoney(lead.pricePaise, currency)} item price + ${formatMoney(lead.shippingPaise, currency)} stated delivery`}</span>
        {runnerUp && landedPaise(runnerUp) > landedPaise(lead) && <span className="lc-highlight-note">
          {formatMoney(landedPaise(runnerUp) - landedPaise(lead), currency)} less than {runnerUp.store} including stated delivery
        </span>}
        {difference(lead) && <span className="lc-highlight-note">{difference(lead)}</span>}
      </a>
      {mode === "exact" && fastest && <a className="lc-highlight fastest" href={fastest.url} target="_blank" rel="noreferrer">
        <small>Fastest delivery estimate</small>
        <strong>{relativeDelivery(fastest.delivery, timeZone)} <span>from {fastest.store}</span></strong>
        <span className="lc-highlight-note">At the store’s default location</span>
      </a>}
      {showListed && listed !== lead && <a className="lc-highlight" href={listed.url} target="_blank" rel="noreferrer">
        <small>Lowest listed price</small>
        <strong><AnimatedMoney minor={listed.pricePaise} currency={currency} /> <span>at {listed.store}</span></strong>
        <span className="lc-highlight-note">Delivery cost unknown</span>
      </a>}
      {showTotal && <a className="lc-highlight" href={total.url} target="_blank" rel="noreferrer">
        <small>Lowest confirmed total</small>
        <strong><AnimatedMoney minor={landedPaise(total)} currency={currency} /> <span>at {total.store}</span></strong>
        <span className="lc-highlight-note">Includes stated delivery</span>
      </a>}
      {mode === "used" && <div className="lc-highlight empty">
        <small>Before you buy</small>
        <span className="lc-highlight-note">Confirm the condition, warranty and seller before paying.</span>
      </div>}
    </div>}
    {phase === "done" && !lead && offers.length > 0 && <p className="lc-advice">
      No confirmed in-stock option yet. Check the details below before deciding.</p>}
    {summary?.partial && <button type="button" className="lc-recheck"
      onClick={() => setAttempt(value => value + 1)}>Retry incomplete search</button>}

    {(offers.length > 1 || (offers.length > 0 && phase !== "running")) && <div className="lc-toolbar">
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

    {[...groups].map(([heading, entries]) => <section key={heading} className="lc-group">
      <h3>{heading}</h3>
      <ul className="lc-results" aria-label={heading} aria-busy={phase === "running"}>
      {entries.map(offer => {
        const when = relativeDelivery(offer.delivery, timeZone);
        const off = offer.mrpPaise ? Math.round((1 - offer.pricePaise / offer.mrpPaise) * 100) : 0;
        return <li key={offer.id} className={"product-card compare-card compare-offer-card lc-card" +
          (offer === lead ? " is-cheapest" : "")}>
          <OfferImage src={offer.imageUrl} />
          <div className="product-copy">
            <span className="lc-badges">
              {offer === best && <span className="lc-badge cheapest">{mode === "similar" ? dearer ? "Closest alternative" : "Best alternative" : "Best overall"}</span>}
              {offer === lowest && <span className="lc-badge cheapest">{priceLabel}</span>}
              {offer === fastest && <span className="lc-badge fastest">Fastest</span>}
              {suspicious.has(offer.id) && <span className="lc-badge warning"
                title="Much lower than the other stores and your cart. Fake shops often do this, so check the seller before paying.">
                Unusually low price</span>}
              {offer.condition !== "new" && <span className={"lc-badge " + offer.condition}
                title={offer.conditionAssumed ? "This store doesn’t state a condition, and nothing on the page suggests a used item. Confirm before paying." : undefined}>
                {offer.conditionAssumed ? "New (not stated)" : conditionLabel[offer.condition]}</span>}
              {offer.cartStore && mode === "exact" && <span className="lc-badge cart">{sample ? "Sample cart store" : !wishlisted ? "Your cart store" : request.store === "myntra" ? "Wishlist store" : "Your saved item’s store"}</span>}
            </span>
            <h3><a href={offer.url} target="_blank" rel="noreferrer" title={offer.title}>{offer.title}</a></h3>
            <p className="variant"><RetailerLogo url={offer.url} />{offer.store}{offer.seller && offer.seller.toLowerCase() !== offer.store.toLowerCase()
              && <span className="lc-seller"> · Sold by {offer.seller}</span>}</p>
            {offer.verification && offer.evidenceUrl && <a className="lc-evidence" target="_blank"
              href={offer.evidenceUrl} rel="noreferrer">{offer.verification} ↗</a>}
            {offer.rating && <p className="lc-rating" title="Rating from the store page's product data">
              <Star size={12} aria-hidden="true" /><strong>{offer.rating.value.toFixed(1)}</strong>
              <span>({ratingCount.format(offer.rating.count)} {offer.rating.count === 1 ? "rating" : "ratings"})</span></p>}
            {offer.variant && <p className="lc-variant">{offer.variant}</p>}
            {offer.missing?.length ? <p className="lc-evidence">Check {offer.missing.join(", ")}</p> : null}
            {offer.matched?.length ? <p className="lc-evidence">Matches {offer.matched.join(" · ")}</p> : null}
            {offer.differences?.map(text => <p key={text} className="lc-evidence">{text}</p>)}
            {offer.warranty && <p className="lc-evidence">{offer.warranty}</p>}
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
            {offer.shippingPaise == null && <small>Delivery cost unknown</small>}
            {difference(offer) && <small>{difference(offer)}</small>}
            <small className={offer.stock === "in_stock" ? "" : "lc-stock"}>{stockLabel[offer.stock]}</small>
            <small>Checked {clock.format(new Date(offer.checkedAt))}</small>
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
            {!sample && <SaveButton offer={offer} lists={lists} onSave={target => save(offer, target)} />}
          </div>
        </li>;
      })}
      </ul>
    </section>)}
    {(!offers.length || (phase === "running" && offers.length < 3)) && <ul className="lc-results" aria-busy={phase === "running"}>
      {phase === "running" && offers.length < 3 && [0, 1, 2].slice(offers.length).map(index =>
        <li key={"skeleton-" + index} className="product-card compare-card lc-card lc-skeleton" aria-hidden="true">
          <span /><span /><span /><span />
        </li>)}
      {phase !== "running" && !offers.length && <li className="product-card compare-card lc-card lc-empty">
        <p>{phase === "failed" ? failure?.message ?? unavailable : empty}</p>
        {!sample && phase === "done" && <button type="button" className="button outline"
          onClick={() => { setDraft(plan?.query ?? item.name); setEditing(true); }}><Pencil size={14} />Edit search</button>}
        {phase === "done" && mode !== "similar" && <button type="button" className="button primary"
          onClick={() => onTry("similar")}><Layers size={14} />See similar options</button>}
      </li>}
    </ul>}

    {(resale.length > 0 || leads.length > 0) && <section className="lc-resale" aria-labelledby={"lc-more-" + mode}>
      <h3 id={"lc-more-" + mode}>More places to look</h3>
      {resale.length > 0 && <>
        <p>Some resale sites only show listings to signed-in people, so the agent can’t check them all. These open in your browser.</p>
        <div className="lc-resale-sites">
          {resale.map(site => <a key={site.name} className="button outline" href={site.url} target="_blank" rel="noreferrer">
            {site.name}<ArrowUpRight size={14} aria-hidden="true" /></a>)}
        </div>
      </>}
      {leads.length > 0 && <>
        <h4>Found but not checked</h4>
        <p>These stores didn’t let the agent open the page. Check the price{mode === "used" ? ", condition" : ""} and stock there.</p>
        <ul>{leads.map(lead => <li key={lead.url}>
          <a href={lead.url} target="_blank" rel="noreferrer">{lead.title}</a>
          <small>{lead.store}</small>
        </li>)}</ul>
      </>}
    </section>}

    <footer className="lc-footnote">
      <Info size={14} aria-hidden="true" />
      <p>{phase === "done" && run.finishedAt ? `Read from each page at ${clock.format(summary?.cachedAt
          ? new Date(summary.cachedAt) : run.finishedAt)}, as a signed-out shopper at the store’s default location. `
        : "Prices are read as a signed-out shopper at each store’s default location. "}
        Prices are for one item. Account offers, local taxes and delivery to your address can differ.{" "}
        {mode === "used" ? "Check the condition, seller and price before you pay." : "Confirm at checkout."}
        {phase === "done" && summary?.cachedAt && <>{" "}<button type="button" className="lc-recheck"
          onClick={() => setAttempt(value => value + 1)}>Check prices again</button></>}</p>
    </footer>
  </div>;
}

const choices = [
  { id: "exact", icon: ScanLine, name: "Same product", hint: "Compare new listings for this exact model and variant." },
  { id: "similar", icon: Layers, name: "Something similar", hint: "Find alternatives with a similar fit, purpose or features." },
  { id: "used", icon: RefreshCw, name: "Second-hand", hint: "Check used, renewed and refurbished options." },
] as const;

export function PriceComparison({ item, request, lists, onSaved, onClose, wishlisted, suggestedMode }: {
  item: Item; request: ComparisonInput; lists: SavedList[]; onSaved?: () => Promise<void> | void; onClose: () => void; wishlisted: boolean;
  suggestedMode?: ComparisonMode;
}) {
  const sample = suggestedMode !== undefined;
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<ComparisonMode | null>(null);
  // A tab's search starts the first time it's opened and keeps its results while you switch tabs.
  const [started, setStarted] = useState<ComparisonMode[]>([]);
  const [counts, setCounts] = useState<Partial<Record<ComparisonMode, number | null>>>({});
  const tabs = useRef<Partial<Record<ComparisonMode, HTMLButtonElement | null>>>({});

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  useEffect(() => {
    if (mode) tabs.current[mode]?.focus();
  }, [mode]);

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

  return <dialog ref={dialog} className={"product-details price-comparison live-compare" + (mode ? "" : " lc-choosing")}
    aria-labelledby={mode ? "live-compare-title" : "lc-question"} onClose={onClose}>
    <header className="lc-head">
      <ProductThumbnail item={item} />
      <div>
        <h2 id="live-compare-title">{item.name}</h2>
        <p>{item.variant && <>{item.variant} · </>}{sample ? `Sample from ${retailerName(request.store)}` : wishlisted && request.store !== "myntra" ? `Saved for later at ${retailerName(request.store)}`
          : `In your ${retailerName(request.store)} ${wishlisted ? "wishlist" : "cart"}`}
          {item.pricePaise !== null && <> · <strong><AnimatedMoney minor={item.pricePaise} currency={item.priceCurrency ?? storeCurrency(request.store)} /></strong></>}</p>
      </div>
      <button type="button" className="icon-button" aria-label="Close price comparison"
        onClick={() => dialog.current?.close()}><X size={20} /></button>
    </header>

    {!mode ? <section className="lc-choices">
      <h3 id="lc-question">What are you looking for?</h3>
      {sample && <aside className="lc-sample-note"><strong>Choose what to compare</strong>
        <p>Pick one mode to start a live check. You can switch modes after the results appear.</p></aside>}
      {choices.map(({ id, icon: Icon, name, hint }) =>
        <button key={id} type="button" onClick={() => open(id)} aria-label={name} aria-describedby={"hint-" + id}
          data-suggested={id === suggestedMode || undefined}>
          <span className="lc-choice-icon"><Icon size={21} aria-hidden="true" /></span>
          <span><strong>{name}{id === suggestedMode && <span className="lc-suggested">Suggested</span>}</strong><small id={"hint-" + id}>{hint}</small></span>
          <ArrowRight size={17} aria-hidden="true" />
        </button>)}
    </section> : <>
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
        lists={lists} onSaved={onSaved} onCount={onCount} onTry={open} wishlisted={wishlisted} sample={sample} />)}
    </>}
  </dialog>;
}
