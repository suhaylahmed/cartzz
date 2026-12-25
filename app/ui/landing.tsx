"use client";

import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, CalendarDays, Check, ChevronDown, CircleAlert, History as HistoryIcon,
  KeyRound, LayoutGrid, Link2, List, Minus, MousePointerClick, Pause, Plus, Puzzle, RefreshCw, Search, Settings, ShieldCheck,
  ShoppingBag, Smartphone, Trash2 } from "lucide-react";
import { Brand, BrandGlyph, FadedWordmark, Wordmark } from "./brand";
import { StoreMark } from "./cart-workspace";
import { AdminLogin } from "./admin-login";
import { GoogleButton } from "./google-button";
import { PricingSection } from "./pricing-section";
import { formatSample, type Photo, regionCurrency, sample, type SampleItem, sampleItems, samplePrice, sampleTotal, worldStore, worldStores } from "./showcase";

type Props = {
  demo: boolean; admin: boolean; google: boolean; adminEmail: string;
  busy: boolean; problem: string; onStart: () => void; onGoogle: () => void; onAdmin: (email: string, password: string) => void;
};

const featured = sampleItems.slice(0, 4);
/** Stores with something in the sample carts, best-known first. */
const cartStores = worldStores.filter(store => sampleItems.some(item => item.store === store.name));

function ProductPhoto({ photo }: { photo: Photo }) {
  return <img className="lp-photo" src={`/products/${photo}.webp`} width={640} height={640} alt="" decoding="async" />;
}

function price(item: SampleItem) {
  const currency = regionCurrency();
  return formatSample(samplePrice(item.usd, currency), currency);
}

function total(items: SampleItem[]) {
  const currency = regionCurrency();
  return formatSample(sampleTotal(items, currency), currency);
}

const faqs = [
  { q: "Which stores does Cartzz support?",
    a: "Supported stores including Amazon, eBay, Walmart, Target and IKEA turn on when you pair Chrome. On unfamiliar shops, Cartzz can show a Track this store prompt on the page. You can pause stores or turn off these prompts in the extension." },
  { q: "Do I need to give Cartzz my store passwords?",
    a: "No. Cartzz never asks for retailer credentials. The extension reads the cart page you already see in your own signed-in browser. It doesn't place orders or change your cart." },
  { q: "Where do delivery dates come from?",
    a: "From the retailer. When a store shows an expected delivery date or range for an item, Cartzz saves it with that item. If the store shows nothing, you'll see “Estimate unavailable” instead of a guess." },
  { q: "Can I use it on my phone?",
    a: "Yes. Carts are captured in desktop Chrome, and the dashboard works on any phone, tablet or computer once you sign in." },
  { q: "How do I pause or delete my data?",
    a: "Pause capture per store from the dashboard or extension. In Settings you can disconnect Chrome, or delete all synced carts and history in one step." }
];

function scrollTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

/** Cursor-following light on hoverable cards (21st.dev “Spotlight” pattern). */
function spotlight(event: ReactPointerEvent<HTMLElement>) {
  if (event.pointerType !== "mouse") return;
  const card = (event.target as HTMLElement).closest<HTMLElement>(".lp-spot");
  if (!card) return;
  const box = card.getBoundingClientRect();
  card.style.setProperty("--mx", event.clientX - box.left + "px");
  card.style.setProperty("--my", event.clientY - box.top + "px");
}

/** Paid plans are hidden for now. Set to true to bring back the section and its header and footer links. */
const showPricing: boolean = false;
const sections = [["features", "Features"], ["how", "How it works"], ["privacy", "Privacy"],
  ...(showPricing ? [["pricing", "Pricing"] as const] : []), ["faq", "FAQ"]] as const;

/** Full-width header that morphs into a floating capsule on scroll, with a sliding active-section pill. */
function Nav({ demo, admin, busy, onStart }: { demo: boolean; admin: boolean; busy: boolean; onStart: () => void }) {
  const [scrolled, setScrolled] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  const nav = useRef<HTMLElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 16);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    const seen = new Map<string, boolean>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) seen.set(entry.target.id, entry.isIntersecting);
      // The last section crossing the reading line wins, so nested “privacy” beats “features”.
      setActive(sections.map(([id]) => id).filter(id => seen.get(id)).at(-1) ?? null);
    }, { rootMargin: "-45% 0px -50% 0px" });
    for (const [id] of sections) {
      const element = document.getElementById(id);
      if (element) observer.observe(element);
    }
    return () => { window.removeEventListener("scroll", onScroll); observer.disconnect(); };
  }, []);

  useEffect(() => {
    const link = active ? nav.current?.querySelector<HTMLElement>(`a[href="#${active}"]`) : null;
    setPill(link ? { left: link.offsetLeft, width: link.offsetWidth } : null);
  }, [active, scrolled]);

  return <header className={"lp-nav" + (scrolled ? " is-scrolled" : "")}>
    <div className="lp-nav-inner">
      <Brand />
      <nav aria-label="Main" ref={nav}>
        <span className="lp-nav-pill" aria-hidden="true" data-on={Boolean(pill)}
          style={pill ? { translate: pill.left + "px 0", width: pill.width } : undefined} />
        {sections.map(([id, label]) => <a key={id} href={"#" + id} aria-current={active === id ? "true" : undefined}>{label}</a>)}
      </nav>
      <button className="button primary lp-nav-cta lp-shine" disabled={busy} onClick={onStart}>
        {admin ? "Admin sign in" : demo ? "Open dashboard" : "Get started"} <ArrowRight size={16} /></button>
      <span className="lp-progress" aria-hidden="true" />
    </div>
  </header>;
}

/** Single-open accordion with a smooth height transition and a plus that turns into a minus. */
function Faq({ demo, admin, busy, onStart }: { demo: boolean; admin: boolean; busy: boolean; onStart: () => void }) {
  const [open, setOpen] = useState<number | null>(0);
  return <div className="lp-faq-list">
    {faqs.map((faq, index) => {
      const expanded = open === index;
      return <div key={faq.q} className={"lp-faq-item" + (expanded ? " open" : "")}>
        <h3><button type="button" id={"faq-q-" + index} aria-expanded={expanded} aria-controls={"faq-a-" + index}
          onClick={() => setOpen(expanded ? null : index)}>
          {faq.q}<span className="lp-faq-icon" aria-hidden="true" /></button></h3>
        <div className="lp-faq-panel" id={"faq-a-" + index} role="region" aria-labelledby={"faq-q-" + index} inert={!expanded}>
          <div><p>{faq.a}</p></div>
        </div>
      </div>;
    })}
    <div className="lp-faq-cta"><strong>Ready to see all your carts together?</strong>
      <button className="button primary lp-shine" disabled={busy} onClick={onStart}>{admin ? "Admin sign in" : demo ? "Open dashboard" : "Get started"} <ArrowRight size={16} /></button></div>
  </div>;
}

function FloatCard({ item, className }: { item: SampleItem; className: string }) {
  return <div className={"lp-float " + className} aria-hidden="true">
    <div className="lp-float-art"><ProductPhoto photo={item.photo} /></div>
    <div className="lp-float-body">
      <span className="lp-float-store"><StoreMark store={worldStore(item.store).id} />{item.store}</span>
      <strong>{item.name}</strong>
      <span className="lp-float-row"><b>{price(item)}</b><em className={item.soon ? "soon" : undefined}><CalendarDays size={12} />{item.when}</em></span>
    </div>
  </div>;
}

function DashboardMock() {
  return <div className="lp-browser" aria-hidden="true">
    <div className="lp-browser-bar"><i /><i /><i /><span>Cartzz dashboard</span></div>
    <div className="lp-mock">
      <aside className="lp-mock-side">
        <div className="lp-mock-brand"><span><BrandGlyph /></span><Wordmark /></div>
        <p className="lp-mock-nav on"><LayoutGrid size={13} />All carts</p>
        <p className="lp-mock-nav"><HistoryIcon size={13} />History</p>
        <p className="lp-mock-nav"><Settings size={13} />Settings</p>
        <small>Retailers</small>
        {cartStores.map(store => <p className="lp-mock-nav" key={store.id}><StoreMark store={store.id} />{store.name}
          <em>{sampleItems.filter(item => item.store === store.name).length}</em></p>)}
      </aside>
      <div className="lp-mock-main">
        <div className="lp-mock-head"><div><small>Good evening</small><strong>Here’s what’s in your carts</strong></div>
          <span className="lp-mock-pill"><i />{cartStores.length} stores syncing</span></div>
        <div className="lp-mock-kpis">
          {[["Items in carts", String(sampleItems.length), `across ${cartStores.length} stores`, "up"], ["Estimated value", total(sampleItems), "last observed prices", ""],
            ["Arriving this week", String(sampleItems.length), "next: tomorrow", "up"], ["Stores syncing", `${cartStores.length}/${cartStores.length}`, "all up to date", "up"]].map(([label, value, note, tone]) =>
            <div className="lp-mock-kpi" key={label}><small>{label}</small><strong>{value}</strong>
              <span className={tone}>{note}</span></div>)}
        </div>
        <div className="lp-mock-panels">
          <div className="lp-mock-panel">
            <p className="lp-mock-title">Arriving soon</p>
            {featured.map(item => <div className="lp-mock-row" key={item.name}>
              <span className="lp-mock-thumb"><ProductPhoto photo={item.photo} /></span>
              <span className="lp-mock-name">{item.name}<small>{item.store}</small></span>
              <em className={item.soon ? "soon" : undefined}>{item.when}</em>
            </div>)}
          </div>
          <div className="lp-mock-grid">
            {[sample("shirt"), sample("watch"), sample("mug")].map(item => <div className="lp-mock-card" key={item.photo}>
              <span className="lp-mock-cardart"><ProductPhoto photo={item.photo} /></span>
              <span className="lp-mock-cardname">{item.name}</span>
              <span className="lp-mock-cardstore"><StoreMark store={worldStore(item.store).id} />{item.store}</span>
              <b>{price(item)}</b>
              <em className={item.soon ? "soon" : ""}><CalendarDays size={10} />{item.when}</em>
            </div>)}
          </div>
        </div>
      </div>
    </div>
  </div>;
}

function PhoneMock() {
  return <div className="lp-phone" aria-hidden="true">
    <div className="lp-phone-screen">
      <div className="lp-phone-notch" />
      <div className="lp-phone-top"><span className="lp-mock-brand"><span><BrandGlyph /></span><Wordmark /></span></div>
      <div className="lp-phone-chips">{cartStores.slice(0, 5).map(store => <span key={store.id}><StoreMark store={store.id} /></span>)}</div>
      <p className="lp-phone-h">Shopping carts</p>
      <div className="lp-phone-next"><CalendarDays size={14} /><span><small>Next expected delivery</small>{featured[0].name}<em>{featured[0].when} · {featured[0].store}</em></span></div>
      <div className="lp-phone-grid">
        {featured.map(item => <div key={item.name} className="lp-phone-card">
          <span><ProductPhoto photo={item.photo} /></span><b>{price(item)}</b><em className={item.soon ? "soon" : undefined}>{item.when}</em>
        </div>)}
      </div>
      <div className="lp-phone-tabs"><span className="on"><LayoutGrid size={14} />Carts</span><span><HistoryIcon size={14} />History</span><span><Settings size={14} />Settings</span></div>
    </div>
  </div>;
}

export function Landing({ demo, admin, google, adminEmail, busy, problem, onStart: openLocal, onGoogle, onAdmin }: Props) {
  // Google leads whenever it is set up. The admin form and local dashboard lead only on a machine without it.
  const googleFirst = google || (!admin && !demo);
  const adminFirst = admin && !googleFirst;
  const demoFirst = demo && !googleFirst;
  const start = googleFirst ? onGoogle : openLocal;
  const [startedFromPricing, setStartedFromPricing] = useState(false);
  function focusAdmin() {
    document.getElementById("admin-login")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    document.getElementById("admin-email")?.focus();
  }
  function onStart() {
    setStartedFromPricing(false);
    if (adminFirst) focusAdmin();
    else start();
  }
  return <div className="lp">
    <a href="#lp-main" className="skip">Skip to content</a>
    <Nav demo={demoFirst} admin={adminFirst} busy={busy} onStart={onStart} />

    <main id="lp-main">
      <section className="lp-hero" aria-labelledby="lp-title">
        <div className="lp-hero-bg" aria-hidden="true" />
        <FloatCard item={featured[0]} className="f1" />
        <FloatCard item={featured[1]} className="f2" />
        <FloatCard item={featured[2]} className="f3" />
        <FloatCard item={featured[3]} className="f4" />
        <div className="lp-hero-copy">
          <button type="button" className="lp-chip" onClick={() => scrollTo("stores")}>
            <span className="lp-chip-marks">{worldStores.slice(0, 6).map(store => <StoreMark key={store.id} store={store.id} />)}</span>
            <span className="lp-chip-long">Works with Amazon, eBay, Walmart, Nike, IKEA &amp; any store you track</span>
            <span className="lp-chip-short">Works with any store you shop</span>
          </button>
          <h1 id="lp-title">Every cart you’ve filled, <strong>finally</strong> <span className="lp-underline">in one place.</span></h1>
          <p>Cartzz keeps track of what’s sitting in your carts across every store you shop: photos, prices, quantities and when each item is expected to arrive.</p>
          <div className="lp-cta-row">
            {googleFirst && <GoogleButton busy={busy} onClick={onGoogle} />}
            {demoFirst && !admin && <button className="button primary lp-cta lp-shine" disabled={busy} onClick={openLocal}>
              {busy ? "Opening…" : "Open local dashboard"} <ArrowRight size={18} /></button>}
            {demo && (googleFirst || admin) && <button type="button" className="button outline lp-cta-alt" disabled={busy} onClick={openLocal}>Open local dashboard</button>}
            <button type="button" className="button outline lp-cta-alt" onClick={() => scrollTo("how")}>See how it works</button>
          </div>
          {problem && !startedFromPricing && googleFirst && <p className="notice error" role="alert"><CircleAlert size={17} />{problem}</p>}
          {admin && <AdminLogin busy={busy} emailHint={adminEmail} secondary={googleFirst} onSubmit={onAdmin} />}
          {problem && !startedFromPricing && !googleFirst && <p className="notice error" role="alert"><CircleAlert size={17} />{problem}</p>}
          <ul className="lp-checks">
            <li><Check size={15} strokeWidth={2.6} />No store passwords</li>
            <li><Check size={15} strokeWidth={2.6} />Read-only capture</li>
            <li><Check size={15} strokeWidth={2.6} />Pause or delete anytime</li>
          </ul>
        </div>
        <div className="lp-showcase"><DashboardMock /></div>
      </section>

      <section className="lp-stores" id="stores" aria-label="Supported stores">
        <p>Your carts from</p>
        <ul>{worldStores.map(store => <li key={store.id}><StoreMark store={store.id} /><span>{store.name}</span></li>)}</ul>
      </section>

      <section className="lp-section" id="features" aria-labelledby="features-title">
        <header className="lp-head">
          <span className="lp-eyebrow">Features</span>
          <h2 id="features-title">Everything in your carts, <strong>at a glance.</strong></h2>
          <p>Stop reopening store after store to remember what you saved. Cartzz gives every cart one clean, searchable home.</p>
        </header>
        <div className="lp-bento" onPointerMove={spotlight}>
          <article className="lp-cell lp-spot">
            <span className="lp-num">{"{01}"}</span>
            <div className="lp-cell-copy"><LayoutGrid className="lp-cell-icon" size={22} />
              <h3>One view for every cart</h3><p>Products grouped by store with photos, variants, quantities and the last price Cartzz saw.</p></div>
            <div className="lp-art lp-art-stores">
              {["Amazon", "Walmart", "IKEA"].map((name, index) => {
                const items = sampleItems.filter(item => item.store === name);
                return <div className="lp-store-card" style={{ "--i": index } as React.CSSProperties} key={name}>
                  <StoreMark store={worldStore(name).id} /><span><strong>{name}</strong><small>{items.length} {items.length === 1 ? "item" : "items"} · {total(items)}</small></span>
                  <span className="lp-store-thumbs">{items.map(item => <i key={item.photo}><ProductPhoto photo={item.photo} /></i>)}</span>
                </div>;
              })}
            </div>
          </article>
          <article className="lp-cell lp-spot">
            <span className="lp-num">{"{02}"}</span>
            <div className="lp-cell-copy"><CalendarDays className="lp-cell-icon" size={22} />
              <h3>Delivery dates, side by side</h3><p>See when each item is expected, sort by soonest delivery, and spot what’s arriving this week.</p></div>
            <div className="lp-art lp-art-week">
              {[["Thu", "21", ""], ["Fri", "22", "sneaker"], ["Sat", "23", "headphones"], ["Sun", "24", ""], ["Mon", "25", "lamp"], ["Tue", "26", "lipstick"], ["Wed", "27", ""]].map(([day, date, art], index) =>
                <div className={"lp-day" + (index === 1 ? " on" : "")} key={day}><small>{day}</small><b>{date}</b>
                  {art ? <i><ProductPhoto photo={art as Photo} /></i> : <i className="empty" />}</div>)}
              <div className="lp-week-tip"><CalendarDays size={13} />2 items arrive by Saturday</div>
            </div>
          </article>
          <article className="lp-cell lp-spot">
            <span className="lp-num">{"{03}"}</span>
            <div className="lp-cell-copy"><HistoryIcon className="lp-cell-icon" size={22} />
              <h3>A history of every change</h3><p>Additions, removals and quantity changes are recorded by day, so you always know what moved.</p></div>
            <div className="lp-art lp-art-history">
              {[["added", Plus, "Added", "Wireless ANC Headphones", "8:41 pm"], ["quantity", ShoppingBag, "Qty 1 → 2", "Linen Relaxed Shirt", "6:12 pm"],
                ["removed", Minus, "Removed", "Linen Tote Bag", "Yesterday"]].map(([kind, Icon, label, name, time]) => {
                const I = Icon as typeof Plus;
                return <div className="lp-event" key={name as string}><span className={"event-icon " + kind}><I size={14} /></span>
                  <span><strong>{name as string}</strong><small>{label as string}</small></span><time>{time as string}</time></div>;
              })}
            </div>
          </article>
          <article className="lp-cell lp-spot">
            <span className="lp-num">{"{04}"}</span>
            <div className="lp-cell-copy"><Puzzle className="lp-cell-icon" size={22} />
              <h3>A quiet Chrome extension</h3><p>Pair Chrome once and supported stores sync as you shop. Pause any store in the extension.</p></div>
            <div className="lp-art lp-art-popup">
              <div className="lp-popup">
                <div className="lp-popup-head"><span className="lp-mock-brand"><span><BrandGlyph /></span><Wordmark /></span>
                  <em><i />Paired</em></div>
                {worldStores.slice(0, 4).map((store, index) => <div className="lp-popup-row" key={store.id}><StoreMark store={store.id} />
                  <span>{store.name}<small>{index === 3 ? "Paused" : "Syncing"}</small></span>
                  <i className={"lp-toggle" + (index === 3 ? "" : " on")} /></div>)}
              </div>
            </div>
          </article>
          <article className="lp-cell lp-spot">
            <span className="lp-num">{"{05}"}</span>
            <div className="lp-cell-copy"><Search className="lp-cell-icon" size={22} />
              <h3>Find anything in seconds</h3><p>Search by product, variant or store. Sort by price or delivery, and switch between grid and list.</p></div>
            <div className="lp-art lp-art-search">
              <div className="lp-search"><Search size={15} /><span>linen<i /></span><kbd>2 results</kbd></div>
              <div className="lp-search-tools"><span>Soonest delivery <ChevronDown size={13} /></span>
                <span className="lp-seg"><b><LayoutGrid size={13} /></b><i><List size={13} /></i></span></div>
              <div className="lp-search-results">
                <div><i><ProductPhoto photo="shirt" /></i><span>Linen Relaxed Shirt<small>{sample("shirt").store} · {price(sample("shirt"))}</small></span><em className="soon">Tomorrow</em></div>
                <div><i><ProductPhoto photo="tote" /></i><span>Linen Tote Bag<small>{sample("tote").store} · {price(sample("tote"))}</small></span><em>26 Nov</em></div>
              </div>
            </div>
          </article>
          <article className="lp-cell lp-spot" id="privacy">
            <span className="lp-num">{"{06}"}</span>
            <div className="lp-cell-copy"><ShieldCheck className="lp-cell-icon" size={22} />
              <h3>Private by design</h3><p>No retailer passwords, no payment details. Pause any store, disconnect Chrome, or delete everything in one step.</p></div>
            <div className="lp-art lp-art-shield">
              <div className="lp-orbit" />
              <span className="lp-shield"><ShieldCheck size={34} strokeWidth={1.6} /></span>
              <span className="lp-tag t1"><KeyRound size={13} />No passwords</span>
              <span className="lp-tag t2"><MousePointerClick size={13} />Read-only</span>
              <span className="lp-tag t3"><Pause size={13} />Pause per store</span>
              <span className="lp-tag t4"><Trash2 size={13} />Delete in one step</span>
            </div>
          </article>
        </div>
      </section>

      <section className="lp-section" id="how" aria-labelledby="how-title">
        <header className="lp-head">
          <span className="lp-eyebrow">How it works</span>
          <h2 id="how-title">Set up once. <strong>Check anytime.</strong></h2>
          <p>Three short steps on your computer, then your carts follow you everywhere.</p>
        </header>
        <ol className="lp-steps" onPointerMove={spotlight}>
          <li className="lp-step lp-spot">
            <div className="lp-step-art"><div className="lp-ext"><Puzzle size={18} /><span>Cartzz</span><b>Add to Chrome</b></div></div>
            <span className="lp-step-num">1</span><h3>Install the extension</h3>
            <p>Add Cartzz to desktop Chrome and sign in to your dashboard.</p>
          </li>
          <li className="lp-step lp-spot">
            <div className="lp-step-art"><div className="lp-code">{"7F3A9C21".split("").map((char, index) => <span key={index}>{char}</span>)}</div>
              <small className="lp-code-note"><Link2 size={12} />Pairing code</small></div>
            <span className="lp-step-num">2</span><h3>Pair with a code</h3>
            <p>Enter the 8-character code from the extension and pick your stores.</p>
          </li>
          <li className="lp-step lp-spot">
            <div className="lp-step-art"><div className="lp-toast"><span><RefreshCw size={14} /></span><div><strong>Amazon synced</strong><small>Headphones added · just now</small></div></div></div>
            <span className="lp-step-num">3</span><h3>Shop as usual</h3>
            <p>Add things to your cart like you always do. Cartzz keeps up in the background.</p>
          </li>
        </ol>
      </section>

      <section className="lp-section lp-mobile" aria-labelledby="mobile-title">
        <div className="lp-mobile-copy">
          <span className="lp-eyebrow">On your phone</span>
          <h2 id="mobile-title">Your carts, <strong>in your pocket.</strong></h2>
          <p>Capture happens in Chrome on your computer. Checking happens wherever you are: on the sofa, at work, or deciding what to order next.</p>
          <ul>
            <li><Smartphone size={18} /><span><strong>Built for small screens</strong>Swipe between stores, tap any item for details.</span></li>
            <li><CalendarDays size={18} /><span><strong>Know what’s coming</strong>Your next delivery sits right at the top.</span></li>
            <li><HistoryIcon size={18} /><span><strong>Always current</strong>Refreshes on its own while you have it open.</span></li>
          </ul>
        </div>
        <div className="lp-mobile-art"><div className="lp-mobile-glow" /><PhoneMock /></div>
      </section>

      {showPricing && <PricingSection demo={demoFirst} admin={adminFirst} busy={busy} problem={startedFromPricing ? problem : ""}
        onStart={() => { setStartedFromPricing(true); if (adminFirst) focusAdmin(); else start(); }} />}

      <section className="lp-section lp-faq" id="faq" aria-labelledby="faq-title">
        <header className="lp-head">
          <span className="lp-eyebrow">FAQ</span>
          <h2 id="faq-title">Questions? <strong>Answers.</strong></h2>
        </header>
        <Faq demo={demoFirst} admin={adminFirst} busy={busy} onStart={onStart} />
      </section>
    </main>

    <footer className="lp-footer">
      <div className="lp-footer-cta">
        <p className="lp-footer-kicker"><span className="lp-chip-marks">{worldStores.slice(0, 6).map(store => <StoreMark key={store.id} store={store.id} />)}</span>Every store. One dashboard.</p>
        <h2>Your carts, finally in one place.</h2>
        <button className="lp-pill" disabled={busy} onClick={onStart}>{adminFirst ? "Admin sign in" : demoFirst ? "Open dashboard" : "Get started"}<span><ArrowUpRight size={17} /></span></button>
      </div>
      <div className="lp-footer-grid">
        <div className="lp-footer-brand"><Brand />
          <p>See what’s in your Amazon, eBay, Walmart, Nike and IKEA carts, and when it’s expected to arrive.</p>
          <small>© 2026 Cartzz. All rights reserved.</small></div>
        <nav aria-label="Product"><h3>Product</h3><a href="#features">Features</a><a href="#how">How it works</a>{showPricing && <a href="#pricing">Pricing</a>}<a href="#faq">FAQ</a></nav>
        <nav aria-label="Stores"><h3>Stores</h3>{worldStores.slice(0, 5).map(store => <a key={store.id} href="#stores">{store.name}</a>)}</nav>
        <nav aria-label="Legal"><h3>Company</h3><a href="/privacy">Privacy policy</a><a href="#privacy">Your data</a></nav>
      </div>
      <FadedWordmark className="lp-wordmark" />
    </footer>
  </div>;
}
