// End-to-end check of AliExpress, IKEA, Etsy and eBay's regional sites: existing carts, adds, quantities, removals and
// empty carts, from the store's page to the dashboard. Every retailer request is served locally by Playwright.
// The markup is cut down from each store's live guest cart (December 2026). Etsy's one-of-a-kind line without a
// quantity box and its line price for several units are assumptions: only one unit of one item was seen live.
// Run against an isolated pilot server, never the live dashboard, with the same setup as web-stores-smoke.mjs.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { resolve } from "node:path";

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000";
const extension = resolve(process.env.CARTFOLIO_EXTENSION_DIR || "extension-dist/demo");
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="90"/>';
const state = {
  ali: [{ id: "1005013883062255", name: "Clear Magnetic Phone Case", sku: "Pink/For Galaxy S23Ultra", price: "10.78", was: "", n: 2 },
    { id: "1005013646670808", name: "Liquid Silicone Case", sku: "A/iPhone 18 Pro", price: "6.44", was: "13.41", n: 1 }],
  us: [{ no: "405.036.26", name: "GLADELIG", text: "Mug, blue, 13 oz", price: 600, n: 2 }],
  ca: [{ no: "704.378.14", name: "BARLAST", text: 'Floor lamp, black/white, 150 cm (59 ")', price: 999, n: 1 }],
  etsy: [{ id: "1234567890", name: "Handmade Ceramic Mug", option: "Quantity: Single (1 Mug)", price: "32.50", n: 1 }, { id: "2234567890", name: "One of a kind Vase", price: "80.00", n: 1, single: true }],
  ebay: [{ id: "397920123845", name: "Logitech M185 Mouse", price: "9.00", n: 1 }]
};
const saved = { us: [], ca: [{ no: "700.963.77", name: "FADO", text: 'Table lamp, white, 25 cm (10 ")', price: 3499, n: 1 }] };
let aliRendered = Infinity;
const money = minor => (minor / 100).toFixed(2);
const photo = "https://ae-pic-a1.aliexpress-media.com/kf/S7dd8cab9a26.png_220x220.png_.avif";

function aliCart() {
  const lines = state.ali;
  const row = line => `<div class="cart-product activity_cart_product"><div class="cart-product-body"><a href="/item/${line.id}.html?mp=1&amp;pdp_npi=6%40dis">
    <div class="cart-product-img" style="width:120px;height:120px;background-image:url(&quot;${photo}&quot;)"><div>Only 3 left</div></div></a></div>
    <div class="cart-product-info"><a class="cart-product-name-title" title="${line.name}" href="/item/${line.id}.html?mp=1&amp;pdp_npi=6%40dis">${line.name}</a>
    <div class="cart-product-sku"><button><span><div class="skuStr" title="${line.sku}">${line.sku}</div></span></button></div>
    <div class="cart-product-block-price-wrapper"><div class="cart-product-price-activity" aria-label="C$${line.price}"><span style="display:flex">${
      ["C$", ...line.price].map(char => `<span>${char}</span>`).join("")}</span></div>
      ${line.was ? `<div class="cart-product-price-s">C$${line.was}</div><div><span>Save C$6.97</span></div>` : ""}</div>
    <div class="comet-v2-input-number"><div class="comet-v2-input-number-btn-decrease" aria-label="decrease">−</div>
      <input type="text" class="comet-v2-input-number-input" aria-label="number" value="${line.n}">
      <div role="button" class="comet-v2-input-number-btn-increase" aria-label="increase" data-act="more:${line.id}">+</div></div>
    <span role="button" aria-label="delete product" data-act="drop:${line.id}">x</span></div></div>`;
  return `<div class="cart-body"><div class="cart-header-title"><div>Cart ${lines.length ? `(${lines.length})` : ""}</div></div>${lines.length
    ? `<div class="cart-list">${lines.slice(0, aliRendered).map(row).join("")}</div>`
    : '<div class="cart-empty-wrap"><span>Your cart is empty</span></div>'}</div>`;
}
function ikeaCart(market) {
  const row = line => `<li><div itemscope itemtype="http://schema.org/Product"><div aria-hidden="true" data-testid="product_image">
    <img itemprop="image" alt="${line.name} ART" width="90" height="90" src="https://www.ikea.com/${market}/en/images/products/${line.name.toLowerCase()}_s5.jpg?f=xxxs"></div>
    <span class="cart-ingka-product-identifier"><span class="cart-ingka-product-identifier__value">${line.no}</span></span>
    <h2><span><a href="https://www.ikea.com/${market}/en/p/-${line.no.replaceAll(".", "")}">${line.name}</a></span> <span>${line.text}</span></h2>
    <div><span aria-hidden="true"><span><span>$</span><span>${money(line.price * line.n).split(".")[0]}</span></span><span>.${money(line.price * line.n).split(".")[1]}</span></span><span>$ ${money(line.price * line.n)}</span></div>
    ${line.n > 1 ? `<div><span>$ ${money(line.price)}</span>/piece</div>` : ""}
    ${market === "ca" ? '<div><a href="#" role="button">Repair and parts availability - Notice for customers in Québec.</a></div>' : ""}
    <div class="cart-ingka-quantity-stepper"><input class="cart-ingka-quantity-stepper__input" type="text" aria-label="Enter quantity of ${line.name}" value="${line.n}">
    <button aria-label="Increase quantity of ${line.name}" data-act="more:${line.no}">+</button>
    <button aria-label="Decrease quantity of ${line.name}" data-act="drop:${line.no}">−</button></div>
    <a href="#" role="button" data-act="save:${line.no}">Save for later</a></div></li>`;
  const tile = (line, buttons) => `<li class="_gridItem_1fsp5_32"><div data-testid="product_image"><img itemprop="image" alt="" width="90" height="90"
    src="https://www.ikea.com/${market}/en/images/products/${line.name.toLowerCase()}_s5.jpg?f=xxs"></div><h2><a href="https://www.ikea.com/${market}/en/p/-${line.no.replaceAll(".", "")}">${line.name}</a> <span>${line.text}</span></h2>
    <span>$ ${money(line.price)}</span>${buttons > 1 ? `<p>Quantity: ${line.n}</p>` : ""}<div class="_buttonContainer_137tn_1"><button aria-label="Add ${line.name} to the shopping bag" data-act="unsave:${line.no}">+</button>${
      buttons > 1 ? `<button aria-label="Remove ${line.name}" data-act="forget:${line.no}">x</button>` : ""}</div></li>`;
  const extras = `${saved[market].length ? `<div><h2>Saved for later</h2><ul class="_grid_1fsp5_1">${saved[market].map(line => tile(line, 2)).join("")}</ul></div>` : ""}
    <div class="_recommendations_15gcv_5568"><h2>Everyday essentials for you</h2><ul class="_grid_1fsp5_1">${tile({ no: "206.111.08", name: "FRAKTA", text: "Bag, large, blue", price: 100 }, 1)}</ul></div>`;
  return `<main>${state[market].length ? `<h1>Shopping cart</h1><ul>${state[market].map(row).join("")}</ul>`
    : '<div class="_emptyCartContainer_i5cuc_5568"><h1>Your shopping bag is empty</h1></div>'}${extras}</main>`;
}
const etsyTiles = [["4576574613", "Stoneware Potters Coffee Mug", "53.00"], ["4641516657", "Handmade Ceramic Espresso Mug", "44.98"], ["4375974857", "Custom Secret Message Mug", "71.49"]];
/** Etsy's suggestions can appear before the basket does, so a fresh page load adds the basket a moment later. */
function etsyCart(fresh) {
  const row = line => `<div class="wt-display-flex-xs wt-pt-xs-1"><div class="wt-flex-xs-1"><a aria-label="${line.name}" href="/ca/listing/${line.id}/item?ref=cart">
    <img data-selector="listing-thumbnail" width="90" height="90" src="https://i.etsystatic.com/1/r/il/${line.id}/il_340x270.jpg" alt=""></a></div>
    <div class="wt-flex-xs-3"><p data-listing-title-wrapper><a data-listing-title href="/ca/listing/${line.id}/item?ref=cart">${line.name}</a></p>
    <div data-cart-list-variations>${line.option ? `<span class="wt-badge">${line.option}</span>` : ""}</div><span>Only 4 left and in 5 baskets</span>
    ${line.single ? "" : `<select name="listing-quantity" aria-label="Quantity of ${line.name}"><option value="${line.n}" selected>${line.n}</option></select>`}
    <a role="button" href="/cart/#">Edit</a><a role="button" href="/cart/#">Save for later</a><a role="button" aria-label="Remove listing" data-act="drop:${line.id}">Remove</a>
    <p class="wt-text-title-large"><span class="money"><span class="currency-symbol">CA$</span><span class="currency-value">${line.price}</span></span></p></div></div>`;
  const cart = state.etsy.length ? `<div data-multi-shop-cart><ul class="cart-list-items"><li data-multi-shop-cart-single><div class="shop-details"><img width="40" height="40" src="https://i.etsystatic.com/shop.jpg" alt=""><a href="/ca/shop/Mugs">TheLongGrassStudio</a></div>${
    state.etsy.map(row).join("")}</li></ul><h2>Delivery</h2><span class="money">CA$53.00</span></div><h1 style="display:none">Your basket is empty.</h1>` : "<h1>Your basket is empty.</h1>";
  return `<main id="content"><h1 style="display:none">Bear with us, we’re submitting your order.</h1>${fresh ? `<template id="late">${cart}</template>` : cart}
    <div><h2>Related items you may like</h2><ul>${etsyTiles.map(([id, name, price]) => `<li><div class="listing-card"><div><img width="160" height="120" src="https://i.etsystatic.com/1/r/il/${id}/il_340x270.jpg" alt=""></div>
    <h3><a href="/ca/listing/${id}/item?ref=cart_recs">${name}</a></h3><p><span class="currency-symbol">CA$</span><span class="currency-value">${price}</span></p></div><button><span>Add to basket</span></button></li>`).join("")}</ul></div></main>`;
}
function ebayCart() {
  return `<main id="mainContent"><h1>Cart</h1>${state.ebay.length ? state.ebay.map(line => `<div class="cart-bucket"><img width="30" height="30" src="https://i.ebayimg.com/images/g/seller/s-l225.webp" alt="">
    <div class="line-item-ctr"><div class="listsummary"><div class="page-grid listsummary-container"><div class="grid-item-image"><img aria-hidden="true" width="90" height="90" src="https://i.ebayimg.com/images/g/mouse/s-l225.webp" alt=""></div>
    <h3 class="item-title"><a href="https://www.ebay.co.uk/itm/${line.id}?hash=1">${line.name}</a></h3><div class="item-condition"><span>New</span></div>
    <div class="grid-item-price"><div class="item-price"><span>£${line.price}</span></div></div><div class="logistics-costs">+ £3.00</div>
    <div class="grid-item-quantity"><input aria-label="Quantity" role="spinbutton" aria-valuenow="${line.n}" type="text" value="${line.n}"></div>
    <button aria-label="Save for later - ${line.name}">Save for later</button><button data-act="drop:${line.id}">Remove</button></div></div></div></div>`).join("")
    : "<div><span>You don't have any items in your cart.</span></div>"}</main>`;
}
const shops = {
  "www.aliexpress.com": { key: "ali", cart: "/p/shoppingcart/index.html", render: aliCart, label: "Add to cart", added: () => ({ id: "1005006678175164", name: "USB C Cable", sku: "Red/1m", price: "5.09", was: "10.16", n: 1 }) },
  "es.aliexpress.com": { key: "ali", cart: "/p/shoppingcart/index.html", render: aliCart },
  "www.etsy.com": { key: "etsy", cart: "/cart", render: etsyCart, label: "Add to cart", added: () => ({ id: "3234567890", name: "Knitted Wool Scarf", price: "45.00", n: 1 }) },
  "www.ebay.co.uk": { key: "ebay", render: () => "", label: "Add to basket", added: () => ({ id: "297920123999", name: "Mechanical Keyboard", price: "49.50", n: 1 }) },
  "cart.ebay.co.uk": { key: "ebay", cart: "/", render: ebayCart }
};
const ikea = market => ({ key: market, cart: `/${market}/en/shoppingcart/`, render: () => ikeaCart(market),
  label: market === "us" ? "Add 2 items to cart" : 'Add "VARMBLIXT LED table/wall lamp" to cart',
  added: () => ({ no: "903.980.21", name: "VARMBLIXT", text: "LED lamp, orange", price: 8900, n: market === "us" ? 2 : 1 }) });

function respond(route) {
  const url = new URL(route.request().url());
  const shop = url.hostname === "www.ikea.com" ? ikea(url.pathname.split("/")[1]) : shops[url.hostname];
  if (!shop || route.request().resourceType() === "image") return route.fulfill({ contentType: "image/svg+xml", body: svg });
  const act = url.searchParams.get("act");
  if (act) {
    const [kind, id] = act.split(":");
    const lines = state[shop.key];
    if (kind === "add") lines.push(shop.added());
    if (kind === "more") lines.find(line => (line.id ?? line.no) === id).n++;
    if (kind === "save") saved[shop.key].push(...lines.splice(lines.findIndex(line => line.no === id), 1));
    if (kind === "unsave") lines.push(...saved[shop.key].splice(0, 1));
    if (kind === "forget") saved[shop.key] = [];
    if (kind === "drop") state[shop.key] = lines.filter(line => (line.id ?? line.no) !== id);
  }
  const body = url.pathname === shop.cart ? shop.render(!act)
    : `<main><h1>Product</h1><button aria-label='${shop.label}' data-act="add">+</button><div id="toast" role="status" hidden>Added to your cart</div></main>`;
  return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><meta charset="utf-8"><body><div id="page">${body}</div><script>
    const late = document.querySelector("#late"); if (late) setTimeout(() => late.replaceWith(late.content), 1200);
    document.addEventListener("click", async event => { const act = event.target.closest("[data-act]")?.dataset.act; if (!act) return;
      const html = await (await fetch("?act=" + encodeURIComponent(act))).text();
      if (act === "add") document.querySelector("#toast").hidden = false;
      else document.querySelector("#page").innerHTML = new DOMParser().parseFromString(html, "text/html").querySelector("#page").innerHTML; });</script>` });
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
  const lines = async (store, count) => until(async () => {
    const items = (await cart(store))?.items;
    return items?.length === count && items;
  }, `${store} to list ${count}`);
  const brief = item => [item.name, item.variant, item.quantity, item.pricePaise, item.priceCurrency];

  /** Existing cart, an add from a product page read in the background, a removal, then an empty cart. */
  async function journey(store, { cartUrl, productUrl, existing, added }) {
    const shop = await browser.newPage();
    await shop.goto(cartUrl);
    await shop.bringToFront();
    const first = await lines(store, existing.length);
    assert.deepEqual(first.map(brief).sort(), [...existing].sort(), store + " existing cart");
    assert(first.every(item => item.url && item.imageUrl), store + " keeps product links and photos");
    await shop.goto(productUrl);
    await shop.locator("[data-act=add]").click();
    const after = await lines(store, existing.length + 1);
    assert.deepEqual(brief(after.find(item => item.name === added[0])), added, store + " add");
    await shop.goto(cartUrl);
    await shop.bringToFront();
    for (let left = existing.length; left >= 0; left--) {
      await shop.locator("[data-act^=drop]").first().click();
      await lines(store, left);
    }
    assert.equal((await cart(store)).attention, false, store + " empty cart is confirmed");
    await shop.close();
    console.log(store + " passed existing cart, add, removals and empty cart.");
  }

  // A long AliExpress cart loads as the shopper scrolls. "Cart (2)" counts lines, so one line of two units is not enough.
  aliRendered = 1;
  const partial = await browser.newPage();
  await partial.goto("https://www.aliexpress.com/p/shoppingcart/index.html");
  await partial.bringToFront();
  await partial.waitForTimeout(3000);
  assert.equal((await cart("web:aliexpress.com")).items.length, 0, "a half-loaded cart is not recorded");
  aliRendered = Infinity;
  await partial.locator("[data-act^=more]").first().click();
  const loaded = await lines("web:aliexpress.com", 2);
  assert.equal(loaded.find(item => item.name === "Clear Magnetic Phone Case").quantity, 3, "AliExpress quantity change");
  await partial.close();

  await journey("web:aliexpress.com", { cartUrl: "https://www.aliexpress.com/p/shoppingcart/index.html", productUrl: "https://www.aliexpress.com/item/1005006678175164.html",
    existing: [["Clear Magnetic Phone Case", "Pink/For Galaxy S23Ultra", 3, 1078, "CAD"], ["Liquid Silicone Case", "A/iPhone 18 Pro", 1, 644, "CAD"]],
    added: ["USB C Cable", "Red/1m", 1, 509, "CAD"] });
  // Shoppers on a language site share the same AliExpress cart.
  state.ali.push(shops["www.aliexpress.com"].added());
  const spanish = await browser.newPage();
  await spanish.goto("https://es.aliexpress.com/p/shoppingcart/index.html");
  await spanish.bringToFront();
  assert.match((await lines("web:aliexpress.com", 1))[0].url, /^https:\/\/es\.aliexpress\.com\/item\/\d+\.html$/);
  await spanish.close();

  await journey("web:ikea.com~us", { cartUrl: "https://www.ikea.com/us/en/shoppingcart/", productUrl: "https://www.ikea.com/us/en/p/varmblixt/",
    existing: [["GLADELIG Mug, blue, 13 oz", null, 2, 600, "USD"]], added: ["VARMBLIXT LED lamp, orange", null, 2, 8900, "USD"] });
  await journey("web:ikea.com~ca", { cartUrl: "https://www.ikea.com/ca/en/shoppingcart/", productUrl: "https://www.ikea.com/ca/en/search/",
    existing: [['BARLAST Floor lamp, black/white, 150 cm (59 ")', null, 1, 999, "CAD"]], added: ["VARMBLIXT LED lamp, orange", null, 1, 8900, "CAD"] });

  // IKEA's saved-for-later list sits in its own section of the IKEA box. The cart is empty after the journey above.
  const savedNames = async () => (await cart("web:ikea.com~ca")).wishlisted.map(item => [item.name, item.quantity, item.pricePaise, item.priceCurrency]);
  const fado = ['FADO Table lamp, white, 25 cm (10 ")', 1, 3499, "CAD"];
  assert.deepEqual(await savedNames(), [fado], "saved items survive the cart emptying, without recommendations");
  const bag = await browser.newPage();
  await bag.goto("https://www.ikea.com/ca/en/shoppingcart/");
  await bag.bringToFront();
  await bag.locator("[data-act^=unsave]").first().click();
  const moved = await lines("web:ikea.com~ca", 1);
  assert.equal(moved[0].key, "700.963.77");
  await until(async () => !(await savedNames()).length, "a saved item moved to the cart leaves the saved list");
  await bag.locator("[data-act^=save]").first().click();
  await until(async () => (await savedNames()).length === 1 && !(await cart("web:ikea.com~ca")).items.length, "save for later");
  await web.bringToFront();
  await web.reload();
  await web.getByRole("button", { name: "Expand IKEA Canada cart", exact: true }).click();
  const list = web.getByRole("list", { name: /^Saved for later/ });
  await list.getByRole("link", { name: fado[0], exact: true }).waitFor();
  assert.equal(await list.getByRole("listitem").count(), 1);
  if (process.env.CARTFOLIO_SCREENSHOT_DIR) await web.screenshot({ path: resolve(process.env.CARTFOLIO_SCREENSHOT_DIR, "ikea-saved.png"), animations: "disabled" });
  await bag.bringToFront();
  await bag.locator("[data-act^=forget]").click();
  await until(async () => !(await savedNames()).length, "removing the last saved item");
  await bag.close();
  console.log("web:ikea.com~ca passed saved for later: import, move to cart, save again, dashboard section and removal.");

  const basket = await browser.newPage();
  await basket.goto("https://www.etsy.com/cart");
  await basket.bringToFront();
  const firstRead = await until(async () => { const items = (await cart("web:etsy.com"))?.items; return items?.length && items; }, "Etsy's first reading");
  assert.deepEqual(firstRead.map(item => item.name).sort(), ["Handmade Ceramic Mug", "One of a kind Vase"], "Etsy's suggestions are never recorded as cart items");
  await basket.close();
  await journey("web:etsy.com", { cartUrl: "https://www.etsy.com/cart", productUrl: "https://www.etsy.com/ca/listing/3234567890/scarf",
    existing: [["Handmade Ceramic Mug", "Quantity: Single (1 Mug)", 1, 3250, "CAD"], ["One of a kind Vase", null, 1, 8000, "CAD"]], added: ["Knitted Wool Scarf", null, 1, 4500, "CAD"] });
  await journey("web:ebay.co.uk", { cartUrl: "https://cart.ebay.co.uk/", productUrl: "https://www.ebay.co.uk/itm/297920123999",
    existing: [["Logitech M185 Mouse", "New", 1, 900, "GBP"]], added: ["Mechanical Keyboard", "New", 1, 4950, "GBP"] });
  console.log("Global store regression passed.");
} finally {
  await browser.close();
}
