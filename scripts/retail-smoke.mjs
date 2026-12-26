// End-to-end check of Best Buy, Adidas and Sephora in several countries: existing carts, an add from a product page,
// quantity edits, removals and empty carts, from the store's page to the dashboard. Playwright serves every retailer
// request locally. The markup is cut down from each store's live guest cart (December 2026), with the traps seen there:
// line totals, a price per 100 g, a quantity that lags behind the count, and an empty page for a cart that isn't empty.
// Run against an isolated pilot server, never the live dashboard, with the same setup as web-stores-smoke.mjs.
// Pass store ids to run only those, for example `node scripts/retail-smoke.mjs web:adidas.de`.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { resolve } from "node:path";
import { retailerRegions } from "../lib/web-stores.ts";

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000";
const extension = resolve(process.env.CARTFOLIO_EXTENSION_DIR || "extension-dist/demo");
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="90"/>';
const only = process.argv.slice(2);
const fixed = minor => (minor / 100).toFixed(2);
const comma = minor => fixed(minor).replace(".", ",");
const units = lines => lines.reduce((sum, line) => sum + line.n, 0);
const drop = line => `<button data-act="drop:${line.id}">x</button><button data-act="more:${line.id}">+</button>`;
const select = (attributes, line) => `<select ${attributes}>${[1, 2, 3, 4].map(n => `<option value="${n}"${n === line.n ? " selected" : ""}>${n}</option>`).join("")}</select>`;
const photo = src => `<img itemprop="image" width="90" height="90" src="${src}" alt="">`;
/** A suggestion with everything a cart line has, which must never be recorded. */
const suggestions = `<div class="popular"><h2>Popular right now</h2><div class="tile">${photo("https://cdn.shopify.com/s/files/console.jpg")}
  <a href="/product/console-999999">PlayStation 5 Console Digital Edition</a><span>$449.99</span><select aria-label="Quantity"><option>1</option></select></div></div>`;

const shops = {
  "web:bestbuy.com": {
    host: "www.bestbuy.com", cart: "/cart", currency: "USD", price: 1999,
    lines: [{ id: "a1b2-1", name: "Insignia 6' USB-C Cable - Black", n: 2, unit: 1999 }, { id: "a1b2-2", name: "Logitech M185 Mouse", n: 1, unit: 1499 }],
    added: { id: "a1b2-3", name: "SanDisk 128GB microSD Card", n: 1, unit: 2250 }, add: '<button data-testid="plp-add-to-cart-6643280" data-act="add">Add to cart</button>',
    url: line => `https://www.bestbuy.com/product/item/J3G/sku/${line.id.slice(-1)}`,
    badge: (lines, stale) => `<a data-lid="hdr_carticon" href="/cart" aria-label="cart, ${stale ?? units(lines)} items"><svg></svg></a>`,
    render: lines => `<main><div id="cartApp"><div class="page-spinner page-spinner--out"></div>${lines.length ? `<h1>Your Cart</h1><div class="item-list">${lines.map(line =>
      `<section class="card" data-test-lineitemid="${line.id}" data-test-sku="${line.id}"><div data-test-lineitemid="${line.id}">${photo("https://pisces.bbystatic.com/image2/a.jpg")}
      <a id="cart-${line.id}" href="/product/item/J3G/sku/${line.id.slice(-1)}">${line.name}</a><div class="fulfillment-tile__detail">Tue, Dec 29</div>
      ${select('data-testid="cart-item-quantity__native-select"', line)}
      <div data-testid="cart-item__price"><div class="price-block"><div class="price-block__primary-price"><span class="sr-only">$${fixed(line.unit * line.n)}</span></div>
      <div>Save $10</div><div>Comp. Value: $49.98</div>${line.n > 1 ? `<div>($${fixed(line.unit)} each)</div>` : ""}</div></div>${drop(line)}</div></section>`).join("")}</div>`
      : '<div class="empty-cart-redesign"><div>Your cart is empty.</div></div>'}</div>${suggestions}</main>`
  },
  "web:bestbuy.ca": {
    host: "www.bestbuy.ca", cart: "/en-ca/basket", currency: "CAD",
    lines: [{ id: "18248948", name: "Sony WH-CH520 Headphones", n: 2, unit: 6999 }, { id: "17000001", name: "HDMI Cable 1.8m (6 Ft)", n: 1, unit: 1299 }],
    added: { id: "16999999", name: "Kindle Paperwhite", n: 1, unit: 18999 }, add: '<button data-testid="add-to-cart-button" data-act="add">Ajouter</button>',
    url: line => `https://www.bestbuy.ca/en-ca/product/item/${line.id}`,
    badge: lines => `<a data-automation="x-basket" href="/en-ca/basket" aria-label="${lines.length ? `Cart ${units(lines)} items` : "Cart"}"></a>`,
    render: lines => lines.length ? `<div><h1 data-automation="cart-title">Your Cart</h1>${lines.map(line => `<div id="cart-scroll-target-${line.id}" data-sku="${line.id}">
      <div aria-busy="true" style="display:none"></div><section data-automation="lineitem-parentproduct">${photo("https://multimedia.bbycastatic.ca/multimedia/products/150x150/a.jpg")}
      <a href="/en-ca/product/item/${line.id}"><span data-automation="product-name">${line.name}</span></a><div data-automation="product-price"><span>$${fixed(line.unit)}</span></div>
      <input name="quantity" value="${line.n}">${drop(line)}</section><table><tr><td>Product Total</td><td>$${fixed(line.unit * line.n)}</td></tr></table></div>`).join("")}
      <h2>Your Saved Items (0 items)</h2></div>${suggestions}` : `<div><h2>Looks like it's empty!</h2></div>${suggestions}`
  },
  "web:adidas.de": {
    host: "www.adidas.de", cart: "/cart", currency: "EUR", lag: true,
    lines: [{ id: "B75806_610", name: "Samba OG Schuh", variant: ["Cloud White", "Größe: 42"], n: 1, unit: 12000 },
      { id: "B75806_650", name: "Samba OG Schuh", variant: ["Cloud White", "Größe: 44"], n: 2, unit: 9000, was: 12000 }],
    added: { id: "LI9740_550", name: "Zebra Socken", variant: ["White", "Größe: M"], n: 1, unit: 1299 },
    add: '<button data-auto-id="add-to-bag" data-act="add">In den Einkaufswagen</button>',
    url: line => `https://www.adidas.de/schuh/${line.id.split("_")[0]}.html`,
    badge: lines => `<a data-auto-id="cart-button" href="/cart"><span data-auto-id="cart-count">${lines.length ? units(lines) : "Dein Warenkorb ist leer"}</span></a>`,
    render: (lines, shown = lines) => lines.length ? `<main><h1>Dein Warenkorb</h1><span data-auto-id="glass-cart-total-quantity">(${units(lines)} Artikel)</span>${shown.map((line, index) => `<div data-auto-id="glass-cart-line-item">
      <a href="/schuh/${line.id.split("_")[0]}.html?forceSelSize=${line.id}"><img data-auto-id="glass-cart-line-item-image" width="90" height="90" src="https://assets.adidas.com/images/w_280,h_280/samba.jpg"></a>
      <a class="title" href="/schuh/${line.id.split("_")[0]}.html?forceSelSize=${line.id}"><span data-auto-id="glass-cart-line-item-name">${line.name}</span></a>
      <span data-auto-id="cart-line-item-attribute-color">${line.variant[0]}</span><span data-auto-id="glass-cart-line-item-attributes">${line.variant[1]}</span>
      <div data-auto-id="glass-cart-line-item-price">${line.was ? `<div class="gl-price-item gl-price-item--crossed">${comma(line.was * line.n)} €</div><div class="gl-price-item gl-price-item--sale">${comma(line.unit * line.n)} €</div>`
        : `<div class="gl-price-item">${comma(lines[index].unit * lines[index].n)} €</div>`}</div>
      <div data-auto-id="glass-cart-line-item-quantity" id="glass-cart-line-item-quantity-${line.id}">${select('data-auto-id="glass-cart-line-item-quantity-dropdown"', line)}</div>${drop(line)}</div>`).join("")}${suggestions}</main>`
      : `<main><h1 data-auto-id="glass-cart-empty-title">Dein Warenkorb ist leer</h1>${suggestions}</main>`
  },
  "web:sephora.com": {
    host: "www.sephora.com", cart: "/basket", currency: "CAD",
    lines: [{ id: "3038833", name: "Saie CityStick Skin Tint", variant: ["Color: Shade 6"], n: 2, unit: 5000 }, { id: "2222222", name: "Tower 28 SOS Spray", variant: ["Size: 120 mL"], n: 1, unit: 3800 }],
    added: { id: "1111111", name: "Rare Beauty Soft Pinch Blush", variant: ["Color: Joy"], n: 1, unit: 3200 },
    add: '<button data-at="add_to_basket_btn" data-act="add">Add to Basket Get It Shipped</button>', message: "Added for Get It Shipped",
    url: line => `https://www.sephora.com/product/item-P${line.id}?skuId=${line.id}`,
    badge: lines => `<button data-at="current_country" aria-label="Current Language Selected,  Canada - English">CA</button><a href="/basket" aria-label="Basket"><span data-at="basket_count">${units(lines) || ""}</span></a>`,
    render: lines => lines.length ? `<main><h1 data-at="basket_header">Shipping and Delivery Basket (${units(lines)})</h1><h2 data-at="bsk__items_label">Get It Shipped (${units(lines)})</h2>
      ${lines.map(line => `<div data-at="product_refinement">${photo("https://www.sephora.com/productimages/sku/s" + line.id + "-main-zoom.jpg?imwidth=74")}<a href="/product/item-P${line.id}?skuId=${line.id}">
      <span data-at="bsk_sku_brand">${line.name.split(" ")[0]}</span> <span data-at="bsk_sku_name">${line.name.split(" ").slice(1).join(" ")}</span></a>
      <div data-at="sku_size">SIZE 0.28 oz•ITEM ${line.id}</div><div data-at="item_variation_type">${line.variant[0]}</div>${select(`data-at="sku_qty" id="qty_${line.id}"`, line)}
      <b data-at="bsk_sku_price">$${fixed(line.unit * line.n)}</b>${drop(line)}</div>`).join("")}
      <div data-at="product_refinement"><span data-at="bsk_sku_name">Free sample</span><b data-at="bsk_sku_price">$0.00</b></div>${suggestions}</main>`
      : `<main><p data-at="empty_basket_message">Your basket is currently empty.</p>${suggestions}</main>`
  },
  "web:sephora.fr": {
    host: "www.sephora.fr", cart: "/panier", currency: "EUR",
    lines: [{ id: "386521", name: "BIODANCE Masque Collagène", variant: ["34 g"], n: 2, unit: 499 }, { id: "400001", name: "FENTY Gloss Bomb", variant: ["Fu$$y"], n: 1, unit: 2300 }],
    added: { id: "400002", name: "DIOR Addict", variant: ["001 Pink"], n: 1, unit: 4100 }, add: '<button data-testid="add-to-basket-button" data-act="add">Ajouter</button>', message: "Ajouté au panier",
    url: line => `https://www.sephora.fr/p/item-${line.id}.html`,
    badge: lines => `<button data-testid="header__btn__cart"><span>${units(lines) || ""}</span></button>`,
    render: lines => `<div id="main" role="main" class="pt_cart">${lines.length ? `<h1>Panier</h1><div class="cart-items">${lines.map(line => `<div class="grid-item" data-productid="${line.id}">
      ${photo("https://media.sephora.eu/content/dam/" + line.id + "-media_swatch.jpg?scaleWidth=180")}<div class="product-item-title"><div class="brand"><a href="/marques/x/">${line.name.split(" ")[0]}</a></div>
      <div class="name"><a href="/p/item-${line.id}.html">${line.name.split(" ").slice(1).join(" ")}</a></div></div><div class="details"><span class="value">${line.variant[0]}</span></div>
      ${select('class="qty-selector"', line)}<div class="unit-price">14,68 € / 100 g</div><div class="product-sales-price">${comma(line.unit * line.n)} €</div>${drop(line)}</div>`).join("")}</div>`
      : '<div class="cart-empty-msg">Votre panier est vide</div>'}${suggestions}</div>`
  },
  "web:sephora.co.uk": {
    host: "www.sephora.co.uk", cart: "/shop/basket", currency: "GBP",
    lines: [{ id: "123", name: "The Ordinary Niacinamide 30ml", n: 2, unit: 570 }, { id: "124", name: "Laneige Lip Mask", n: 1, unit: 1900 }],
    added: { id: "125", name: "Glow Recipe Dew Drops", n: 1, unit: 3100 }, add: '<button id="buyProduct" data-act="add">Add to Bag</button>',
    url: line => `https://www.sephora.co.uk/p/item-${line.id}`, badge: lines => `<a href="/shop/basket"><span class="count-badge">${units(lines) || ""}</span></a>`,
    render: lines => lines.length ? `<main><h1>Your bag</h1>${lines.map(line => `<div class="bagItem">${photo("https://cdn1.feelunique.com/img/products/" + line.id + ".jpg")}<a class="product-title" href="/p/item-${line.id}">${line.name}</a>
      ${select(`class="qty" name="basketqty[${line.id}]"`, line)}<span class="total-price">£${fixed(line.unit * line.n)}</span>${drop(line)}</div>`).join("")}${suggestions}</main>`
      : `<main><div id="emptybasket">You have no items in your shopping bag.</div>${suggestions}</main>`
  },
  "web:sephora.com.au": {
    host: "www.sephora.com.au", cart: "/cart", currency: "AUD",
    lines: [{ id: "243598", name: "SUMMER FRIDAYS Lip Butter Balm", variant: ["Vanilla"], n: 2, unit: 4000 }, { id: "243600", name: "SUMMER FRIDAYS Lip Butter Balm", variant: ["Cherry"], n: 1, unit: 4000 }],
    added: { id: "555", name: "TATCHA Dewy Cream", variant: ["50ml"], n: 1, unit: 10900 }, add: '<button data-act="add">Add to Bag</button>',
    url: line => `https://www.sephora.com.au/products/item/v/${line.id}`, badge: lines => `<a class="cart-link" href="/cart"><span class="count">${units(lines) || ""}</span></a>`,
    render: lines => lines.length ? `<div class="cart">${lines.map(line => `<div class="cart-line-item">${photo("https://image-optimizer-reg.production.sephora-asia.net/images/product_images/" + line.id + ".jpg")}
      <div class="brand-name">${line.name.match(/^[A-Z ]+(?= )/)[0]}</div><a class="product-name" href="/products/item/v/${line.id}">${line.name.replace(/^[A-Z ]+ /, "")}</a>
      <div class="variant-container"><select><option value="1">Other</option><option value="${line.id}" selected>${line.variant[0]}</option></select></div>
      <div class="price-container variant-price">$${fixed(line.unit)}</div><div class="qty-container">${select("", line)}</div><div class="subtotal body-m">$${fixed(line.unit * line.n)}</div>${drop(line)}</div>`).join("")}${suggestions}</div>`
      : `<div class="cart"><div class="cart-empty-line-items">Your shopping bag is empty</div>${suggestions}</div>`
  },
  "web:sephora.com.br": {
    host: "www.sephora.com.br", cart: "/checkout/cart/", currency: "BRL",
    lines: [{ id: "77001", name: "Sephora Collection Batom Cream Lip", variant: ["01 Always Red"], n: 2, unit: 8900 }, { id: "77002", name: "Clinique Rímel", variant: ["Preto"], n: 1, unit: 125900 }],
    added: { id: "77003", name: "Lancôme Perfume", variant: ["50 ml"], n: 1, unit: 59900 }, add: '<button id="add-to-cart" data-act="add">Adicionar à Sacola</button>',
    url: line => `https://www.sephora.com.br/item-${line.id}.html`, badge: lines => `<header><a href="/checkout/cart/" aria-label="Sacola"><span>${units(lines) || ""}</span></a></header>`,
    render: lines => lines.length ? `<main>${lines.map(line => `<div class="grid-item" data-uuid="u${line.id}">${photo("https://www.sephora.com.br/dw/image/" + line.id + ".jpg")}
      <div data-auto-id="link-product-title">${line.name.split(" ")[0]}</div><div data-auto-id="link-product-name"><a href="/item-${line.id}.html">${line.name.split(" ").slice(1).join(" ")}</a></div>
      <div class="details"><span class="value">${line.variant[0]}</span></div><span data-auto-id="span-unit-price">R$ ${comma(line.unit).replace(/(\d)(\d{3},)/, "$1.$2")}</span>
      <input data-auto-id="input-amount-product" value="${line.n}"><span data-auto-id="span-product-price">R$ ${comma(line.unit * line.n)}</span><button class="remove-item-btn" data-sku="${line.id}"></button>${drop(line)}</div>`).join("")}${suggestions}</main>`
      : `<main><div class="cart-empty"><p>Sua sacola está vazia</p></div>${suggestions}</main>`
  }
};
const byHost = Object.fromEntries(Object.entries(shops).map(([id, shop]) => [shop.host, { id, ...shop }]));
let falseEmpty = false;

function respond(route) {
  const url = new URL(route.request().url());
  const shop = byHost[url.hostname];
  if (!shop || route.request().resourceType() === "image") return route.fulfill({ contentType: "image/svg+xml", body: svg });
  const act = url.searchParams.get("act");
  const { lines } = shops[shop.id];
  const before = lines.map(line => ({ ...line }));
  const count = units(lines);
  if (act) {
    const [kind, id] = act.split(":");
    if (kind === "add") lines.push({ ...shop.added });
    if (kind === "more") lines.find(line => line.id === id).n++;
    if (kind === "drop") lines.splice(lines.findIndex(line => line.id === id), 1);
  }
  const onCart = url.pathname === shop.cart;
  // Adidas shows the old quantity beside the new price and count for a few seconds.
  const stale = shop.lag && act?.startsWith("more") ? `<template id="late">${shop.badge(lines)}${shop.render(lines)}</template>` : "";
  const page = !onCart ? `${shop.badge(lines)}<main><h1>${shop.added.name}</h1>${shop.add}<div id="toast" role="status" hidden>${shop.message ?? "Added"}</div></main>`
    : falseEmpty ? shop.badge(lines) + shop.render([])
    // Best Buy's header keeps the old count after the last line is removed.
    : shop.badge(lines, act?.startsWith("drop") ? count : undefined) + shop.render(lines, stale ? before : lines) + stale;
  return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><meta charset="utf-8"><body><div id="page">${page}</div><script>
    document.addEventListener("click", async event => { const act = event.target.closest("[data-act]")?.dataset.act; if (!act) return;
      const html = await (await fetch("?act=" + encodeURIComponent(act))).text();
      if (act === "add") { document.querySelector("#toast").hidden = false; return; }
      const target = document.querySelector("#page");
      target.innerHTML = new DOMParser().parseFromString(html, "text/html").querySelector("#page").innerHTML;
      const late = target.querySelector("#late"); if (late) setTimeout(() => { target.innerHTML = late.innerHTML; }, 3500); });</script>` });
}

async function until(read, name, timeout = 20000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await read().catch(error => error);
    if (last && !(last instanceof Error)) return last;
    await new Promise(done => setTimeout(done, 150));
  }
  throw new Error("Timed out waiting for " + name + (last instanceof Error ? ": " + last.message : ""));
}

const browser = await chromium.launchPersistentContext("", { channel: "chromium", headless: true,
  args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension] });
try {
  await browser.route("https://**/*", respond);
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent("serviceworker");
  const web = browser.pages()[0] ?? await browser.newPage();
  await web.goto(origin);
  await web.getByRole("button", { name: "Open local dashboard" }).click();
  await web.getByRole("heading", { name: "Shopping carts" }).waitFor();
  const popup = await browser.newPage();
  await popup.goto(worker.url().replace(/worker\.js$/, "popup.html"));
  await popup.getByRole("button", { name: "Pair Chrome", exact: true }).click();
  const code = popup.locator("#code").filter({ hasText: /^[A-F0-9]{8}$/ });
  await code.waitFor();
  const pageEvent = browser.waitForEvent("page");
  await popup.getByRole("button", { name: "Open pairing page" }).click();
  const pair = await pageEvent;
  await pair.getByLabel("Pairing code").fill(await code.getAttribute("data-code"));
  await pair.getByRole("button", { name: "Pair Chrome", exact: true }).click();
  await pair.getByRole("heading", { name: "Chrome is paired." }).waitFor();
  await pair.close();
  await popup.reload();
  await popup.locator("#paired-mark").waitFor({ timeout: 20000 });
  const cart = async store => (await (await browser.request.get(origin + "/api/dashboard")).json()).carts.find(entry => entry.store === store);
  const brief = item => [item.name, item.variant, item.quantity, item.pricePaise, item.priceCurrency];
  const expected = shop => shop.lines.map(line => [line.name, line.variant?.join(" · ") ?? null, line.n, line.unit, shop.currency]).sort();
  const shows = (store, step) => until(async () => {
    const items = (await cart(store))?.items ?? [];
    const found = JSON.stringify(items.map(brief).sort()), wanted = JSON.stringify(expected(shops[store]));
    if (found === wanted) return items;
    throw new Error(found + " instead of " + wanted);
  }, store + " " + step);
  const quietly = async (store, ms, step) => {
    const saved = JSON.stringify((await cart(store)).items.map(brief));
    const end = Date.now() + ms;
    while (Date.now() < end) {
      assert.equal(JSON.stringify((await cart(store)).items.map(brief)), saved, store + " " + step);
      await new Promise(done => setTimeout(done, 200));
    }
  };

  for (const brand of ["bestbuy", "adidas", "sephora"]) {
    await popup.locator(`summary:has(#${brand}-status)`).click();
    assert.equal(await popup.locator(`#${brand}-regions a`).count(), retailerRegions(brand).length);
    assert.equal(await popup.locator(`#${brand}-switch`).getAttribute("aria-checked"), "true", brand + " starts on");
  }
  if (process.env.CARTFOLIO_SCREENSHOT_DIR) await popup.screenshot({ path: resolve(process.env.CARTFOLIO_SCREENSHOT_DIR, "retail-popup.png"), fullPage: true });

  for (const [store, shop] of Object.entries(shops)) {
    if (only.length && !only.includes(store)) continue;
    const tab = await browser.newPage();
    const open = async path => { await tab.goto("https://" + shop.host + path); await tab.bringToFront(); };
    await open(shop.cart);
    const items = await shows(store, "existing cart");
    for (const line of shop.lines) {
      const item = items.find(entry => entry.name === line.name && entry.variant === (line.variant?.join(" · ") ?? null));
      assert.equal(item.url, shop.url(line), store + " product link");
      assert.ok(item.imageUrl, store + " photo");
    }
    assert.equal(new Set(items.map(item => item.key)).size, items.length);
    await open("/product/new");
    await tab.locator("[data-act=add]").click();
    await shows(store, "add from a product page");
    if (process.env.CARTFOLIO_SCREENSHOT_DIR && store === "web:sephora.com.br") {
      await web.bringToFront(); await web.reload();
      await web.getByRole("navigation", { name: "Retailers" }).waitFor();
      await web.screenshot({ path: resolve(process.env.CARTFOLIO_SCREENSHOT_DIR, "retail-dashboard.png"), fullPage: true });
    }
    await open(shop.cart);
    await shows(store, "the same cart again");
    await tab.locator("[data-act^=more]").first().click();
    if (shop.lag) await quietly(store, 2500, "keeps the last cart while the quantity lags");
    await shows(store, "quantity change");
    if (store === "web:bestbuy.com") {
      falseEmpty = true;
      await open(shop.cart);
      await quietly(store, 5000, "keeps its lines when the page wrongly says it is empty");
      await until(async () => (await cart(store)).attention, store + " to ask for another look");
      falseEmpty = false;
      await open(shop.cart);
      await shows(store, "cart after the false empty page");
    }
    while (shop.lines.length) {
      await tab.locator("[data-act^=drop]").first().click();
      await shows(store, "removal down to " + shop.lines.length);
    }
    assert.equal((await cart(store)).attention, false, store + " empty cart is confirmed");
    await tab.close();
    console.log(store + " passed existing cart, add, quantity, removals and empty cart.");
  }
  console.log("Retail regression passed.");
} finally {
  await browser.close();
}
