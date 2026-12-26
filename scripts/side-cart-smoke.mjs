// AliExpress as it behaves live (December 2026): the cart page resets every line to quantity 0 with no option while it
// loads, product pages keep a side cart open that has no product names, and results open a quick view with its own add
// button. Also checks a store tab that stays open while the extension reloads.
// Run against an isolated pilot server, never the live dashboard, with the same setup as web-stores-smoke.mjs.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { resolve } from "node:path";

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000";
const extension = resolve(process.env.CARTFOLIO_EXTENSION_DIR || "extension-dist/demo");
const store = "web:aliexpress.com";
const site = "https://www.aliexpress.com";
const cartUrl = site + "/p/shoppingcart/index.html";
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="90"/>';
const goods = {
  reel: { id: "1005009867517367", name: "SEASIR DCAST DC Baitcasting Fishing Reel", sku: "Left Hand/8", price: "83.96" },
  flies: { id: "1005003415690435", name: "Trout Fly Fishing Flies Collection", sku: "32Pcs", price: "22.47" }
};
let cart = [];
const day = offset => new Date(Date.now() + offset * 86400000).toLocaleDateString("en-US", { month: "short", day: "2-digit", timeZone: "America/Toronto" });

const cartRow = (line, ready) => `<div class="cart-product"><a class="cart-product-img-wrap" href="/item/${line.id}.html?mp=1"><div class="cart-product-img" style="width:120px;height:120px;background-image:url(&quot;https://ae-pic-a1.aliexpress-media.com/kf/${line.id}.png&quot;)"></div></a>
  <a class="cart-product-name-title" href="/item/${line.id}.html?mp=1">${line.name}</a><div class="cart-product-sku"><div class="skuStr">${ready ? line.sku : ""}</div></div>
  <div class="cart-product-block-price-wrapper"><span>C$${line.price}</span></div>
  <div class="comet-v2-input-number"><input class="comet-v2-input-number-input" value="${ready ? line.n : 0}"></div>
  <span role="button" aria-label="delete product" data-act="drop:${line.id}">x</span></div>`;
const cartBody = ready => `<div class="cart-body"><div class="cart-header-title">Cart ${cart.length ? `(${cart.length})` : ""}</div>${cart.length
  ? `<div class="cart-list">${cart.map(line => cartRow(line, ready)).join("")}</div>` : '<div class="cart-empty-wrap"><span>Your cart is empty</span></div>'}</div>`;
const sideCart = () => `<div class="root-sidecart" style="position:fixed;right:0;top:0;width:200px;height:600px"><div class="cart-wrap"><div class="cart-list">${cart.map(line => `<div class="cart-product">
  <a class="cart-product-img-wrap" href="/item/${line.id}.html"><span class="cart-product-img" style="display:block;width:80px;height:80px;background-image:url(&quot;https://ae-pic-a1.aliexpress-media.com/kf/${line.id}.png&quot;)"></span></a>
  <div class="cart-product-price-text">C$${line.price}</div><div class="comet-v2-input-number"><div class="comet-v2-input-number-btn" data-act="less:${line.id}">−</div>
  <input class="comet-v2-input-number-input" value="${line.n}"><div class="comet-v2-input-number-btn" data-act="more:${line.id}">+</div></div></div>`).join("")}</div>
  <div class="cart-summary">C$0.00<button>Checkout</button><a href="/p/shoppingcart/index.html">Go to cart</a></div></div></div>`;
const buy = (item, dates) => `<div><strong>Free shipping</strong><div><span>Estimated Delivery: <strong>${dates}</strong></span></div></div>
  <button class="add-to-cart" data-act="add:${item}">Add to cart</button>`;
const promise = { reel: `${day(11)} - ${day(16)}`, flies: `${day(12)} - ${day(17)}` };

function page(url) {
  if (url.pathname === "/p/shoppingcart/index.html") return `<div id="cart">${cartBody(true)}</div><div class="more"><h2>More to love</h2><div data-act="view:flies" style="width:40px;height:40px">quick</div></div>`;
  if (url.pathname.startsWith("/w/")) return `<h1>Results</h1><div class="card"><a href="/item/${goods.flies.id}.html"><img width="90" height="90" src="/flies.jpg">${goods.flies.name} C$22.47</a><div data-act="view:flies" style="width:40px;height:40px">quick</div></div><div id="side">${sideCart()}</div>`;
  const key = Object.keys(goods).find(name => url.pathname.includes(goods[name].id));
  return `<main><h1>${goods[key].name}</h1><img width="300" height="300" src="/p.jpg"><div>C$${goods[key].price}</div>${buy(key, promise[key])}</main><div id="side">${cart.length ? sideCart() : ""}</div>`;
}
function respond(route) {
  const url = new URL(route.request().url());
  if (url.hostname !== "www.aliexpress.com" || route.request().resourceType() === "image") return route.fulfill({ contentType: "image/svg+xml", body: svg });
  const act = url.searchParams.get("act");
  if (act) {
    const [kind, id] = act.split(":");
    const line = cart.find(entry => entry.id === id);
    if (kind === "add") cart.unshift({ ...goods[id], n: 1 });
    if (kind === "more") line.n++;
    if (kind === "less") line.n--;
    if (kind === "drop" || line?.n === 0) cart = cart.filter(entry => entry.id !== id);
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: url.pathname === "/p/shoppingcart/index.html" ? cartBody(true) : sideCart() });
  }
  return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>AliExpress</title><body>${page(url)}
    <div id="modal"></div><div class="toast" role="status" hidden>Added to cart!</div><script>
    const cart = document.querySelector("#cart"), side = document.querySelector("#side"), modal = document.querySelector("#modal");
    // The real page paints its lines, clears them to quantity 0 for a moment, then fills them in again.
    if (cart) { const done = cart.innerHTML; const blank = ${JSON.stringify(cartBody(false))}; setTimeout(() => cart.innerHTML = blank, 40); setTimeout(() => cart.innerHTML = done, 1500); }
    document.addEventListener("click", async event => { const act = event.target.closest("[data-act]")?.dataset.act; if (!act) return;
      if (act.startsWith("view:")) { modal.innerHTML = ${JSON.stringify(`<div class="comet-v2-modal"><div class="pdp-mini-wrap"><img width="90" height="90" src="/flies.jpg"><h1>${goods.flies.name}</h1><div>C$22.47</div><div class="pdp-mini-info-right">${buy("flies", promise.flies)}<a href="/item/${goods.flies.id}.html">View details</a></div></div></div>`)}; return; }
      const html = await (await fetch("?act=" + encodeURIComponent(act))).text();
      if (act.startsWith("add:")) { modal.innerHTML = ""; document.querySelector(".toast").hidden = false; setTimeout(() => document.querySelector(".toast").hidden = true, 2500); }
      if (cart) cart.innerHTML = html; else side.innerHTML = html; });</script>` });
}

// Playwright can stall a hidden tab's first load, which costs the reader an attempt, so waits allow for its retry.
async function until(read, name, timeout = 45000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await read().catch(() => null);
    if (value) return value;
    await new Promise(done => setTimeout(done, 150));
  }
  throw new Error("Timed out waiting for " + name);
}

const browser = await chromium.launchPersistentContext("", { channel: "chromium", headless: true,
  args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension] });
let failures = 0;
async function check(name, run) {
  try { await run(); console.log("ok   " + name); }
  catch (error) { failures++; console.log("FAIL " + name + ": " + String(error.message).split("\n").slice(0, 6).join(" ")); }
}
try {
  await browser.route("https://**/*", respond);
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent("serviceworker");
  const popupUrl = worker.url().replace(/worker\.js$/, "popup.html");
  const web = browser.pages()[0] ?? await browser.newPage();
  await web.goto(origin);
  await web.getByRole("button", { name: "Open local dashboard" }).click();
  await web.getByRole("heading", { name: "Shopping carts" }).waitFor();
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
  await popup.reload();
  await popup.locator("#paired-mark").waitFor({ timeout: 20000 });
  await popup.close();
  const saved = async () => (await (await browser.request.get(origin + "/api/dashboard")).json()).carts.find(entry => entry.store === store);
  const lists = async (expected, name) => {
    const items = async () => (await saved())?.items.map(item => `${item.name.split(" ")[0]} ${item.variant} x${item.quantity}`).sort();
    await until(async () => JSON.stringify(await items()) === JSON.stringify([...expected].sort()), name)
      .catch(async error => { throw new Error(error.message + ", saved: " + JSON.stringify(await items())); });
  };
  const history = async () => (await (await browser.request.get(origin + "/api/history?store=" + encodeURIComponent(store))).json()).entries;
  const quiet = () => web.waitForTimeout(6000);

  const shop = await browser.newPage();
  await shop.bringToFront();
  // The first reading is a starting point and isn't listed as history, so the empty cart is read first.
  await shop.goto(cartUrl);
  await until(async () => (await saved()).syncedAt, "the empty cart");
  await shop.goto(site + "/item/" + goods.reel.id + ".html");
  await shop.waitForTimeout(1500);
  await check("an add from the product page is listed with its option and delivery date", async () => {
    await shop.locator("[data-act^=add]").click();
    await lists(["SEASIR Left Hand/8 x1"], "the reel");
    assert((await saved()).items[0].delivery, "delivery date");
  });
  await check("a half-loaded cart never replaces the full one", async () => {
    await shop.goto(cartUrl);
    await quiet();
    await lists(["SEASIR Left Hand/8 x1"], "the reel after reopening the cart");
    const entries = await history();
    assert.deepEqual(entries.map(entry => entry.kind), ["added"], "one add in the history, got " + entries.map(entry => entry.kind + " " + entry.item.key + " " + entry.item.variant).join(", "));
  });
  await check("an add from a quick view on the results page is listed with its date", async () => {
    await shop.goto(site + "/w/wholesale-fishing-lures.html");
    await shop.waitForTimeout(1500);
    await shop.locator("[data-act^=view]").click();
    await shop.locator("[data-act^=add]").click();
    await lists(["SEASIR Left Hand/8 x1", "Trout 32Pcs x1"], "both items");
    assert((await saved()).items.every(item => item.delivery), "delivery dates");
    await quiet();
  });
  await check("a quantity change in the side cart is picked up", async () => {
    await shop.locator(`[data-act='more:${goods.flies.id}']`).click();
    await lists(["SEASIR Left Hand/8 x1", "Trout 32Pcs x2"], "two sets of flies");
  });
  await check("a removal in the side cart is picked up", async () => {
    await quiet();
    await shop.locator(`[data-act='less:${goods.reel.id}']`).click();
    await lists(["Trout 32Pcs x2"], "the reel to go");
  });
  await check("emptying the side cart empties the saved cart", async () => {
    await quiet();
    await shop.locator(`[data-act='less:${goods.flies.id}']`).click();
    await shop.waitForTimeout(300);
    await shop.locator(`[data-act='less:${goods.flies.id}']`).click();
    await lists([], "an empty cart");
    assert.equal((await saved()).attention, false, "no warning");
  });
  await check("an add from a quick view on the cart page is listed with its date", async () => {
    await shop.goto(cartUrl);
    await shop.waitForTimeout(2500);
    await shop.locator("[data-act^=view]").click();
    await shop.locator("[data-act^=add]").click();
    await lists(["Trout 32Pcs x1"], "the flies");
    await until(async () => (await saved()).items[0].delivery, "a delivery date");
  });
  await check("an item removed and added again comes back", async () => {
    await shop.locator("[data-act^=drop]").click();
    await lists([], "the removal");
    await shop.goto(site + "/item/" + goods.reel.id + ".html");
    await shop.waitForTimeout(1500);
    await shop.locator("[data-act^=add]").click();
    await lists(["SEASIR Left Hand/8 x1"], "the reel again");
  });
  await check("a tab left open while the extension reloads still captures adds", async () => {
    await quiet();
    cart = [];
    await shop.goto(site + "/item/" + goods.flies.id + ".html");
    await shop.waitForTimeout(2000);
    for (let round = 0; round < 2; round++) {
      // The same call as the Reload button on the extensions page, which leaves unpacked extensions on only in developer mode.
      const controls = await browser.newPage();
      await controls.goto("chrome://extensions");
      await controls.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
      await controls.evaluate(id => chrome.developerPrivate.reload(id, { failQuietly: true }), new URL(popupUrl).host);
      await controls.close();
      await shop.waitForTimeout(3000);
    }
    await shop.bringToFront();
    await shop.locator("[data-act^=add]").click();
    await lists(["Trout 32Pcs x1"], "the add after a reload");
  });
  console.log(failures ? failures + " failed" : "Side cart regression passed.");
} finally { await browser.close(); }
if (failures) process.exit(1);
