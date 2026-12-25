import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { athleticStoreIds, cartUrl, storePermissionPatterns, stores } from "../lib/cart.ts";

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000";
const products = {
  adidas: { path: "/galaxy-8-running-shoes/KI7980.html", name: "GALAXY 8 RUNNING SHOES", price: 5999,
    variant: "Core Black · Size 7", image: "https://assets.adidas.com/images/galaxy.jpg" },
  nike: { path: "/nike-revolution-8-men-s-road-running-shoes/p/29404263", name: "Nike Revolution 8 Men's Road Running Shoes", price: 4295,
    variant: "Grey · UK 7", image: "https://adn-static1.nykaa.com/nykdesignstudio-images/nike.jpg" },
  reebok: { path: "/p/mens-reebok-running-stride-runner-shoes-772006.html", name: "Reebok Stride runner - Men Black Running Shoes", price: 1499,
    variant: "Size 7", image: "https://imagescdn.abfrl.in/img/app/product/7/772006-33083399.jpg" },
  puma: { path: "/in/en/pd/galaxis-pro-mens-running-shoes/311767?swatch=01&size=0180", name: "Galaxis Pro Men's Running Shoes", price: 3499,
    variant: "PUMA Black-Lime Smash-Strong Gray · UK 7", image: "https://images.puma.com/image/upload/w_500/global/311767/01/sv01/fnd/IND/fmt/png/Galaxis-Pro" },
};
const started = Object.fromEntries(athleticStoreIds.map(store => [store, 1]));
const quantities = { ...started };
const htmlContent = "text/html; charset=utf-8";
const fmt = new Intl.NumberFormat("en-IN");

async function until(get, label) {
  const deadline = Date.now() + 24000;
  while (Date.now() < deadline) {
    const result = await get();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 180));
  }
  throw new Error("Timed out waiting for " + label);
}

function productUrl(store) {
  return "https://" + stores[store].host + products[store].path;
}

function cartMarkup(store, units, otherBrand = false) {
  const { price, name, image } = products[store];
  const href = productUrl(store).replaceAll("&", "&amp;");
  const controls = '<button data-update="increase">Increase fixture quantity</button><button data-update="remove">Remove fixture item</button>';
  const picture = '<img src="' + image + '" alt="Cart Item" width="80" height="80">';
  const total = "₹ " + fmt.format(price * units);
  if (store === "adidas") return `<main><h1>Your Bag</h1>${units ? `
    <span data-auto-id="glass-cart-total-quantity">(${units} item${units === 1 ? "" : "s"})</span>
    <div data-auto-id="glass-cart-line-item"><a href="${href}">${picture}</a>
      <span data-auto-id="glass-cart-line-item-name">${name}</span>
      <span data-auto-id="cart-line-item-attribute-color">Core Black</span><span data-auto-id="cart-line-item-attribute-size">7</span>
      <select data-auto-id="glass-cart-line-item-quantity-dropdown"><option>${units}</option></select>
      <div data-auto-id="glass-cart-line-item-price">₹${fmt.format(price * units).replaceAll(",", " ")}.00</div>${controls}</div>`
    : "<p>Your Bag is Empty</p>"}</main>`;
  if (store === "nike") return `<main>${units ? `<h2>Bag</h2><div>
    <a href="${href}"><img data-at="cart-product-img" src="${image}" width="80" height="80"></a>
    <div><button aria-label="Remove Item"></button><div>${units}</div><button aria-label="Increment Quantity"></button></div>
    <div><h3 data-at="brand-name">Nike Revolution 8</h3><div><span>${total}</span></div></div>
    <h2 data-at="product-name">Men's Road Running Shoes (UK 7)</h2><span>Grey</span><span>Size UK 7</span>${controls}</div>`
    : "<h2>Your bag is empty.</h2>"}<div><h3 data-at="brand-name">Suggested product</h3></div></main>`;
  if (store === "reebok") return `<main>${units ? `<div class="ProductDetail_prodDetails__fixture">
    <h5>My Shopping Bag (${units})</h5><div class="ProductDetail_prodDetails_prodList_item__fixture">${picture}
    <p class="ProductDetail_prodDetails_prodList_item_brand__fixture">${otherBrand ? "Allen Solly" : "Reebok"}</p>
    <p class="ProductDetail_prodDetails_prodList_item_name__fixture">Stride runner - Men Black Running Shoes</p>
    <div><p class="ProductDetail_prodDetails_prodList_item_dropdownWrap_label__fixture">Size</p>
      <div class="CustomDropdown_selectedText__fixture" role="button">7</div></div>
    <div><p class="ProductDetail_prodDetails_prodList_item_dropdownWrap_label__fixture">Quantity</p>
      <div class="CustomDropdown_selectedText__fixture" role="button">${units}</div></div>
    <p class="ProductDetail_prodDetails_prodList_item_price_detail_sellingPrice__fixture">${total}</p>
    ${controls}</div></div>`
    : '<div class="EmptyCart_emptyCartContainer_topContent__fixture"><h2>Your shopping bag is empty</h2></div>'}</main>`;
  return `<main data-test-id="cart-section"><h1>My Shopping Cart<span data-test-id="shopping-cart-item-count">(${units})</span></h1>
    ${units ? `<div data-test-id="shopping-cart-item"><a href="${href}">${picture}</a>
    <h3 data-test-id="cart-product-title">${name}</h3><span data-test-id="color">PUMA Black-Lime Smash-Strong Gray</span>
    <span data-test-id="size">UK 7</span><input aria-label="Quantity" type="number" value="${units}">
    <span data-test-id="item-price">${total}</span>${controls}</div>` : "<p>Your Shopping Cart is Empty</p>"}</main>`;
}

function simulation(store, cart, otherBrand = false) {
  const product = products[store];
  return `<!doctype html><html><body>${cart ? '<div id="cart">' + cartMarkup(store, otherBrand ? 9 : quantities[store], otherBrand) + "</div>"
    : '<main><h1>' + product.name + '</h1><button data-update="add">Add to Bag</button><p role="status"></p></main>'}
    <script>
      document.addEventListener('click', async event => {
        const action = event.target.closest('[data-update]')?.dataset.update;
        if (!action) return;
        const response = await fetch('/fixture-update?action=' + action);
        if (!response.ok) return;
        const cart = document.querySelector('#cart');
        if (cart) cart.innerHTML = await response.text();
        else document.querySelector('[role=status]').textContent = 'Added to Bag';
      });
    </script></body></html>`;
}

const temp = await mkdtemp(resolve(tmpdir(), "cartfolio-athletic-"));
const loaded = resolve(temp, "extension");
let browser;
try {
  await cp(process.env.CARTFOLIO_EXTENSION_DIR || "extension-dist/demo", loaded, { recursive: true });
  const manifestPath = resolve(loaded, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const permissions = athleticStoreIds.flatMap(storePermissionPatterns);
  assert(permissions.every(host => manifest.host_permissions.includes(host)));
  // The disposable profile is routed entirely to test pages.
  await writeFile(manifestPath, JSON.stringify(manifest));
  browser = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: ["--disable-extensions-except=" + loaded, "--load-extension=" + loaded],
  });
  let foreignReebokBag = false;
  const cartVisits = Object.fromEntries(athleticStoreIds.map(store => [store, 0]));
  await browser.route("https://**/*", route => {
    const url = new URL(route.request().url());
    const store = athleticStoreIds.find(store =>
      url.hostname === stores[store].host || url.hostname === new URL(cartUrl(store)).hostname);
    if (!store) return route.abort();
    if (url.pathname === "/fixture-update") {
      const action = url.searchParams.get("action");
      quantities[store] = action === "remove" ? 0 : quantities[store] + 1;
      return route.fulfill({ contentType: htmlContent, body: cartMarkup(store, quantities[store]) });
    }
    const cart = url.pathname === new URL(cartUrl(store)).pathname;
    if (cart) cartVisits[store]++;
    return route.fulfill({ contentType: htmlContent, body: simulation(store, cart, store === "reebok" && foreignReebokBag) });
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
  const pairPage = browser.waitForEvent("page");
  await popup.getByRole("button", { name: "Open pairing page" }).click();
  const pair = await pairPage;
  await pair.getByLabel("Pairing code").fill(await code.getAttribute("data-code"));
  await pair.getByRole("button", { name: "Pair Chrome", exact: true }).click();
  await pair.getByRole("heading", { name: "Chrome is paired." }).waitFor();

  const cart = async store => (await (await browser.request.get(origin + "/api/dashboard")).json()).carts.find(entry => entry.store === store);
  const shop = await browser.newPage();
  const nav = web.getByRole("navigation", { name: "Retailers", exact: true });
  for (const store of athleticStoreIds) {
    const product = products[store];
    const name = stores[store].name;
    assert.equal((await cart(store)).items.length, 0);
    await web.bringToFront();
    await popup.getByRole("switch", { name, checked: true, exact: true }).waitFor();
    await shop.bringToFront();
    await shop.goto(cartUrl(store));
    await until(async () => (await cart(store)).items[0]?.quantity === 1, name + " existing bag");
    assert(cartVisits[store] > 0, "Visiting the cart reads its existing bag.");

    await shop.bringToFront();
    await shop.goto(productUrl(store));
    const previousVisits = cartVisits[store];
    await shop.getByRole("button", { name: "Add to Bag", exact: true }).click();
    await web.bringToFront();
    const item = await until(async () => {
      const line = (await cart(store)).items[0];
      return line?.quantity === 2 && line;
    }, name + " add without opening the cart");
    assert(cartVisits[store] > previousVisits);
    assert.equal(item.name, product.name);
    assert.equal(item.variant, product.variant);
    assert.equal(item.pricePaise, product.price * 100);
    assert.equal(item.imageUrl, product.image);
    assert.equal(item.url, productUrl(store));

    await nav.getByRole("button", { name, exact: true }).click();
    await web.getByRole("button", { name: "Find better deals for " + product.name, exact: true }).waitFor();
    assert.equal(await web.getByRole("link", { name: "Open cart", exact: true }).getAttribute("href"), cartUrl(store));

    await shop.bringToFront();
    if (store === "reebok") {
      await shop.goto(cartUrl(store).replace("step=1", "step=2"));
      await shop.getByRole("button", { name: "Increase fixture quantity" }).click();
      await shop.getByText("My Shopping Bag (3)").waitFor();
      assert.equal((await cart(store)).items[0].quantity, 2);
      quantities[store] = 2;
      foreignReebokBag = true;
      await shop.goto(cartUrl(store));
      await shop.getByText("Allen Solly", { exact: true }).waitFor();
      assert.equal((await cart(store)).items[0].quantity, 2);
      foreignReebokBag = false;
      await shop.reload();
    } else await shop.goto(cartUrl(store));
    await shop.getByRole("button", { name: "Increase fixture quantity" }).click();
    await until(async () => (await cart(store)).items[0]?.quantity === 3, name + " quantity edit");
    await shop.getByRole("button", { name: "Remove fixture item" }).click();
    await until(async () => (await cart(store)).items.length === 0, name + " cart removal");
    if (store === "reebok") {
      const syncedAt = (await cart(store)).syncedAt;
      await shop.goto(cartUrl(store));
      await until(async () => (await cart(store)).syncedAt !== syncedAt, "direct read of a confirmed empty Reebok bag");
      assert.equal((await cart(store)).items.length, 0);
    }
    console.log("Verified", name, "existing bag, storefront add, unit price, quantity edit, and removal.");
  }
} finally {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
}
