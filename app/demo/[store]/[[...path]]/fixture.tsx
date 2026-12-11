"use client";

import { useEffect, useState } from "react";
import { ArrowRight, CalendarDays, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { stores } from "@/lib/cart";
import { Brand } from "@/app/ui/brand";

const fixtureItems = {
  myntra: [
    { id: "weekend-linen-shirt", name: "Weekend Linen Shirt", variant: "Sage · M", price: 149900, eta: "Tomorrow" },
    { id: "city-canvas-tote", name: "City Canvas Tote", variant: "Natural", price: 79900, eta: "In 3–5 days" }
  ],
  flipkart: [
    { id: "studio-desk-lamp", name: "Studio Desk Lamp", variant: "Charcoal", price: 229900, eta: "In 2–4 days" },
    { id: "wireless-keyboard", name: "Compact Wireless Keyboard", variant: "Ivory", price: 189900, eta: "" }
  ],
  amazon: [
    { id: "pocket-notebook-set", name: "Pocket Notebook Set", variant: "Forest · 3 pack", price: 54900, eta: "Today" },
    { id: "stainless-travel-mug", name: "Stainless Travel Mug", variant: "450 ml · Slate", price: 109900, eta: "Tomorrow" }
  ],
  nykaa: [
    { id: "mineral-sunscreen", name: "Mineral Sunscreen SPF 50", variant: "50 g", price: 89900, eta: "In 3 days" },
    { id: "tinted-lip-balm", name: "Tinted Lip Balm", variant: "Rosewood", price: 49900, eta: "In 2–5 days" }
  ]
};
type FixtureItem = typeof fixtureItems.myntra[number];
const price = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

export function Fixture({ store, mode }: { store: keyof typeof fixtureItems; mode: "shop" | "cart" }) {
  const [cart, setCart] = useState<Record<string, number> | null>(null);
  const [success, setSuccess] = useState<{ id: string; item: FixtureItem; quantity: number } | null>(null);
  const [failure, setFailure] = useState(false);
  const key = "cartfolio-fixture:" + store;
  const base = "/demo/" + store;
  useEffect(() => {
    const load = () => setCart(JSON.parse(localStorage.getItem(key) || "{}"));
    load();
    window.addEventListener("storage", load);
    return () => window.removeEventListener("storage", load);
  }, [key]);

  function update(item: FixtureItem, quantity: number, announce = false) {
    const next: Record<string, number> = { ...cart, [item.id]: quantity };
    if (!quantity) delete next[item.id];
    localStorage.setItem(key, JSON.stringify(next));
    setCart(next);
    if (announce) {
      setFailure(false);
      setSuccess({ id: crypto.randomUUID(), item, quantity });
    }
  }

  function line(item: FixtureItem, quantity: number) {
    return {
      "data-cf-line": "", "data-key": item.id, "data-name": item.name, "data-variant": item.variant,
      "data-quantity": quantity, "data-price": item.price, "data-expected-delivery": item.eta,
      "data-product-path": base + "/product/" + item.id
    };
  }
  const items = fixtureItems[store];
  const active = items.filter(item => !!cart?.[item.id]);
  return <>
    <header className="topbar"><Brand /><span className="local-tag">Controlled sample store</span></header>
    <main className="article fixture">
      <div className="page-title"><div><h1>{stores[store].name}</h1><p>{mode === "cart" ? "Sample shopping bag" : "Sample products"}</p></div>
        <a className="button outline" href={mode === "cart" ? base + "/shop" : base}>{mode === "cart" ? "Browse products" : "Open bag"}<ArrowRight size={16} /></a></div>
      {success && <div className="notice setup" data-cf-confirmed={success.id} {...line(success.item, success.quantity)} role="status">
        <ShoppingBag size={19} />{success.item.name} added to your bag.
      </div>}
      {failure && <div className="notice error" role="alert">This sample add failed. Your bag is unchanged.</div>}
      {mode === "cart" ? <section className="store-card settings-card" data-cf-cart={cart === null ? "loading" : "ready"}>
        {!cart ? <p>Loading sample bag…</p> : !active.length ? <p data-cf-empty="">Your bag is empty.</p> :
          active.map(item => <div className="fixture-line" key={item.id} {...line(item, cart[item.id])}>
            <div><h2>{item.name}</h2><p>{item.variant} · {price.format(item.price / 100)}</p>
              <p><CalendarDays size={16} /> {item.eta || "Estimate unavailable"}</p></div>
            <div className="fixture-actions">
              <button className="button outline" aria-label={"Decrease " + item.name} onClick={() => update(item, cart[item.id] - 1)}><Minus size={17} /></button>
              <output aria-label="Quantity">{cart[item.id]}</output>
              <button className="button outline" aria-label={"Increase " + item.name} onClick={() => update(item, cart[item.id] + 1)}><Plus size={17} /></button>
              <button className="button outline" aria-label={"Remove " + item.name} onClick={() => update(item, 0)}><Trash2 size={17} /></button>
            </div>
          </div>)}
      </section> : <section className="store-card settings-card">
        {items.map(item => <div className="fixture-line" key={item.id}>
          <div><h2>{item.name}</h2><p>{item.variant} · {price.format(item.price / 100)}</p>
            <p><CalendarDays size={16} /> {item.eta || "Estimate unavailable"}</p></div>
          <button className="button primary" disabled={!cart} onClick={() => update(item, (cart?.[item.id] ?? 0) + 1, true)}>Add to bag</button>
        </div>)}
        <button className="button ghost" onClick={() => { setSuccess(null); setFailure(true); }}>Simulate failed add</button>
      </section>}
      <a href="/">Return to dashboard</a>
    </main>
  </>;
}
