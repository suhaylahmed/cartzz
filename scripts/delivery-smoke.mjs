// End-to-end check of delivery estimates that a store shows on its product page or results but not in its cart, from
// the store's page to the dashboard. Every retailer request is served locally by Playwright. The eBay and Etsy wording
// is from their live product pages and AliExpress's is from a shopper's screenshot (December 2026). The Amazon,
// Walmart and Temu pages are approximations.
// Run against an isolated pilot server, never the live dashboard, with the same setup as web-stores-smoke.mjs.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright";

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000";
const extension = resolve(process.env.CARTFOLIO_EXTENSION_DIR || "extension-dist/demo");
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="90"/>';
const day = offset => new Date(Date.now() + offset * 86400000);
const iso = date => date.toISOString().slice(0, 10);
const [from, to, soon, later] = [day(11), day(16), day(3), day(40)];
const words = (date, language, options) => new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC" }).format(date);
const short = date => words(date, "en-US", { month: "short", day: "2-digit" });
const long = date => words(date, "en-US", { weekday: "long", month: "long", day: "numeric" });
const weekday = date => words(date, "en-US", { weekday: "short", month: "short", day: "numeric" });
const british = date => words(date, "en-GB", { day: "2-digit", month: "short" });
const range = { from: iso(from), to: iso(to) };

const amazonAsins = { lamp: "B0TESTLAMP", mouse: "B0TESTMOUS", cable: "B0TESTCABL" };
const carts = { "www.amazon.ca": [], "www.amazon.fr": [] };
const amazonCart = host => `<div id="sc-active-cart">${carts[host].map(asin => `<li id="sc-active-${asin}" data-asin="${asin}">
  <a class="sc-product-link" href="/gp/product/${asin}"><img width="60" height="60" src="https://m.media-amazon.com/images/I/${asin}.jpg">Test item ${asin}</a>
  <span class="sc-product-price">$20.00</span><button aria-label="Increase quantity by one, Quantity is 1">+</button><p>Eligible for FREE Returns until January 31</p></li>`).join("")}</div>${
  carts[host].length ? "" : '<div id="sc-empty-cart">Your Amazon Cart is empty</div>'}`;
const amazonProduct = (asin, message, button = "Add to Cart") => `<div id="dp"><h1 id="productTitle">Test item ${asin}</h1>
  <div id="deliveryBlockMessage"><div id="mir-layout-DELIVERY_BLOCK">${message}</div></div><a href="#">Deliver to Ottawa K1A 0B1</a>
  <form action="/cart/smart-wagon"><input type="hidden" name="asin" value="${asin}"><input type="submit" id="add-to-cart-button" value="${button}"></form></div>
  <div id="similar"><h2>Customers also viewed</h2><ul><li><a href="/dp/B0TESTXXXX"><img width="90" height="90" src="https://m.media-amazon.com/images/I/x.jpg"></a><span>FREE delivery ${long(soon)}</span></li></ul></div>`;
const amazonHeader = host => `<a id="nav-cart" href="/gp/cart/view.html" aria-label="${carts[host].length} items in cart"><span id="nav-cart-count">${carts[host].length}</span></a>`;

const reel = "1005009867517367";
const aliProduct = id => `<div><h1>Baitcasting Fishing Reel</h1><button>Left Hand</button></div><div class="side"><div>Sold By <a href="/store/1101234567"><img width="40" height="40" src="https://ae01.alicdn.com/kf/shop.png">Seasir Store</a></div>
  <div class="shipping"><div><span><strong>Free shipping</strong></span></div><div><span>Estimated Delivery: <strong>${short(from)}<span> - </span>${short(to)}</strong></span></div></div>
  <div><strong>Fast delivery</strong><ul><li>C$1.00 coupon code if delayed</li><li>Refund if package lost</li><li>Refund if no delivery in 35 days</li></ul></div>
  <div><strong>Free returns within 90 days</strong></div><button>Buy now</button><button>Add to cart</button></div>
  <div><h2>More to love</h2><div class="card"><a href="/item/1005000000000001.html"><img width="90" height="90" src="https://ae01.alicdn.com/kf/a.png"></a><p>Delivery by ${short(soon)}</p></div></div>
  <div class="reviews"><p>Fast delivery, arrived ${short(later)}</p></div><!-- ${id} -->`;
const aliCart = `<div class="cart-body"><div class="cart-header-title">Cart (1)</div><div class="cart-list"><div class="cart-product">
  <div class="cart-product-img" style="width:90px;height:90px;background-image:url(&quot;https://ae-pic-a1.aliexpress-media.com/kf/S7.png&quot;)"></div>
  <a class="cart-product-name-title" href="/item/${reel}.html">Baitcasting Fishing Reel</a><div class="cart-product-block-price-wrapper">C$83.96</div>
  <input type="text" class="comet-v2-input-number-input" value="1"></div></div></div>`;
const etsyCart = `<main id="content"><div data-multi-shop-cart><div><div><a href="/ca/listing/1821827135/mug"><img data-selector="listing-thumbnail" width="90" height="90" src="https://i.etsystatic.com/1/r/il/1.jpg"></a></div>
  <div><a data-listing-title href="/ca/listing/1821827135/mug">Coffee Mug</a><select name="listing-quantity"><option selected>1</option></select><span class="money">CA$53.00</span></div></div></div></main>`;
const ebayCart = `<main id="mainContent"><div class="line-item-ctr"><div class="listsummary-container"><img width="90" height="90" src="https://i.ebayimg.com/images/g/m/s-l225.webp">
  <h3><a href="https://www.ebay.ca/itm/147684281966?hash=1">USB Cable</a></h3><div class="grid-item-price"><div class="item-price">C $3.54</div></div>
  <div class="grid-item-quantity"><input aria-label="Quantity" type="text" value="1"></div></div></div></main>`;

function page(url) {
  const { hostname: host, pathname: path } = url;
  if (host.startsWith("www.amazon.")) {
    if (path === "/cart/smart-wagon") {
      const asin = url.searchParams.get("asin");
      if (!carts[host].includes(asin)) carts[host].push(asin);
      return amazonHeader(host) + '<div id="NATC_SMART_WAGON_CONF_MSG_SUCCESS">Added to Cart</div>';
    }
    if (path === "/gp/cart/view.html") return amazonHeader(host) + amazonCart(host);
    if (path === "/s") {
      return amazonHeader(host) + `<ul>${Object.values(amazonAsins).map((asin, index) => `<li class="s-result-item" data-component-type="s-search-result" data-asin="${asin}">
        <a href="/dp/${asin}"><img class="s-image" width="60" height="60" src="https://m.media-amazon.com/images/I/${asin}.jpg"></a><h2>Test item ${asin}</h2><span class="a-price"><span class="a-offscreen">$20.00</span></span>
        <div><span>FREE delivery</span> <span>${weekday(day(4 + index))}</span></div><div>Or fastest delivery <b>${weekday(soon)}</b></div><button data-add="${asin}">Add to cart</button></li>`).join("")}</ul>`;
    }
    const asin = path.split("/").at(-1);
    return amazonHeader(host) + (host === "www.amazon.fr"
      ? amazonProduct(asin, `<span>Livraison GRATUITE <b>${words(from, "fr", { weekday: "long", day: "numeric", month: "long" })} - ${words(to, "fr", { weekday: "long", day: "numeric", month: "long" })}</b></span>`, "Ajouter au panier")
      : amazonProduct(asin, `<div><span>FREE delivery <b>${long(from)}</b> on orders shipped by Amazon over $35</span></div><div><span>Or fastest delivery <b>Tomorrow, ${long(day(1)).split(", ")[1]}</b>. Order within 3 hrs 5 mins</span></div>`));
  }
  if (host.endsWith("aliexpress.com")) return path.startsWith("/item/") ? aliProduct(path) : aliCart;
  if (host === "www.etsy.com") return path === "/cart" ? etsyCart : `<main><h1>Coffee Mug</h1><div><span>Arrives soon! Get it by <span>${british(from)}–${british(to)}<div role="tooltip" style="display:none">Etsy estimates delivery by ${short(later)}</div></span> if you order today</span></div>
    <button>Add to basket</button><button>Delivery and return policies</button></main>`;
  if (host === "cart.ebay.ca") return ebayCart;
  if (host === "www.ebay.ca") return `<main><h1>USB Cable</h1><a role="button" href="#">Add to cart</a><div><div>Delivery:</div><div><span>Estimated between</span> <b>${weekday(from)}</b> and <b>${weekday(to)}</b> to K1A0B1</div></div>
    <div>Returns: <span>Return by ${weekday(later)}</span></div></main>`;
  return "";
}
function respond(route) {
  const url = new URL(route.request().url());
  if (route.request().resourceType() === "image") return route.fulfill({ contentType: "image/svg+xml", body: svg });
  const add = url.searchParams.get("add");
  if (add) carts[url.hostname].push(add);
  return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html lang="${url.hostname === "www.amazon.fr" ? "fr-FR" : "en"}"><meta charset="utf-8"><body>${page(url)}<script>
    document.addEventListener("click", async event => { const add = event.target.dataset?.add; if (!add) return; await fetch("?add=" + add);
      const count = document.querySelector("#nav-cart-count"); count.textContent = +count.textContent + 1; count.parentElement.setAttribute("aria-label", count.textContent + " items in cart"); });</script></body></html>` });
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
  // Record what the extension uploads.
  await worker.evaluate(() => {
    const send = globalThis.fetch;
    globalThis.uploads = [];
    globalThis.fetch = (url, options) => { if (String(url).endsWith("/observe")) globalThis.uploads.push(JSON.parse(options.body)); return send(url, options); };
  });
  const cart = async store => (await (await browser.request.get(origin + "/api/dashboard")).json()).carts.find(entry => entry.store === store);
  const line = (store, key) => async () => (await cart(store))?.items.find(item => item.url?.includes(key));
  const dated = (store, key) => until(async () => (await line(store, key)())?.delivery, `${store} ${key} to have a delivery date`);
  const visit = async url => { const tab = await browser.newPage(); await tab.goto(url); await tab.bringToFront(); return tab; };
  const failures = [];
  const check = async (name, run) => { try { await run(); console.log("ok   " + name); } catch (error) { failures.push(name); console.log("FAIL " + name + ": " + error.message.split("\n").slice(0, 12).join(" ")); } };

  await check("Amazon Canada keeps the date when the add opens its Added to Cart page", async () => {
    const tab = await visit("https://www.amazon.ca/Test-Lamp/dp/" + amazonAsins.lamp);
    await tab.waitForTimeout(500);
    await tab.locator("#add-to-cart-button").click();
    assert.deepEqual(await dated("amazon-ca", amazonAsins.lamp), { from: range.from, to: range.from });
    await tab.goto("https://www.amazon.ca/gp/cart/view.html");
    await tab.waitForTimeout(2500);
    assert.deepEqual((await line("amazon-ca", amazonAsins.lamp)()).delivery, { from: range.from, to: range.from }, "after the cart is read again");
    await tab.close();
  });
  await check("Amazon Canada keeps the standard date from a results card", async () => {
    const tab = await visit("https://www.amazon.ca/s?k=cable");
    await tab.waitForTimeout(500);
    await tab.locator(`[data-add=${amazonAsins.cable}]`).click();
    assert.deepEqual(await dated("amazon-ca", amazonAsins.cable), { from: iso(day(6)), to: iso(day(6)) });
    await tab.close();
  });
  await check("Amazon France is read in French", async () => {
    const tab = await visit("https://www.amazon.fr/dp/" + amazonAsins.mouse);
    await tab.waitForTimeout(500);
    await tab.locator("#add-to-cart-button").click();
    assert.deepEqual(await dated("web:amazon.fr", amazonAsins.mouse), range);
    await tab.close();
  });
  for (const [store, key, cartUrl, productUrl] of [
    ["web:aliexpress.com", reel, "https://www.aliexpress.com/p/shoppingcart/index.html", `https://www.aliexpress.com/item/${reel}.html?spm=a2g0o`],
    ["web:etsy.com", "1821827135", "https://www.etsy.com/cart", "https://www.etsy.com/ca/listing/1821827135/stoneware-mug"],
    ["web:ebay.ca", "147684281966", "https://cart.ebay.ca/", "https://www.ebay.ca/itm/147684281966"]
  ]) await check(`${store} dates an item already in the cart when its product page is opened`, async () => {
    const tab = await visit(cartUrl);
    const before = await until(line(store, key), store + " cart");
    assert.equal(before.delivery, null);
    const synced = (await cart(store)).syncedAt;
    await tab.goto(productUrl);
    assert.deepEqual(await dated(store, key), range);
    assert.equal((await cart(store)).syncedAt, synced, "looking at a product is not a cart sync");
    await tab.goto(cartUrl);
    await until(async () => (await cart(store)).syncedAt !== synced, store + " cart to be read again");
    assert.deepEqual((await line(store, key)()).delivery, range, "after the cart is read again");
    await tab.close();
  });
  await check("a product that isn't in the cart is never uploaded", async () => {
    const before = await worker.evaluate(() => globalThis.uploads.length);
    const tab = await visit("https://www.aliexpress.com/item/1005007777777777.html");
    const key = "web:aliexpress.com|#1005007777777777";
    await until(() => worker.evaluate(async key => (await chrome.storage.session.get("productEstimates")).productEstimates?.[key], key), "the date to be remembered in the browser");
    await tab.waitForTimeout(1500);
    assert.deepEqual((await worker.evaluate(from => globalThis.uploads.slice(from), before)).map(entry => entry.kind), []);
    await tab.close();
  });
  await web.bringToFront();
  await web.reload();
  await check("the dashboard shows the dates", async () => {
    await web.getByRole("button", { name: "Expand AliExpress cart", exact: true }).click();
    await web.getByRole("button", { name: /^Delivery details for Baitcasting Fishing Reel · \d/ }).waitFor({ timeout: 8000 });
  });
  if (process.env.CARTFOLIO_SCREENSHOT_DIR) await web.screenshot({ path: resolve(process.env.CARTFOLIO_SCREENSHOT_DIR, "delivery.png"), animations: "disabled" });
  assert.deepEqual(failures, []);
  console.log("Delivery estimate regression passed.");
} finally {
  await browser.close();
}
