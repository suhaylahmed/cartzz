import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { amazonStoreIds, cartUrl, marketplaceStoreIds, retailerName, storeCurrency, storePermissionPatterns, stores } from "../lib/cart.ts";

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000";
const catalog = {
  amazon: ["/dp/B00P43PCI8", "Wireless Mouse from Amazon.in", 109900, "https://m.media-amazon.com/images/I/mouse.jpg"],
  shopsy: ["/vel-cotton-hand-towel/p/itm24f3075db81c4", "VEL Cotton Hand Towel", 18000, "https://rukminim3.flixcart.com/image/144/144/towel.jpeg"],
  "amazon-us": ["/dp/B00P43PCI8", "Logitech M185 Wireless Mouse", 1272, "https://m.media-amazon.com/images/I/mouse.jpg"],
  ebay: ["/itm/397920123845", "Logitech M185 Mouse eBay", 900, "https://i.ebayimg.com/images/g/mouse/s-l225.webp"],
  ozon: ["/product/prosto-novyy-342236327/", "ПРОСТО НОВЫЙ Ватные палочки", 23100, "https://ir-20.ozone.ru/s3/multimedia-1-p/wc100/10109118805.jpg"],
  desertcart: ["/products/718398582-open-ear-headphones", "Open Ear Headphones Purple", 305600, "https://m.media-amazon.com/images/I/earphones.jpg"],
  meesho: ["/bersache-extra-soft-classic-casual/p/abc123", "Bersache Extra Soft Classic Casual with Regular wear",
    41300, "https://images.meesho.com/images/products/123456789/shoes_512.webp"],
  "amazon-uk": ["/dp/B00P43PCI8", "Logitech M185 Mouse UK", 1499, "https://m.media-amazon.com/images/I/mouse-uk.jpg"],
  "amazon-de": ["/dp/B00P43PCI8", "Logitech M185 Maus", 1299, "https://m.media-amazon.com/images/I/mouse-de.jpg"],
  "amazon-ae": ["/dp/B00P43PCI8", "Logitech M185 Mouse UAE", 4900, "https://m.media-amazon.com/images/I/mouse-ae.jpg"],
  temu: ["/goods.html?goods_id=601104442916131&sku_id=17614786539567", "Men’s Multi-Pocket Cargo Pants", 1691, "https://img.kwcdn.com/product/fancy/fixture.jpg"],
};
const fixtureStores = ["amazon", ...marketplaceStoreIds];
// Amazon regional carts start empty: the one Amazon switch imports every region, and they are filled one by one later.
const qty = Object.fromEntries(fixtureStores.map(store => [store, /^amazon-(?:uk|de|ae)$/.test(store) ? 0 : 1]));
const priceText = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rubles = value => Math.round(value / 100) + " ₽";
const inr = value => "₹" + Math.round(value / 100);
const controls = '<button data-test-action="increase">Increase quantity</button><button data-test-action="remove">Remove test line</button>';

function cartMarkup(store) {
  const [path, name, unit, image] = catalog[store];
  const n = qty[store];
  const product = "https://" + stores[store].host + path;
  const img = `<img src="${image}" alt="${name}" width="90" height="90">`;
  if (store === "shopsy") return n ? `<div>${img}<div>${name}</div><div>Pack of 2</div><div>74% off</div>
    <div>₹699</div><div>${inr(unit)}</div><div>Qty: ${n}</div><div>Save for later</div>${controls}</div>`
    : "<div>Missing Cart items?</div><div>Login to see the items you added previously</div>";
  if (amazonStoreIds.includes(store)) return n ? `<div id="sc-active-cart"><div id="sc-active" role="listitem" class="sc-list-item"
    data-asin="B00P43PCI8" data-quantity="${n}" data-displayprice="${unit / 100}" data-subtotal='{"subtotal":{"code":"${storeCurrency(store)}"}}'>
    <a class="sc-product-link" href="${product}">${name}${img}</a><span class="sc-product-price">${store === "amazon" ? inr(unit) : new Intl.NumberFormat("en", { style: "currency", currency: storeCurrency(store) }).format(unit / 100)}</span>${controls}</div></div>`
    : "<h3>Your Amazon Cart is empty</h3>";
  if (store === "ebay") return `<a aria-label="Your shopping cart contains ${n} items">Cart</a><main id="mainContent">${n ?
    `<div class="line-item-ctr"><div class="listsummary-container">${img}<h3><a href="${product}">${name}</a></h3>
    <div class="grid-item-price"><div class="item-price">US $${priceText.format(unit * n / 100)}</div></div>
    <div class="grid-item-quantity"><input type="number" aria-label="Quantity" value="${n}"></div>${controls}</div></div>`
    : "<p>You don't have any items in your cart.</p>"}</main>`;
  if (store === "desertcart") return `<div data-open="true" class="CartHolder_cartDrawer__fixture"><div data-sentry-component="CartContainer">
    <div class="CartHeaderSection_cartIconContainer__fixture"><span>${n}</span></div>${n ?
      `<div data-sentry-component="CartItemSection"><a href="${product}">${img}</a><div class="CartProductDetailsContainer_details__fixture">
      <a href="${product}"><h3 class="CartProductDetailsContainer_title__fixture">${name}</h3></a><div>Color: Purple</div></div>
      <span class="SelectDropdown_selectedContainer__fixture">${n}</span><h3 class="CartProductPriceAndActionsContainer_price__fixture">${inr(unit)}</h3>
      ${controls}</div>` : "<p>Shopping cart is empty</p>"}</div></div>`;
  if (store === "meesho") return `<div id="root">${n ? `<p>Product Details</p><article>
    <div><img src="${image}" alt="Product image" width="56" height="56"></div>
    <div><img src="https://images.meesho.com/images/marketing/mall-badge.png" alt="Brand" width="48" height="16">
      <button type="button">EDIT</button>
      <p style="max-width: 200px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis">${name}</p>
      <div><strong>${inr(unit)}</strong> <s>₹1799</s> <small>77% Off</small></div>
      <p>All issue easy returns</p><div><span>Size:</span><span>IND-10</span> · <span>Qty:</span><span>${n}</span></div>
      ${controls.replace("Remove test line", "REMOVE")}
    </div><footer>Sold by: BERSACHE</footer></article>
    <p>Price Details</p><p>(${n} Items)</p>` : "<p>Your cart is empty</p>"}</div>`;
  if (store === "temu") return `<div role="main"><h1><span>Shopping</span> <span>cart</span></h1>${n ? `<div><span>Select all</span><span>(${n})</span></div>
    <button aria-label="Filter options: All (${n})">All</button><div>${img}<a href="${product}&refer_page_name=cart">${name}</a>
    <button aria-label="fern green Label size: XL">fern green XL</button><div aria-label="Original price $80.86">$80.86</div>
    <div aria-label="$16.91">$16.91</div><span id="quantity-label">Quantity: ${n}. Click to change quantity</span>
    <button aria-labelledby="quantity-label">${n}</button>${controls}</div>`
    : "<p>Your shopping cart is empty</p>"}</div>`;
  return n ? `<div data-widget="cartSplit"><div class="checkout_u4">${img}<div class="checkout_r1">${name}</div>
    <span>${rubles(20800 * n)}</span><span>${rubles(unit * n)}</span><input type="text" value="${n}">${controls}</div></div>`
    : "<h2>Корзина пуста</h2>";
}

function documentMarkup(store, cart) {
  const name = catalog[store][1];
  const add = store === "ozon" ? "В корзину Доставим сегодня" : "Add to cart";
  const target = store === "shopsy" ? "<div data-test-action=add>" + add + "</div>" : `<button data-test-action="add">${add}</button>`;
  const drawer = store === "desertcart";
  return `<!doctype html><html><body>${drawer ? '<a href="#" aria-label="Cart">Cart</a>' : ''}
    ${!cart ? `<h1>${name}</h1>${target}` : ""}<div id="screen">${cart && !drawer ? cartMarkup(store) : ""}</div>
    <script>
      document.addEventListener('click', async event => {
        if (${drawer} && event.target.closest('a[aria-label="Cart"]')) {
          event.preventDefault();
          document.querySelector('#screen').innerHTML = ${JSON.stringify(cartMarkup(store))};
          return;
        }
        const action = event.target.closest('[data-test-action]')?.dataset.testAction;
        if (!action) return;
        const response = await fetch('/fixture-update?action=' + action);
        if (!response.ok) return;
        if (${cart || drawer}) document.querySelector('#screen').innerHTML = await response.text();
        else if (${store === "shopsy" || store === "meesho"}) location.assign(${JSON.stringify(new URL(cartUrl(store)).pathname)});
      });
    </script></body></html>`;
}

async function until(read, name) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const found = await read();
    if (found) return found;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error("Timed out waiting for " + name);
}

const displayedNumbers = container => container.locator("number-flow-react").evaluateAll(elements =>
  elements.map(element => element._data?.valueAsString ?? element.textContent ?? ""));

const temp = await mkdtemp(resolve(tmpdir(), "cartfolio-marketplaces-"));
const loaded = resolve(temp, "extension");
let browser;
try {
  await cp(process.env.CARTFOLIO_EXTENSION_DIR || "extension-dist/demo", loaded, { recursive: true });
  const manifestPath = resolve(loaded, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const patterns = fixtureStores.flatMap(storePermissionPatterns);
  assert(patterns.every(pattern => manifest.optional_host_permissions.includes(pattern)));
  manifest.host_permissions.push(...patterns);
  manifest.optional_host_permissions = manifest.optional_host_permissions.filter(pattern => !patterns.includes(pattern));
  await writeFile(manifestPath, JSON.stringify(manifest));
  browser = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: ["--disable-extensions-except=" + loaded, "--load-extension=" + loaded],
  });
  await browser.route("https://**/*", route => {
    const url = new URL(route.request().url());
    const store = fixtureStores.find(id => url.hostname === stores[id].host || url.hostname === new URL(cartUrl(id)).hostname);
    if (!store) return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="90"/>' });
    if (url.pathname === "/fixture-update") {
      qty[store] = url.searchParams.get("action") === "remove" ? 0 : qty[store] + 1;
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: cartMarkup(store) });
    }
    return route.fulfill({ contentType: "text/html; charset=utf-8",
      body: documentMarkup(store, url.pathname === new URL(cartUrl(store)).pathname) });
  });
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

  const cart = async store => {
    const response = await browser.request.get(origin + "/api/dashboard");
    assert.equal(response.status(), 200);
    return (await response.json()).carts.find(entry => entry.store === store);
  };
  const shop = await browser.newPage();
  const nav = web.getByRole("navigation", { name: "Retailers", exact: true });
  assert.equal(await nav.count(), 0);
  assert.equal(await web.locator(".cart-disclosure").count(), 0);
  let compared;
  await web.route(origin + "/api/compare", async route => {
    compared = route.request().postDataJSON();
    const store = compared.store;
    const offer = { id: store + ":test", store: stores[store].name, host: stores[store].host, title: catalog[store][1],
      url: "https://" + stores[store].host + catalog[store][0], imageUrl: null, pricePaise: 70100, priceCurrency: storeCurrency(store),
      mrpPaise: null, stock: "in_stock", delivery: null, deliveryText: null, via: "http", cartStore: true, checkedAt: new Date().toISOString() };
    await route.fulfill({ contentType: "application/x-ndjson", body: JSON.stringify({ type: "offer", offer }) + "\n" +
      '{"type":"done","checked":1,"found":1}\n' });
  });

  // Amazon's regional stores share the one Amazon switch, so they are checked after it is on.
  const amazonRegions = ["amazon-uk", "amazon-de", "amazon-ae"];
  for (const store of marketplaceStoreIds.filter(id => !amazonRegions.includes(id))) {
    const [productPath, title, unit, image] = catalog[store];
    const name = retailerName(store);
    const priorTab = ["meesho", "temu", "amazon-us"].includes(store) ? await browser.newPage() : null;
    if (priorTab) await priorTab.goto(cartUrl(store));
    await popup.bringToFront();
    await popup.getByRole("switch", { name, checked: false, exact: true }).click();
    await popup.getByRole("switch", { name, checked: true, exact: true }).waitFor();
    const initial = await until(async () => (await cart(store)).items[0], name + " import");
    assert.equal(initial.quantity, 1);
    assert.equal(initial.pricePaise, unit);
    assert.equal(initial.priceCurrency ?? "INR", storeCurrency(store));
    assert.equal(initial.imageUrl, image);
    if (store === "meesho") {
      assert.equal(initial.name, title);
      assert.equal(initial.variant, "IND-10");
    }
    if (priorTab) {
      assert.equal(priorTab.isClosed(), false);
      assert.equal(browser.pages().filter(page => page.url() === cartUrl(store)).length, 1);
      await priorTab.close();
    }
    if (store === "amazon-us") {
      await shop.goto(cartUrl("amazon"));
      await until(async () => (await cart("amazon")).items[0]?.quantity === 1, "Amazon.in import");
      await web.getByRole("button", { name: "All carts", exact: true }).click();
      const card = web.getByRole("button", { name: "Expand Amazon cart", exact: true });
      await card.waitFor();
      assert.equal(await web.locator(".cart-disclosure").count(), 1);
      assert.match((await displayedNumbers(card)).join(" "), /₹1,099.*USD|USD.*₹1,099/s);
      await card.click();
      const list = web.getByRole("list", { name: "Amazon cart items" });
      for (const source of ["amazon", "amazon-us"]) {
        const [path, productName] = catalog[source];
        assert.equal(await list.getByRole("link", { name: productName, exact: true }).getAttribute("href"),
          "https://" + stores[source].host + path);
      }
    }

    await shop.bringToFront();
    await shop.goto("https://" + stores[store].host + productPath);
    await shop.getByText(store === "ozon" ? "В корзину Доставим сегодня" : "Add to cart", { exact: true }).click();
    await web.bringToFront();
    const added = await until(async () => {
      const item = (await cart(store)).items[0];
      return item?.quantity === 2 && item;
    }, name + " add while switching tabs");
    assert.equal(added.key, initial.key);
    assert.equal(added.pricePaise, ["shopsy", "meesho", "temu"].includes(store) ? null : unit);
    assert.equal(added.url, "https://" + stores[store].host + productPath);

    await nav.getByRole("button", { name, exact: true }).click();
    await web.getByRole("button", { name: "Find better deals for " + title, exact: true }).click();
    await until(() => compared?.store === store && compared.itemKey === added.key, name + " comparison input");
    const currency = storeCurrency(store);
    const shown = currency === "INR" ? /₹701/ : new RegExp(currency + "\\s+701");
    await until(async () => (await displayedNumbers(web.getByRole("dialog"))).some(value => shown.test(value)),
      name + " displayed deal price");
    await web.getByRole("button", { name: "Close price comparison" }).click();

    await shop.bringToFront();
    await shop.goto(cartUrl(store));
    await shop.getByRole("button", { name: "Increase quantity", exact: true }).click();
    await until(async () => (await cart(store)).items[0]?.quantity === 3, name + " quantity change");
    await shop.getByRole("button", { name: store === "meesho" ? "REMOVE" : "Remove test line", exact: true }).click();
    await until(async () => (await cart(store)).items.length === 0, name + " removal");
    if (store === "amazon-us") {
      assert.equal((await cart("amazon")).items.length, 1);
      await shop.goto(cartUrl("amazon"));
      await shop.getByRole("button", { name: "Remove test line", exact: true }).click();
      await until(async () => (await cart("amazon")).items.length === 0, "Amazon.in removal");
      const history = await browser.request.get(origin + "/api/history?store=amazon");
      assert.equal(history.status(), 200);
      const { entries } = await history.json();
      assert.deepEqual(new Set(entries.map(entry => entry.store)), new Set(["amazon", "amazon-us"]));
    }
    await nav.getByRole("button", { name, exact: true }).waitFor({ state: "hidden" });
    await web.locator(".cart-disclosure").first().waitFor({ state: "hidden" });
    console.log(`${name} passed cart import, adds, currency, deal requests, quantity changes, and removals.`);
  }

  await popup.reload();
  await popup.getByRole("switch", { name: "Amazon", checked: true, exact: true }).waitFor();
  for (const store of amazonRegions) {
    const [productPath, title, unit, image] = catalog[store];
    qty[store] = 1;
    await shop.bringToFront();
    await shop.goto(cartUrl(store));
    const initial = await until(async () => (await cart(store)).items[0], store + " import");
    assert.deepEqual([initial.name, initial.quantity, initial.pricePaise, initial.priceCurrency, initial.imageUrl, initial.url],
      [title, 1, unit, storeCurrency(store), image, "https://" + stores[store].host + productPath]);
    await shop.goto("https://" + stores[store].host + productPath);
    await shop.getByText("Add to cart", { exact: true }).click();
    await until(async () => (await cart(store)).items[0]?.quantity === 2, store + " add");
    await shop.goto(cartUrl(store));
    await shop.getByRole("button", { name: "Remove test line", exact: true }).click();
    await until(async () => (await cart(store)).items.length === 0, store + " removal");
    console.log(`${store} passed cart import, ${storeCurrency(store)} prices, adds, and removals.`);
  }
} finally {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
}
