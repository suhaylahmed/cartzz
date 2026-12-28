// End-to-end check of web stores: a Shopify shop (platform cart API), a WooCommerce shop (Store API), and an
// unknown shop read by the cart-page heuristic. Every retailer request is served locally by Playwright.
// Run against an isolated pilot server, never the live dashboard:
//   CARTFOLIO_ORIGIN=http://127.0.0.1:3093 CARTFOLIO_EXTENSION_DIR=<dir> npm run extension
//   CARTFOLIO_ORIGIN=http://127.0.0.1:3093 CARTFOLIO_EXTENSION_DIR=<dir> node scripts/web-stores-smoke.mjs
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { catalogStoreId, retailerRegions } from "../lib/web-stores.ts";

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000";
const shops = {
  shopify: { host: "www.kettle-shop.com", store: "web:kettle-shop.com", name: "Kettle Shop" },
  woo: { host: "www.leafy-tea.in", store: "web:leafy-tea.in", name: "Leafy Tea" },
  plain: { host: "www.plainstore.co.uk", store: "web:plainstore.co.uk", name: "Plain Store" }
};
const qty = { shopify: 1, woo: 2, plain: 1 };
const nikeQty = { us: 1, ca: 2 };
let plateGone = false;
let ridgeQuantity = 1;
const groceryQuantity = { "blinkit.com": 0, "www.zepto.com": 0 };
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="90"/>';

function shopifyCart() {
  return { token: "t", currency: "INR", item_count: qty.shopify, items: qty.shopify ? [{ key: "40123:abc", product_title: "Steel Kettle",
    variant_title: "1.5 L", quantity: qty.shopify, final_price: 189900, url: "/products/steel-kettle?variant=40123",
    featured_image: { url: "https://cdn.shopify.com/s/files/1/kettle.jpg" } }] : [] };
}
function wooCart() {
  return { items: qty.woo ? [{ key: "w1", name: "Assam Tea", quantity: qty.woo, variation: [{ attribute: "Pack", value: "250 g" }],
    prices: { price: "45000", currency_code: "INR", currency_minor_unit: 2 }, permalink: "https://www.leafy-tea.in/product/assam/",
    images: [{ thumbnail: "https://www.leafy-tea.in/wp-content/uploads/assam.jpg" }] }] : [], totals: { currency_code: "INR" } };
}
const page = (head, body, bodyClass = "") => `<!doctype html><html><head><meta charset="utf-8">${head}</head><body class="${bodyClass}">${body}</body></html>`;
function plainCart() {
  const mug = qty.plain ? `<div class="basket-row"><img src="https://www.plainstore.co.uk/img/mug.jpg" width="80" height="80" alt="">
       <div><a href="/p/blue-mug">Blue Enamel Mug</a><p>Colour: Blue</p></div><div><s>£15.00</s> <span>£12.00</span></div>
       <input type="number" aria-label="Quantity" value="${qty.plain}"><button data-act="remove">Remove</button></div>` : "";
  // A decorative (aria-hidden) photo and a "− 1 +" stepper with no number box, as on many real carts.
  const plate = plateGone ? "" : `<div class="basket-row"><div aria-hidden="true"><img src="https://www.plainstore.co.uk/img/plate.jpg" width="80" height="80" alt=""></div>
       <div><a href="/p/plate">Side Plate</a></div><div><span>£6.50</span></div>
       <div><button aria-label="Decrease quantity">−</button><span>1</span><button aria-label="Increase quantity">+</button></div>
       <button data-act="clear">Remove</button></div>`;
  return `<header><a href="/basket" aria-label="Basket"><span>${qty.plain + (plateGone ? 0 : 1)}</span></a></header><main><h1>Your basket</h1>${
    mug || plate ? mug + plate : "<p>Your basket is empty.</p>"}</main>`;
}
const script = `<script>document.addEventListener('click', async event => {
  const act = event.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  const response = await fetch('/fixture-update?action=' + act);
  if (location.pathname === '/basket') document.body.innerHTML = await response.text();
  else if (act === 'add') document.querySelector('#toast').hidden = false;
});</script>`;

function nikeFixture(route, url) {
  const market = url.pathname.startsWith("/ca/") ? "ca" : "us";
  const locale = market === "ca" ? "/ca/fr" : "";
  const cart = locale + "/cart";
  const product = locale + "/t/fixture-trainer";
  if (url.pathname.endsWith("/fixture-update")) {
    nikeQty[market] = url.searchParams.get("action") === "remove" ? 0 : nikeQty[market] + 1;
    return route.fulfill({ contentType: "text/plain", body: "ok" });
  }
  const link = `<header><a aria-label="Cart" href="${cart}">${nikeQty[market]} items</a></header>`;
  const line = `<article data-cart-item-id="same-sku"><a href="${product}">Fixture Trainer</a>
    <span>${market === "ca" ? "$129.95" : "$99.95"}</span>
    <input type="number" aria-label="${market === "ca" ? "Quantité" : "Quantity"}" value="${nikeQty[market]}">
    <button data-act="remove">${market === "ca" ? "Supprimer" : "Remove"}</button></article>`;
  const body = url.pathname.endsWith("/cart") ? nikeQty[market] ? line
    : `<p>${market === "ca" ? "Il n’y a aucun article dans ton panier." : "There are no items in your bag."}</p>`
    : `<h1>Fixture Trainer</h1><button data-act="add">${market === "ca" ? "Ajouter au panier" : "Add to cart"}</button>`;
  return route.fulfill({ contentType: "text/html; charset=utf-8", body: page("", link + `<main>${body}</main><script>
    document.addEventListener('click', async event => {
      const action = event.target.dataset.act;
      if (!action) return;
      await fetch(${JSON.stringify(locale + "/fixture-update?action=")} + action);
      if (action === 'remove') location.reload();
    });</script>`) });
}

function respond(route) {
  const url = new URL(route.request().url());
  if (url.hostname === "www.nike.com") return nikeFixture(route, url);
  if (Object.hasOwn(groceryQuantity, url.hostname)) {
    const zepto = url.hostname === "www.zepto.com";
    const product = zepto ? "/pn/basmati/pvid/512341" : "/prn/basmati/prid/512341";
    if (url.pathname === "/fixture-add") {
      return route.fulfill({ body: String(++groceryQuantity[url.hostname]) });
    }
    const quantity = groceryQuantity[url.hostname];
    const line = (url, key, name, quantity, price) => `<article data-cart-item-id="${key}">
      ${zepto ? `<img src="https://cdn.zeptonow.com/production/${key}.png" width="50" height="50">` : ""}
      <a href="${url}">${name}</a><span>₹${price}</span>
      <input type="number" aria-label="Quantity" value="${quantity}"></article>`;
    const drawerAttrs = zepto ? 'id="basket" role="dialog" data-vaul-drawer data-state="open"' : 'id="basket" class="cart-drawer"';
    const drawer = `<aside ${drawerAttrs} hidden>${zepto ? "<header><span>Cart</span></header>" : `<h2>Cart (${quantity + 1} items)</h2>`}${
      line("/prn/lentils/prid/512340", "512340", "Green Lentils", 1, 92)}${
      quantity ? line(product, "512341", "Basmati Rice", quantity, 160) : ""}</aside>`;
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: page("", `
      <header><button aria-label="My Cart" id="cart-button">My Cart <span>${quantity + 1}</span></button></header>
      <main><h1>Basmati Rice</h1><button id="add-rice"${zepto ? ' data-mode="edlp" data-show-variant-selector="false">ADD' : ">Add to cart"}</button>
      <p role="status" hidden>Added to cart</p></main>
      ${drawer}<script>
      document.querySelector("#cart-button").onclick = () => requestAnimationFrame(() => {
        document.querySelector("#basket").hidden = false;
      });
      document.querySelector("#add-rice").onclick = async () => {
        const quantity = Number(await (await fetch("/fixture-add")).text());
        document.querySelector("#cart-button span").textContent = quantity + 1;
        document.querySelector("[role=status]").hidden = false;
      };
      </script>`) });
  }
  if (url.hostname === "ca.ridge.com") {
    if (url.pathname === "/cart.js") {
      const items = ridgeQuantity ? [{ key: "wallet:blue", product_title: "Ridge Test Wallet", quantity: ridgeQuantity,
        final_price: 11500, url: "/products/test-wallet" }] : [];
      return route.fulfill({ json: { currency: "CAD", item_count: ridgeQuantity, items } });
    }
    if (url.pathname === "/cart/change.js") {
      return new Promise(resolve => setTimeout(resolve, 900)).then(() => {
        ridgeQuantity = 0;
        return route.fulfill({ json: { item_count: 0, items: [] } });
      });
    }
    return route.fulfill({ contentType: "text/html", body: page(
      '<meta name="shopify-checkout-api-token" content="fixture"><meta property="og:site_name" content="Ridge CA">',
      '<main><h1>Ridge CA</h1><a href="/collections/shop-ridge-wallets">Shop wallets</a></main>' +
      '<cart-drawer role="dialog" aria-label="Shopping cart"><button id="remove-wallet">Remove wallet</button></cart-drawer>' +
      '<script>document.querySelector("#remove-wallet").onclick = async () => {' +
      'await fetch("/cart/change.js", {method:"POST"}); document.querySelector("cart-drawer").hidden = true; };</script>') });
  }
  if (url.hostname === "www.walmart.ca") return route.fulfill({ contentType: "text/html",
    body: page("", '<header><button aria-label="Cart contains 0 items">Cart (0 items)</button></header>' +
      '<main><header><h1><strong>Cart</strong><span>(1 item)</span></h1></header><article data-cart-item-id="fixture-sku"><a href="/en/ip/fixture">Canadian mug</a>' +
      '<span>$12.95</span><input type="number" aria-label="Quantity" value="1"><img src="/mug.jpg" width="50" height="50">' +
      '<button id="remove-mug">Remove mug</button></article>' +
      // A free-delivery meter states its value and stays on screen, so it is not a loading indicator.
      '<div role="progressbar" aria-label="Free delivery" aria-valuenow="40" aria-valuemin="0" aria-valuemax="100">$22 to free delivery</div>' +
      '<div><img src="/reco.jpg" width="50" height="50"><a href="/en/ip/recommendation">Recommended mug</a><span>$4.99</span></div></main>' +
      '<script>document.querySelector("#remove-mug").onclick = () => setTimeout(() => {' +
      'const main = document.querySelector("main"); main.setAttribute("aria-busy", "true");' +
      'document.querySelector("h1 span").textContent = "(0 items)";' +
      'const line = document.querySelector("[data-cart-item-id]");' +
      'line.outerHTML = "<section><h2>Sign in to see your saved items.</h2><button>Sign in</button>" +' +
      '"<h2>Time to start shopping!</h2></section>";' +
      'setTimeout(() => main.removeAttribute("aria-busy"), 1800); }, 250);</script>') });
  if (url.hostname === "www.target.com") return route.fulfill({ contentType: "text/html",
    body: page("", '<main><div class="cart-title"><h1>Shopping cart</h1> (1 item)</div>' +
      '<article data-cart-item-id="target-sku"><a href="/p/target-fixture">Target test item</a>' +
      '<span>$18.95</span><input type="number" aria-label="Quantity" value="1"></article></main>') });
  if (Object.hasOwn(notShops, url.hostname)) return route.fulfill({ contentType: "text/html", body: page(...notShops[url.hostname]) });
  if (url.hostname === "www.docs.example") return route.fulfill({ contentType: "text/html", body: page("", "<h1>Help centre</h1>") });
  const shop = Object.keys(shops).find(key => shops[key].host === url.hostname);
  if (!shop) return route.fulfill({ contentType: "image/svg+xml", body: svg });
  if (url.pathname === "/fixture-update") {
    const action = url.searchParams.get("action");
    if (action === "clear") plateGone = true;
    else qty[shop] = action === "remove" ? 0 : qty[shop] + 1;
    return route.fulfill({ contentType: "text/html", body: shop === "plain" ? plainCart() : "ok" });
  }
  if (shop === "shopify") {
    if (url.pathname === "/cart.js") return route.fulfill({ contentType: "application/json", body: JSON.stringify(shopifyCart()) });
    return route.fulfill({ contentType: "text/html", body: page('<link rel="stylesheet" href="https://cdn.shopify.com/s/theme.css">' +
      '<script type="application/ld+json">{"@type":"Product","name":"Steel Kettle","offers":{"price":"1899","priceCurrency":"INR"}}</script>',
      '<main><h1>Steel Kettle</h1><button data-act="add">Add to cart</button><div id="toast" role="status" hidden>Added to cart</div></main>' + script) });
  }
  if (shop === "woo") {
    if (url.pathname === "/wp-json/wc/store/v1/cart") return route.fulfill({ contentType: "application/json", body: JSON.stringify(wooCart()) });
    return route.fulfill({ contentType: "text/html", body: page('<link rel="https://api.w.org/" href="https://www.leafy-tea.in/wp-json/">',
      "<main><h1>Assam Tea</h1></main>", "woocommerce") });
  }
  if (url.pathname === "/basket") return route.fulfill({ contentType: "text/html", body: page("", plainCart() + script) });
  return route.fulfill({ contentType: "text/html", body: page('<meta property="og:site_name" content="Plain Store">' +
    '<script type="application/ld+json">{"@type":"Product","name":"Blue Enamel Mug","offers":{"price":"12.00","priceCurrency":"GBP"}}</script>',
    `<header><a href="/basket" aria-label="Basket"><span>${qty.plain}</span></a></header><main><h1>Blue Enamel Mug</h1>` +
    '<button data-act="add">Add to basket</button><div id="toast" role="status" hidden>Added to basket</div></main>' + script) });
}

// Pages that share a shop's vocabulary without being one. None of them may show the prompt.
const notShops = {
  "www.saas-plans.example": ['<meta property="og:type" content="product"><script type="application/ld+json">{"@type":"SoftwareApplication",' +
    '"name":"Planner","offers":{"@type":"Offer","price":"12","priceCurrency":"USD"}}</script>',
    '<nav><a href="/products/planner">Planner</a><a href="/pricing">Pricing</a></nav><h1>Plans</h1><button>Start free trial</button>'],
  "www.gadget-review.example": ['<script type="application/ld+json">{"@type":"Product","name":"Phone","review":{"@type":"Review"},' +
    '"offers":{"@type":"Offer","price":"799","priceCurrency":"USD"}}</script>',
    '<h1>Phone review</h1><a href="https://www.kettle-shop.com/cart">Buy at Kettle Shop</a><a href="/products/phones">Phones</a>'],
  "www.essays.example": ["", '<h1>A history of the shopping cart</h1><a href="/p/first-post">First post</a><a href="/wiki/Cart">Cart</a>' +
    '<a href="https://www.museum.example/carthistory.html">Museum</a><a href="/bagels">Bagels</a>'],
  "www.ui-kit.example": ["", '<h1>Button</h1><a href="/docs/button">Docs</a><button>Add to cart</button><button aria-label="Open cart">Cart</button>'],
  // Software sold by subscription can have a cart of its own.
  "www.meetings-app.example": ["", '<button aria-label="Shopping cart"></button><nav><a href="/en/products/team-chat">Team chat</a></nav>' +
    '<div><h2>Pro</h2><p>$13.33/month per user</p><a href="/en/products/meetings">See plan</a></div>']
};

async function until(read, name, timeout = 25000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await read().catch(error => error);
    if (last && !(last instanceof Error)) return last;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error("Timed out waiting for " + name + (last instanceof Error ? ": " + last.message : ""));
}

const temp = await mkdtemp(resolve(tmpdir(), "cartfolio-web-stores-"));
const loaded = resolve(temp, "extension");
let browser;
try {
  await cp(process.env.CARTFOLIO_EXTENSION_DIR || "extension-dist/demo", loaded, { recursive: true });
  const manifestPath = resolve(loaded, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  assert(manifest.host_permissions.includes("https://*/*"), "the packaged extension can show invitations without a toolbar click");
  assert(manifest.host_permissions.includes("https://www.walmart.ca/*"));
  assert(manifest.host_permissions.includes("https://www.target.com.au/*"));
  browser = await chromium.launchPersistentContext("", { channel: "chromium", headless: true,
    args: ["--disable-extensions-except=" + loaded, "--load-extension=" + loaded] });
  await browser.route("https://**/*", respond);
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent("serviceworker");
  const web = browser.pages()[0] ?? await browser.newPage();
  await web.goto(origin);
  await web.getByRole("button", { name: "Open local dashboard" }).click();
  await web.getByRole("heading", { name: "Shopping carts" }).waitFor();
  const popupUrl = worker.url().replace(/worker\.js$/, "popup.html");
  const popup = await browser.newPage();
  await popup.goto(popupUrl);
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
  const cart = async store => {
    const response = await browser.request.get(origin + "/api/dashboard");
    assert.equal(response.status(), 200);
    return (await response.json()).carts.find(entry => entry.store === store);
  };
  const consent = (store, name) => popup.evaluate(([store, name]) =>
    chrome.runtime.sendMessage({ type: "consent", store, enabled: true, name }), [store, name]);

  // Popular stores are listed before they are ever visited.
  await popup.reload();
  await popup.locator("#popular-wrap summary").click();
  await popup.getByRole("switch", { name: "AJIO", checked: true }).waitFor();
  await popup.getByRole("switch", { name: "Amazon", exact: true, checked: true }).waitFor();
  const blinkit = await browser.newPage();
  await blinkit.goto("https://blinkit.com/prn/basmati/prid/512341");
  await blinkit.bringToFront();
  await blinkit.getByRole("button", { name: "Add to cart", exact: true }).click();
  await web.bringToFront();
  const firstDrawerAdd = await until(async () => {
    const state = await cart("web:blinkit.com");
    return state?.items.length === 2 && state.items;
  }, "background grocery drawer capture after an add");
  assert.deepEqual(firstDrawerAdd.map(line => line.name).sort(), ["Basmati Rice", "Green Lentils"]);
  const firstHistory = await (await browser.request.get(origin + "/api/history?store=web%3Ablinkit.com")).json();
  assert.deepEqual(firstHistory.entries.map(entry => [entry.kind, entry.item.name]), [["added", "Basmati Rice"]]);
  await blinkit.close();
  const zepto = await browser.newPage();
  await zepto.goto("https://www.zepto.com/pn/basmati/pvid/512341");
  await zepto.bringToFront();
  await zepto.getByRole("button", { name: "ADD", exact: true }).click();
  await web.bringToFront();
  const zeptoItem = await until(async () => (await cart("web:zepto.com"))?.items.find(item => item.name === "Basmati Rice"),
    "Zepto background dialog capture from its short add control");
  assert.equal(zeptoItem.imageUrl, "https://cdn.zeptonow.com/production/512341.png");
  await zepto.close();
  for (const brand of ["walmart", "target"]) {
    await popup.locator(`summary:has(#${brand}-status)`).click();
    const label = brand === "walmart" ? "Walmart" : "Target";
    await popup.getByRole("switch", { name: label, exact: true, checked: true }).waitFor();
    assert.equal(await popup.locator("#" + brand + "-regions").getByRole("switch").count(), 0);
    for (const entry of retailerRegions(brand)) {
      assert.equal((await cart(catalogStoreId(entry)))?.enabled, true);
      assert.equal(await popup.getByRole("link", { name: "Open " + entry.name + " cart", exact: true }).getAttribute("href"), entry.cart);
    }
  }
  const linkedCart = browser.waitForEvent("page");
  await popup.getByRole("link", { name: "Open Walmart Canada cart", exact: true }).click();
  const walmart = await linkedCart;
  await walmart.waitForURL("https://www.walmart.ca/en/cart");
  assert.deepEqual(await until(async () => {
    const line = (await cart("web:walmart.ca"))?.items[0];
    return line && [line.name, line.priceCurrency, line.pricePaise];
  }, "default Walmart Canada cart sync"), ["Canadian mug", "CAD", 1295]);
  assert.equal(await walmart.locator("#cartfolio-store-prompt").count(), 0);
  await web.getByRole("navigation", { name: "Retailers" }).getByRole("button", { name: /Walmart Canada/ }).waitFor();
  await walmart.bringToFront();
  await walmart.getByRole("button", { name: "Remove mug" }).click();
  await walmart.locator("main[aria-busy=true]").waitFor();
  assert.equal((await cart("web:walmart.ca")).items[0]?.name, "Canadian mug", "The loading cart has yet to confirm a removal");
  await web.bringToFront();
  await until(async () => {
    const state = await cart("web:walmart.ca");
    return state?.baseline && !state.attention && state.items.length === 0;
  }, "Walmart Cart (0 items) clears the dashboard after loading", 8000);
  await web.getByRole("navigation", { name: "Retailers" }).getByRole("button", { name: /Walmart Canada/ }).waitFor({ state: "hidden" });
  // One switch updates all Walmart regions, and the setting survives a popup reload.
  await popup.getByRole("switch", { name: "Walmart", exact: true, checked: true }).click();
  await popup.getByRole("switch", { name: "Walmart", exact: true, checked: false }).waitFor();
  for (const entry of retailerRegions("walmart")) assert.equal((await cart(catalogStoreId(entry)))?.enabled, false);
  for (const entry of retailerRegions("target")) assert.equal((await cart(catalogStoreId(entry)))?.enabled, true);
  await popup.reload();
  await popup.getByRole("switch", { name: "Walmart", exact: true, checked: false }).click();
  await popup.getByRole("switch", { name: "Walmart", exact: true, checked: true }).waitFor();
  for (const entry of retailerRegions("walmart")) assert.equal((await cart(catalogStoreId(entry)))?.enabled, true);

  // A cart kept open in an older tab can receive a store update without any click in that document.
  const target = await browser.newPage();
  await target.bringToFront();
  await target.goto("https://www.target.com/cart");
  const original = await until(async () => {
    const data = await cart("web:target.com");
    return data?.items.length === 1 && data.syncedAt;
  }, "first Target snapshot");
  const newerTarget = await browser.newPage();
  await newerTarget.bringToFront();
  await newerTarget.goto("https://www.target.com/cart");
  await until(async () => (await cart("web:target.com"))?.syncedAt > original, "newer Target snapshot");
  await target.bringToFront();
  await target.evaluate(() => {
    document.querySelector("[data-cart-item-id]").remove();
    // The count is loose text beside the heading.
    document.querySelector(".cart-title").lastChild.textContent = " (0 items)";
  });
  await until(async () => (await cart("web:target.com"))?.items.length === 0, "new cart evidence from the older Target tab");
  await newerTarget.close();
  await target.close();

  const docs = await browser.newPage();
  await docs.goto("https://www.docs.example/");
  await docs.bringToFront();
  await docs.waitForTimeout(700);
  assert.equal(await docs.locator("#cartfolio-store-prompt").count(), 0);
  for (const host of Object.keys(notShops)) {
    await docs.goto("https://" + host + "/");
    await docs.waitForTimeout(700);
    assert.equal(await docs.locator("#cartfolio-store-prompt").count(), 0, host + " is not a shop");
  }
  await docs.close();

  async function choosePrompt(tab, accept) {
    const prompt = tab.locator("#cartfolio-store-prompt");
    await prompt.waitFor();
    const box = await prompt.boundingBox();
    assert(box);
    await tab.mouse.click(box.x + box.width - (accept ? 78 : 188), box.y + box.height - 34);
    await prompt.waitFor({ state: "detached" });
  }

  // A Ridge homepage with a Shopify drawer and no cart link must offer tracking without opening the toolbar.
  const ridge = await browser.newPage();
  await ridge.goto("https://ca.ridge.com/");
  await ridge.bringToFront();
  assert.equal(await cart("web:ridge.com"), undefined);
  await choosePrompt(ridge, true);
  await until(async () => (await cart("web:ridge.com"))?.items[0]?.name === "Ridge Test Wallet", "Ridge drawer cart import");
  await ridge.getByRole("button", { name: "Remove wallet" }).click();
  await web.bringToFront();
  await until(async () => (await cart("web:ridge.com"))?.items.length === 0, "Ridge drawer removal while switching tabs");

  // Shopify: the existing cart is read from /cart.js, an add re-reads it, and the dashboard follows.
  const kettle = await browser.newPage();
  await kettle.goto("https://" + shops.shopify.host + "/products/steel-kettle");
  await kettle.bringToFront();
  await choosePrompt(kettle, false);
  assert.equal(await cart(shops.shopify.store), undefined);
  await kettle.reload();
  await kettle.waitForTimeout(700);
  assert.equal(await kettle.locator("#cartfolio-store-prompt").count(), 0);
  await consent(shops.shopify.store, "Kettle Shop | Home");
  await kettle.bringToFront();
  const first = await until(async () => (await cart(shops.shopify.store))?.items[0], "Shopify import");
  assert.deepEqual([first.name, first.variant, first.quantity, first.pricePaise, first.priceCurrency, first.url, first.imageUrl],
    ["Steel Kettle", "1.5 L", 1, 189900, "INR", "https://www.kettle-shop.com/products/steel-kettle?variant=40123",
      "https://cdn.shopify.com/s/files/1/kettle.jpg"]);
  await kettle.getByRole("button", { name: "Add to cart" }).click();
  await until(async () => (await cart(shops.shopify.store)).items[0]?.quantity === 2, "Shopify add");
  await kettle.evaluate(() => fetch("/fixture-update?action=remove"));
  await kettle.goto("https://" + shops.shopify.host + "/cart");
  await until(async () => (await cart(shops.shopify.store)).items.length === 0, "Shopify removal on the cart page");

  // WooCommerce: the Store API cart, with the variation and minor-unit price.
  const tea = await browser.newPage();
  await tea.goto("https://" + shops.woo.host + "/product/assam/");
  await consent(shops.woo.store, "Leafy Tea");
  await tea.bringToFront();
  const assam = await until(async () => (await cart(shops.woo.store))?.items[0], "WooCommerce import");
  assert.deepEqual([assam.name, assam.variant, assam.quantity, assam.pricePaise], ["Assam Tea", "Pack: 250 g", 2, 45000]);

  // Unknown shop: "Track this store" on its page, the cart-page heuristic, then a background re-read after an add.
  const plain = await browser.newPage();
  await plain.goto("https://" + shops.plain.host + "/p/blue-mug");
  await plain.bringToFront();
  assert.equal(await cart(shops.plain.store), undefined);
  await choosePrompt(plain, true);
  await until(async () => (await cart(shops.plain.store))?.enabled, "on-page consent");
  await plain.goto("https://" + shops.plain.host + "/basket");
  await plain.bringToFront();
  const lines = await until(async () => {
    const items = (await cart(shops.plain.store))?.items;
    return items?.length === 2 ? items : null;
  }, "heuristic cart read");
  const mug = lines.find(line => line.name === "Blue Enamel Mug");
  assert.deepEqual([mug.quantity, mug.pricePaise, mug.priceCurrency, mug.variant, mug.url, mug.imageUrl],
    [1, 1200, "GBP", "Colour Blue", "https://www.plainstore.co.uk/p/blue-mug", "https://www.plainstore.co.uk/img/mug.jpg"]);
  await plain.goto("https://" + shops.plain.host + "/p/blue-mug");
  await plain.getByRole("button", { name: "Add to basket" }).click();
  await until(async () => (await cart(shops.plain.store)).items.find(line => line.name === "Blue Enamel Mug")?.quantity === 2,
    "background re-read after an add");
  await plain.goto("https://" + shops.plain.host + "/basket");
  await plain.locator("[data-act=remove]").first().click();
  await until(async () => {
    const items = (await cart(shops.plain.store)).items;
    return items.length === 1 && items[0].name === "Side Plate";
  }, "removal from the basket page");
  await plain.locator("[data-act=clear]").click();
  await plain.getByText("Your basket is empty.").waitFor();
  await until(async () => (await cart(shops.plain.store)).items.length === 0, "empty basket");

  // Canada and the US share a host and SKU but keep their cart, price, and history separate.
  const canada = await browser.newPage();
  const usa = await browser.newPage();
  await canada.goto("https://www.nike.com/ca/fr/t/fixture-trainer");
  await usa.goto("https://www.nike.com/t/fixture-trainer");
  await consent("web:nike.com", "Nike US");
  await consent("web:nike.com~ca", "Nike Canada");
  const usd = await until(async () => (await cart("web:nike.com"))?.items[0], "Nike US import");
  assert.deepEqual([usd.quantity, usd.pricePaise, usd.priceCurrency], [1, 9995, "USD"]);
  // Discover the French cart link from the storefront instead of opening the unlocalized cart.
  await canada.bringToFront();
  await canada.getByRole("button", { name: "Ajouter au panier" }).click();
  await web.bringToFront();
  const cad = await until(async () => {
    const item = (await cart("web:nike.com~ca"))?.items[0];
    return item?.quantity === 3 && item;
  }, "French Canadian cart add via its own localized link");
  assert.deepEqual([cad.key, cad.pricePaise, cad.priceCurrency], [usd.key, 12995, "CAD"]);
  await canada.goto("https://www.nike.com/ca/fr/cart");
  await canada.bringToFront();
  await canada.getByRole("button", { name: "Supprimer" }).click();
  await until(async () => (await cart("web:nike.com~ca")).items.length === 0, "Canadian removal");
  assert.equal((await cart("web:nike.com")).items[0].quantity, 1);

  // The dashboard lists web stores with items by name with a monogram; emptied carts drop out.
  await web.bringToFront();
  await web.reload();
  await web.getByRole("heading", { name: "Shopping carts" }).waitFor();
  await web.getByText("Leafy Tea", { exact: false }).first().waitFor();
  assert.ok(await web.locator(".store-monogram").count() >= 1);
  assert.equal(await web.getByText("Plain Store", { exact: false }).count(), 0);
  await web.screenshot({ path: resolve(process.env.CARTFOLIO_SCREENSHOT_DIR || temp, "web-stores-dashboard.png"), fullPage: true });

  await web.getByRole("navigation", { name: "Dashboard", exact: true }).getByRole("button", { name: "History", exact: true }).click();
  const activity = web.getByRole("region", { name: "All activity" });
  for (const name of ["Canadian mug", "Basmati Rice", "Fixture Trainer"]) {
    await activity.getByText(name, { exact: true }).first().waitFor();
  }
  const filter = web.getByRole("button", { name: /^Filter by retailer,/ });
  const filterList = web.getByRole("listbox", { name: "Filter by retailer" });
  await filter.focus();
  await web.keyboard.press("ArrowDown");
  await filterList.getByRole("option", { name: "All retailers", selected: true }).waitFor();
  await web.keyboard.press("b");
  await web.keyboard.press("Enter");
  const blinkitHistory = web.getByRole("region", { name: "Blinkit activity" });
  await blinkitHistory.getByText("Basmati Rice", { exact: true }).waitFor();
  assert.equal(await blinkitHistory.getByText("Canadian mug", { exact: true }).count(), 0);
  const grocery = await browser.newPage();
  await grocery.goto("https://blinkit.com/prn/basmati/prid/512341");
  await grocery.bringToFront();
  await grocery.getByRole("button", { name: "Add to cart", exact: true }).click();
  await web.bringToFront();
  await blinkitHistory.getByText("Quantity changed", { exact: true }).waitFor();
  await grocery.close();
  await filter.click();
  await filterList.getByRole("option", { name: "All retailers", exact: true }).click();
  await activity.getByText("Canadian mug", { exact: true }).waitFor();
  if (process.env.CARTFOLIO_SCREENSHOT_DIR) {
    await web.setViewportSize({ width: 1400, height: 960 });
    await web.screenshot({ path: resolve(process.env.CARTFOLIO_SCREENSHOT_DIR, "cart-history-desktop.png"), fullPage: true });
    await web.setViewportSize({ width: 390, height: 844 });
    assert(await web.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    await web.getByRole("navigation", { name: "Retailers", exact: true }).waitFor({ state: "hidden" });
    await web.screenshot({ path: resolve(process.env.CARTFOLIO_SCREENSHOT_DIR, "cart-history-mobile.png"), fullPage: true });
    await web.setViewportSize({ width: 320, height: 740 });
    assert(await web.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  }
  console.log("Web store regression passed.");
} finally {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
}
