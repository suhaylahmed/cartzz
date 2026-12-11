// End-to-end check of web stores: a Shopify shop (platform cart API), a WooCommerce shop (Store API), and an
// unknown shop read by the cart-page heuristic. Every retailer request is served locally by Playwright.
// Run against an isolated pilot server, never the live dashboard:
//   CARTFOLIO_ORIGIN=http://127.0.0.1:3093 CARTFOLIO_EXTENSION_DIR=<dir> npm run extension
//   CARTFOLIO_ORIGIN=http://127.0.0.1:3093 CARTFOLIO_EXTENSION_DIR=<dir> node scripts/web-stores-smoke.mjs
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { webPermissionPatterns } from "../lib/web-stores.ts";

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000";
const shops = {
  shopify: { host: "www.kettle-shop.com", store: "web:kettle-shop.com", name: "Kettle Shop" },
  woo: { host: "www.leafy-tea.in", store: "web:leafy-tea.in", name: "Leafy Tea" },
  plain: { host: "www.plainstore.co.uk", store: "web:plainstore.co.uk", name: "Plain Store" }
};
const qty = { shopify: 1, woo: 2, plain: 1 };
let plateGone = false;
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

function respond(route) {
  const url = new URL(route.request().url());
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
  assert(manifest.optional_host_permissions.includes("https://*/*"), "the manifest lets shoppers add any site");
  assert(manifest.permissions.includes("activeTab"));
  // Grant the fixture shops up front: a headless test cannot answer Chrome's permission prompt.
  manifest.host_permissions.push(...Object.values(shops).flatMap(shop => webPermissionPatterns(shop.store)));
  await writeFile(manifestPath, JSON.stringify(manifest));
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
  await popup.getByRole("switch", { name: "AJIO", checked: false }).waitFor();
  await popup.getByRole("switch", { name: "Walmart", checked: false }).waitFor();

  // Shopify: the existing cart is read from /cart.js, an add re-reads it, and the dashboard follows.
  const kettle = await browser.newPage();
  await kettle.goto("https://" + shops.shopify.host + "/products/steel-kettle");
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
  const tracker = await browser.newPage();
  await tracker.addInitScript(host => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async info => info?.active && info.currentWindow ? query({ url: "https://" + host + "/*" }) : query(info);
  }, shops.plain.host);
  await tracker.goto(popupUrl);
  await tracker.getByRole("button", { name: "Track this store" }).waitFor();
  assert.equal(await tracker.locator("#track-name").textContent(), "Plain Store");
  await tracker.getByRole("button", { name: "Track this store" }).click();
  await tracker.locator("#track").waitFor({ state: "hidden" });
  await tracker.close();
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

  // The dashboard lists web stores with items by name with a monogram; emptied carts drop out.
  await web.bringToFront();
  await web.reload();
  await web.getByRole("heading", { name: "Shopping carts" }).waitFor();
  await web.getByText("Leafy Tea", { exact: false }).first().waitFor();
  assert.ok(await web.locator(".store-monogram").count() >= 1);
  assert.equal(await web.getByText("Plain Store", { exact: false }).count(), 0);
  await web.screenshot({ path: resolve(process.env.CARTFOLIO_SCREENSHOT_DIR || temp, "web-stores-dashboard.png"), fullPage: true });
  console.log("Web store regression passed.");
} finally {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
}
