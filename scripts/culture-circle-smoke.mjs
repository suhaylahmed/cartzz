import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000";
const retailer = "https://www.culture-circle.com";
const productPath = "/products/all/cloudtilt-black-ivory";
const title = "ON Cloudtilt Black Ivory";
const image = "https://culture-circle.gumlet.io/productsimages/image-hygiene/p292/product.webp";

function storefront() {
  return `<!doctype html><html><body>
    <button id="navbar-desktop-cart" aria-label="Shopping bag">Bag</button>
    <a href="${productPath}"><img src="${image}" alt="${title}" width="50" height="50"></a>
    <script type="application/ld+json">${JSON.stringify({ "@type": "Product", image: [image] })}</script>
    <main><h1>${title}</h1><button id="add">Add to cart</button></main>
    <div id="drawer"></div>
    <script>
      const drawer = document.querySelector('#drawer');
      if (!localStorage.cart) localStorage.cart = JSON.stringify({ UK8: 1 });
      let lines = JSON.parse(localStorage.cart);
      function save() { localStorage.cart = JSON.stringify(lines); render(); }
      function render({ partial = false } = {}) {
        const rows = Object.entries(lines);
        const markup = rows.slice(0, partial ? 1 : rows.length).map(([size, qty]) =>
          '<div><div><img alt="${title}" src="${image}" width="50" height="50">' +
          '<div>${title}</div><div>Size: ' + size + '</div><div>QTY: ' + qty + '</div>' +
          '<div><span dir="ltr"><span>₹</span><span>17,248</span></span><del>25,899</del></div></div>' +
          '<div><div><button aria-label="Remove item" data-menu="' + size + '">…</button></div></div></div>').join('');
        drawer.innerHTML = '<div role="dialog" data-state="open" aria-label="Your cart">' +
          '<button aria-label="Close cart">Close</button><h2>Your cart (' + rows.length + ')</h2>' +
          (rows.length ? markup : '<img alt="Empty cart" src="${image}" width="50" height="50">') +
          '<div>Items total</div><span dir="ltr">₹99,999</span></div>';
      }
      document.querySelector('#navbar-desktop-cart').onclick = () => { lines = JSON.parse(localStorage.cart); render(); };
      document.querySelector('#add').onclick = () => setTimeout(() => { lines.UK9 = 1; save(); }, 250);
      drawer.onclick = ({ target }) => {
        if (target.matches('[aria-label="Close cart"]')) drawer.replaceChildren();
        if (target.dataset.menu) target.insertAdjacentHTML('afterend',
          '<div role="menu"><button role="menuitem" data-remove="' + target.dataset.menu + '">Remove</button></div>');
        if (target.dataset.remove) setTimeout(() => { delete lines[target.dataset.remove]; save(); }, 250);
      };
      window.fixturePartialCart = () => render({ partial: true });
      window.fixtureChangeQuantity = () => { lines.UK8 = 2; save(); };
    </script></body></html>`;
}

async function until(read, message) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await new Promise(done => setTimeout(done, 150));
  }
  throw new Error(message);
}

const temp = await mkdtemp(resolve(tmpdir(), "cartfolio-culture-circle-"));
const loaded = resolve(temp, "extension");
let browser;
try {
  await cp(process.env.CARTFOLIO_EXTENSION_DIR || "extension-dist/demo", loaded, { recursive: true });
  const manifestPath = resolve(loaded, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const patterns = [retailer + "/*", "https://culture-circle.com/*"];
  assert(patterns.every(pattern => manifest.optional_host_permissions.includes(pattern)));
  // Only this disposable browser profile gets access to the simulated storefront.
  manifest.host_permissions.push(...patterns);
  manifest.optional_host_permissions = manifest.optional_host_permissions.filter(pattern => !patterns.includes(pattern));
  await writeFile(manifestPath, JSON.stringify(manifest));
  browser = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: ["--disable-extensions-except=" + loaded, "--load-extension=" + loaded],
  });
  await browser.route("https://**/*", route => {
    const host = new URL(route.request().url()).origin;
    if (host === retailer) return route.fulfill({ contentType: "text/html; charset=utf-8", body: storefront() });
    if (host === new URL(image).origin) return route.fulfill({ contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"/>' });
    return route.abort();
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
  const pendingPair = browser.waitForEvent("page");
  await popup.getByRole("button", { name: "Open pairing page" }).click();
  const pair = await pendingPair;
  await pair.getByLabel("Pairing code").fill(await code.getAttribute("data-code"));
  await pair.getByRole("button", { name: "Pair Chrome", exact: true }).click();
  await pair.getByRole("heading", { name: "Chrome is paired." }).waitFor();

  const shop = await browser.newPage();
  await shop.goto(retailer + productPath);
  await popup.bringToFront();
  await popup.getByRole("switch", { name: "Culture Circle", checked: false }).click();
  await popup.getByRole("switch", { name: "Culture Circle", checked: true }).waitFor();
  const cart = async () => {
    const response = await browser.request.get(origin + "/api/dashboard");
    assert.equal(response.status(), 200);
    return (await response.json()).carts.find(entry => entry.store === "culture-circle");
  };
  const initial = await until(async () => (await cart())?.items.find(item => item.variant === "UK8"), "Existing cart did not import");
  assert.equal(initial.pricePaise, 1724800);
  assert.equal(initial.imageUrl, image);
  assert.equal(initial.url, retailer + productPath + "?size=UK8");

  await shop.bringToFront();
  await shop.getByRole("button", { name: "Add to cart" }).click();
  await web.bringToFront();
  const added = await until(async () => (await cart()).items.find(item => item.variant === "UK9"), "New size did not sync");
  assert.notEqual(added.key, initial.key);
  assert.equal(added.url, retailer + productPath + "?size=UK9");

  const nav = web.getByRole("navigation", { name: "Retailers", exact: true });
  await nav.getByRole("button", { name: "Culture Circle", exact: true }).click();
  const card = web.locator(".product-card").filter({ has: web.getByText("UK9", { exact: true }) });
  const compare = card.getByRole("button", { name: "Find better deals for " + title });
  await compare.waitFor();
  assert.equal(await web.getByRole("link", { name: "Open cart", exact: true }).getAttribute("href"), retailer + "/shop#cartfolio-cart");
  let compared;
  await web.route(origin + "/api/compare", async route => {
    compared = route.request().postDataJSON();
    await route.fulfill({ contentType: "application/x-ndjson", body: '{"type":"done","checked":0,"found":0}\n' });
  });
  await compare.click();
  await web.getByRole("dialog", { name: title }).waitFor();
  await until(() => compared, "No comparison request");
  assert.equal(compared.store, "culture-circle");
  assert.equal(compared.itemKey, added.key);
  await web.getByRole("button", { name: "Close price comparison" }).click();

  await shop.bringToFront();
  await shop.evaluate(() => window.fixturePartialCart());
  await shop.waitForTimeout(700);
  assert.equal((await cart()).items.length, 2);
  await shop.evaluate(() => window.fixtureChangeQuantity());
  await until(async () => (await cart()).items.find(item => item.variant === "UK8")?.quantity === 2, "Quantity did not sync");
  await shop.getByRole("button", { name: "Remove item" }).first().click();
  await shop.getByRole("menuitem", { name: "Remove" }).click();
  await web.bringToFront();
  await until(async () => (await cart()).items.length === 1, "Removal did not sync");
  await shop.bringToFront();
  await shop.getByRole("button", { name: "Remove item" }).click();
  await shop.getByRole("menuitem", { name: "Remove" }).click();
  await until(async () => (await cart()).items.length === 0, "Empty cart did not sync");
  console.log("Culture Circle existing cart, adds, variants, prices, quantity changes, removals, and deals passed.");
} finally {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
}
