"use client";

import { useMemo, useState } from "react";
import { ArrowUpRight, ScanLine, ShoppingCart, Tags } from "lucide-react";
import { Brand } from "@/app/ui/brand";
import { StoreMark } from "@/app/ui/cart-workspace";
import { DealsButton } from "@/app/ui/deals-button";
import { PriceComparison } from "@/app/ui/price-comparison";
import { ProductThumbnail } from "@/app/ui/product-thumbnail";
import { formatMoney } from "@/lib/money";
import { tryPricesRead, tryProducts } from "@/lib/try-products";

const suggestion = {
  exact: "Same product",
  similar: "Something similar",
  used: "Second-hand",
};

export function TryCarts() {
  const [selected, select] = useState<(typeof tryProducts)[number] | null>(null);
  const request = useMemo(() => selected && { store: selected.store, itemKey: selected.item.key }, [selected]);

  return <div className="try-page">
    <a className="skip" href="#try-main">Skip to sample carts</a>
    <header className="try-header"><div className="try-shell">
      <Brand />
      <span className="try-market">Canada <span aria-hidden="true">·</span> CAD</span>
    </div></header>

    <main id="try-main" className="try-shell">
      <section className="try-intro" aria-labelledby="try-title">
        <div className="try-heading">
          <h1 id="try-title">Is there a <em>better deal?</em></h1>
          <p>Pick an item from a sample shopping cart. Cartzz will check live retailer listings for the exact product, a similar option, or a second-hand offer.</p>
        </div>
        <aside className="try-explain try-explain-result">
          <ScanLine aria-hidden="true" size={21} />
          <div><h2>What Cartzz checks</h2>
            <p>Cartzz uses AI to identify the model and search for listings. It checks each candidate against the retailer page for price, variant and stock, then adds any stated delivery charge.</p></div>
        </aside>
      </section>

      <section className="try-carts" aria-labelledby="try-carts-title">
        <div className="try-carts-header">
          <div className="try-explain">
            <ShoppingCart aria-hidden="true" size={22} />
            <div><h2 id="try-carts-title">Sample carts by retailer</h2>
              <p>Each card represents one product in a shopper’s cart. The store label shows where the item came from, and the variant carries into the comparison.</p></div>
          </div>
          <aside className="try-explain try-explain-action">
            <Tags aria-hidden="true" size={21} />
            <div><h2>How to start</h2>
              <p>Select <strong>Find better deals</strong> on any item, then choose a comparison mode. The suggested mode is a starting point for that product.</p></div>
          </aside>
        </div>

        <ul className="try-grid">
          {tryProducts.map(product => <li className="try-card" key={product.item.key}>
            <div className="try-store"><StoreMark store={product.store} /><span>{product.retailer}</span>
              <span className="try-quantity">Qty {product.item.quantity}</span></div>
            <div className="try-photo"><ProductThumbnail item={product.item} /></div>
            <div className="try-item">
              <h3>{product.item.name}</h3>
              <p>{product.item.variant}</p>
              {product.item.pricePaise !== null && <p className="try-price">{formatMoney(product.item.pricePaise, "CAD")}</p>}
              <p className="try-suggest">Suggested <span>{suggestion[product.suggested]}</span></p>
            </div>
            <div className="try-actions">
              <DealsButton productName={product.item.name} onClick={() => select(product)} />
              <a className="try-original" href={product.item.url} target="_blank" rel="noreferrer"
                aria-label={`View ${product.item.name} at ${product.retailer}`}>Original listing <ArrowUpRight size={15} aria-hidden="true" /></a>
            </div>
          </li>)}
        </ul>
      </section>
      <p className="try-note">Listings are checked in the Canadian market. Availability and delivery can change by location. Sample prices are from {tryPricesRead} and may have changed.</p>
    </main>

    {selected && request && <PriceComparison key={selected.item.key} item={selected.item} request={request}
      lists={[]} wishlisted={false} onClose={() => select(null)} suggestedMode={selected.suggested} />}
  </div>;
}
