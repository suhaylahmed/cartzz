"use client";

import { Fragment, useState } from "react";
import { CalendarDays, ChevronRight, IndianRupee, PackageCheck } from "lucide-react";
import { type Cart, type Item, flipkartProductSearch, groupCarts, retailerName, retailerProductUrl, storeBrand, storeCurrency, type CartStore } from "@/lib/cart";
import { AnimatedMoney, AnimatedNumber } from "@/components/ui/number-flow";
import { deliveryLabel } from "@/lib/delivery";
import { ProductThumbnail, StoreMark } from "./cart-workspace";

const indiaDay = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Kolkata" });
const indiaHour = new Intl.DateTimeFormat("en-IN", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Kolkata" });

function addDays(day: string, days: number) {
  return new Date(Date.parse(day + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
}

function greeting() {
  const hour = Number(indiaHour.format(new Date()));
  return hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

function whenLabel(item: Item, today: string) {
  if (!item.delivery) return "";
  const single = item.delivery.from === item.delivery.to;
  if (single && item.delivery.from === today) return "Today";
  if (single && item.delivery.from === addDays(today, 1)) return "Tomorrow";
  return deliveryLabel(item.delivery);
}

export function Overview({ carts, onStore }: { carts: Cart[]; onStore: (store: CartStore) => void }) {
  const [activePanel, setActivePanel] = useState<"arriving" | "value">("arriving");
  const today = indiaDay.format(new Date());
  const upcoming = carts.flatMap(cart => cart.items
    .filter(item => item.delivery && item.delivery.to >= today)
    .map(item => ({ store: cart.store, item })))
    .sort((a, b) => a.item.delivery!.from.localeCompare(b.item.delivery!.from));
  const storeRows = groupCarts(carts).filter(brand => brand.lines).map(brand => {
    const sources = brand.carts.filter(cart => cart.items.length).map(cart => ({
      currency: storeCurrency(cart.store),
      units: cart.items.reduce((qty, item) => qty + item.quantity, 0),
      unpriced: cart.items.reduce((qty, item) => qty + (item.pricePaise === null ? item.quantity : 0), 0),
      amount: cart.items.reduce((sum, item) => sum + (item.pricePaise ?? 0) * item.quantity, 0)
    }));
    return { store: brand.store, units: sources.reduce((sum, source) => sum + source.units, 0),
      unpricedUnits: sources.reduce((sum, source) => sum + source.unpriced, 0),
      subtotal: sources.filter(source => source.units > source.unpriced) };
  });

  return <section className="overview" aria-labelledby="overview-title">
    <header className="overview-head">
      <p className="overview-greeting">{greeting()}</p>
      <h2 id="overview-title">Here’s what’s in your carts</h2>
    </header>
    <div className="overview-switch" role="group" aria-label="Cart overview">
      <button type="button" aria-controls="overview-arriving" aria-pressed={activePanel === "arriving"}
        onClick={() => setActivePanel("arriving")}>Arriving soon</button>
      <button type="button" aria-controls="overview-value" aria-pressed={activePanel === "value"}
        onClick={() => setActivePanel("value")}>Cart value by store</button>
    </div>
    <div className="overview-panels" data-active-panel={activePanel}>
      <section id="overview-arriving" className="panel" aria-labelledby="arriving-title">
        <header className="panel-head"><h3 id="arriving-title"><PackageCheck size={17} aria-hidden="true" />Arriving soon</h3>
          {upcoming.length > 5 && <span><AnimatedNumber value={upcoming.length} /> with estimates</span>}</header>
        {upcoming.length ? <ul className="arrivals" tabIndex={0} aria-labelledby="arriving-title">
          {upcoming.map(({ store, item }) => {
            const label = whenLabel(item, today);
            const soon = label === "Today" || label === "Tomorrow";
            const href = retailerProductUrl(item, store);
            const search = !href && store === "flipkart" ? flipkartProductSearch(item.name) : undefined;
            return <li key={store + item.key}>
              <ProductThumbnail item={item} />
              <span className="arrival-copy"><strong>{href || search
                ? <a className="retailer-product-link" href={href ?? search} target="_blank" rel="noreferrer"
                    title={search ? "Search Flipkart for " + item.name : item.name}>{item.name}</a>
                : item.name}</strong>
                <small><StoreMark store={store} /><span>{retailerName(store)} · Qty <AnimatedNumber value={item.quantity} /></span></small></span>
              <span className={"arrival-date" + (soon ? " soon" : "")}><CalendarDays size={13} aria-hidden="true" />{label}</span>
            </li>;
          })}
        </ul> : <p className="panel-empty">No delivery estimates yet. Dates appear when a retailer shows them in your cart.</p>}
      </section>
      <section id="overview-value" className="panel" aria-labelledby="value-title">
        <header className="panel-head"><h3 id="value-title"><IndianRupee size={17} aria-hidden="true" />Cart value by store</h3></header>
        <ul className="store-values" tabIndex={0} aria-labelledby="value-title">
          {storeRows.map(({ store, units: count, unpricedUnits, subtotal }) => <li key={store}>
            <button type="button" onClick={() => onStore(storeBrand(store))} aria-label={`Open ${retailerName(store)} cart`}>
              <StoreMark store={store} />
              <span className="store-value-copy">
                <strong>{retailerName(store)}</strong>
                <small><AnimatedNumber value={count} /> {count === 1 ? "item" : "items"}
                  {unpricedUnits > 0 && unpricedUnits < count && <> · <AnimatedNumber value={unpricedUnits} /> without a price</>}</small>
              </span>
              <b className="store-value-price">{subtotal.length ? subtotal.map(({ amount, currency }, index) =>
                <Fragment key={currency}>{index > 0 && " · "}<AnimatedMoney minor={amount} currency={currency} /></Fragment>
              ) : "Price unavailable"}</b>
              <ChevronRight className="store-value-chevron" size={16} aria-hidden="true" />
            </button>
          </li>)}
        </ul>
      </section>
    </div>
  </section>;
}
