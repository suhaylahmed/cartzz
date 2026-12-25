"use client";

import { useState } from "react";
import { ArrowUpRight, Bookmark, MapPin, ShoppingBag, Trash2, X } from "lucide-react";
import { retailerName } from "@/lib/cart";
import { conditionLabel, isCatalogUrl } from "@/lib/comparison";
import { deliveryLabel } from "@/lib/delivery";
import { AnimatedMoney, AnimatedNumber } from "@/components/ui/number-flow";
import type { SavedItem, SavedList } from "@/lib/saved";
import { RetailerLogo } from "./brand";

const savedDay = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

const modeLabel = { exact: "Exact match", similar: "Similar", used: "Second-hand" } as const;

function SavedImage({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
  return <span className="product-thumb" aria-hidden="true">
    {src && !failed ? <img src={src} alt="" width={256} height={256} loading="lazy" decoding="async"
      referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : <ShoppingBag size={24} strokeWidth={1.5} />}
  </span>;
}

function SavedCard({ entry, busy, onRemove }: { entry: SavedItem; busy: boolean; onRemove: () => void }) {
  const off = entry.mrpPaise ? Math.round((1 - entry.pricePaise / entry.mrpPaise) * 100) : 0;
  const productUrl = isCatalogUrl(entry.url) ? "/api/saved/product?itemId=" + entry.id : entry.url;
  return <li className="product-card saved-card">
    <SavedImage src={entry.imageUrl} />
    <div className="product-copy">
      <span className="lc-badges">
        <span className={"lc-badge " + (entry.mode === "used" ? entry.condition : entry.mode === "similar" ? "fastest" : "cart")}>
          {entry.mode === "used" ? conditionLabel[entry.condition] : modeLabel[entry.mode]}</span>
      </span>
      <h3><a href={productUrl} target="_blank" rel="noreferrer" title={entry.title}>{entry.title}</a></h3>
      <p className="variant"><RetailerLogo url={entry.url} />{entry.store}</p>
      {entry.variant && <p className="lc-variant">{entry.variant}</p>}
      {entry.location && <p className="lc-location"><MapPin size={12} aria-hidden="true" />{entry.location}</p>}
    </div>
    <div className="compare-price">
      <strong><AnimatedMoney minor={entry.pricePaise} currency={entry.priceCurrency} /></strong>
      {entry.mrpPaise && <small><s><AnimatedMoney minor={entry.mrpPaise} currency={entry.priceCurrency} /></s>{off > 0 && <> · <AnimatedNumber value={off} suffix="%" /> off</>}</small>}
      <small>Price on {savedDay.format(new Date(entry.checkedAt))}</small>
    </div>
    <p className="saved-found">Found for {entry.foundFor} in your {retailerName(entry.foundIn)} cart
      {entry.delivery ? <> · delivery was {deliveryLabel(entry.delivery)}</> : null}</p>
    <div className="lc-actions">
      <a className="button primary lc-open" href={productUrl} target="_blank" rel="noreferrer">
        View on {entry.store.length > 18 ? "store" : entry.store} <ArrowUpRight size={15} /></a>
      <button type="button" className="icon-button saved-remove" disabled={busy} onClick={onRemove}
        aria-label={"Remove " + entry.title + " from this list"}><Trash2 size={16} /></button>
    </div>
  </li>;
}

export function SavedListView({ list, busy, onRemove, onDelete }: {
  list: SavedList; busy: boolean; onRemove: (itemId: string) => void; onDelete: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const oneCurrency = new Set(list.items.map(item => item.priceCurrency ?? "INR")).size === 1;
  const cheapest = oneCurrency && list.items.reduce<SavedItem | undefined>(
    (best, entry) => !best || entry.pricePaise < best.pricePaise ? entry : best, undefined);
  return <>
    <header className="page-title saved-title">
      <div>
        <h1>{list.name}</h1>
        <p><AnimatedNumber value={list.items.length} /> {list.items.length === 1 ? "item" : "items"}
          {cheapest && list.items.length > 1 && <> · Lowest <AnimatedMoney minor={cheapest.pricePaise} currency={cheapest.priceCurrency} /> at {cheapest.store}</>}
          {" "}· Prices are what each page showed when you saved it.</p>
      </div>
      <button type="button" className="button outline danger" disabled={busy} onClick={() => setConfirm(true)}>
        <Trash2 size={15} />Delete list</button>
    </header>
    {confirm && <div className="notice confirmation" role="group" aria-label="Confirm list deletion">
      <div><strong>Delete “{list.name}”?</strong><p>This removes the list and its {list.items.length} saved
        {list.items.length === 1 ? " item" : " items"}. Your synced carts aren’t affected.</p></div>
      <button className="button outline" disabled={busy} onClick={() => setConfirm(false)}><X size={15} />Cancel</button>
      <button className="button primary" disabled={busy} onClick={onDelete}>{busy ? "Working…" : "Delete list"}</button>
    </div>}
    {list.items.length ? <ul className="saved-grid" aria-label={list.name}>
      {list.items.map(entry => <SavedCard key={entry.id} entry={entry} busy={busy} onRemove={() => onRemove(entry.id)} />)}
    </ul> : <div className="empty-state cart-empty">
      <Bookmark size={32} strokeWidth={1.5} /><h2>This list is empty</h2>
      <p>Choose <strong>Find better deals</strong> on a cart item, then <strong>Save</strong> a result to add it to this list.</p>
    </div>}
  </>;
}
