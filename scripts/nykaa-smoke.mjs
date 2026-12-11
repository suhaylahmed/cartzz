import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000";
const retailer = "https://www.nykaa.com";
const bagPath = "/shoppingBag";
const productPath = "/test-lip-balm/p/30418457";
const image = "https://images-static.nykaa.com/media/catalog/product/test-lip-balm.jpg";
const products = {
  "29182928": { name: "Test Lip Balm - Berry Boost", shade: "Berry Boost", price: 279 },
  "29182929": { name: "Test Lip Balm - Plum Therapy", shade: "Plum Therapy", price: 249 },
};
const ids = Object.keys(products);

async function until(get, label, timeout = 21000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await get();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error("Timed out waiting for " + label);
}

function shopPage(path, error) {
  const sku = ids[0], other = ids[1];
  const listing = path === "/lip-care";
  return `<!doctype html><html><head><meta charset="utf-8"><title>Nykaa test page</title></head><body>
    <button type="button" id="header-bag-icon" aria-label="Shopping Bag" aria-haspopup="dialog">🛍</button>
    <div id="status" role="status"></div>
    ${listing ? `<article>
      <a href="${productPath}?skuId=${other}&ref=ignore"><span data-test-id="productName">${products[other].name}</span>
        <span data-test-id="productPrice">₹249</span><img src="${image}" width="40" height="40" alt=""></a>
      <button type="button" data-add="${other}" aria-label="Add to bag ${products[other].name}">Add to Bag</button>
    </article>` : path === productPath ? `<h1>${products[sku].name}</h1>
      <img src="${image}" width="40" height="40" alt="product image1">
      <button type="button" id="variant_${sku}" aria-label="Berry Boost, selected">Berry Boost</button>
      <button type="button" data-add="${sku}" aria-label="Add to bag undefined"><span>Add to Bag</span></button>
      <button type="button" id="reject" aria-label="Add to bag unavailable product">Add unavailable item</button>` : ""}
    <div id="portal-root"></div>
    <script>
      const products = ${JSON.stringify(products)};
      const rows = JSON.parse(localStorage.getItem("bag") || "{}");
      const bag = document.querySelector("#portal-root");
      const badge = document.querySelector("#header-bag-icon");
      const status = document.querySelector("#status");
      function updateBadge() {
        const count = Object.keys(rows).length;
        badge.setAttribute("aria-label", count ? "Shopping Bag, " + count + " item" + (count === 1 ? "" : "s") : "Shopping Bag");
        badge.innerHTML = count ? '<span class="cart-count">' + count + '</span>' : '🛍';
      }
      function save() {
        localStorage.setItem("bag", JSON.stringify(rows));
        updateBadge();
      }
      function render() {
        const cards = Object.entries(rows).map(([id, qty]) => {
          const item = products[id];
          return '<div data-test-id="cart_item" id="' + id + '">' +
            '<div data-test-id="product-image"><img src="${image}?tr=w-70" width="40" height="40" alt=""></div>' +
            '<div data-test-id="product-name">' + item.name + '</div>' +
            '<div data-test-id="product-size">8ml</div><div data-test-id="product-shade-text">' + item.shade + '</div>' +
            '<button data-test-id="product-quantity-dropdown" aria-label="Increase quantity for ' + item.shade + '" data-increase="' + id +
            '"><span data-test-id="product-quantity-text">Quantity : ' + qty + '</span></button>' +
            '<div data-test-id="product-footer"><span>Discounted price ₹' + (item.price * qty) + '</span>' +
            '<span data-test-id="final-price" aria-hidden="true">₹' + (item.price * qty) + '</span></div>' +
            '<div data-test-id="product-edd-layout">Delivery by Tomorrow</div>' +
            '<button data-test-id="product-remove" aria-label="Delete ' + item.shade + '" data-remove="' + id + '">Remove</button></div>';
        }).join("");
        bag.innerHTML = '<div role="dialog" aria-label="Shopping Bag">' +
          '<h2 data-test-id="header-title">Bag</h2>' + (${error}
            ? '<div data-test-id="error-screen">We’re having trouble loading your shopping bag right now.</div>'
            : cards ? cards + '<div data-test-id="free_product">Complimentary sample</div>'
            : '<div data-test-id="empty_bag"><h2>Your Shopping Bag is Empty</h2></div>') + '</div>';
      }
      updateBadge();
      if (location.pathname === "${bagPath}") requestAnimationFrame(render);
      badge.addEventListener("click", render);
      document.addEventListener("click", event => {
        const node = event.target.closest("button");
        if (!node) return;
        const { add, increase, remove } = node.dataset;
        if (node.id === "reject") status.textContent = "Could not add to bag";
        if (add) {
          const repeat = !!rows[add];
          setTimeout(() => {
            rows[add] = (rows[add] || 0) + 1;
            save();
            if (!repeat) status.textContent = "Added to Bag";
          }, repeat ? 4400 : 180);
        }
        if (increase) { rows[increase]++; save(); render(); }
        if (remove) { delete rows[remove]; save(); render(); }
      });
    </script></body></html>`;
}

const temp = await mkdtemp(resolve(tmpdir(), "cartfolio-nykaa-"));
const loaded = resolve(temp, "extension");
let browser;
try {
  await cp(process.env.CARTFOLIO_EXTENSION_DIR || "extension-dist/demo", loaded, { recursive: true });
  const manifestPath = resolve(loaded, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const permissions = [retailer + "/*", "https://nykaa.com/*"];
  assert(permissions.every(host => manifest.optional_host_permissions?.includes(host)));
  // The disposable profile gets access only to the mocked retailer.
  manifest.host_permissions.push(...permissions);
  manifest.optional_host_permissions = manifest.optional_host_permissions.filter(host => !permissions.includes(host));
  await writeFile(manifestPath, JSON.stringify(manifest));
  browser = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: ["--disable-extensions-except=" + loaded, "--load-extension=" + loaded],
  });
  let bagReads = 0;
  let bagError = false;
  await browser.route("https://**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === retailer) {
      if (url.pathname === bagPath) bagReads++;
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: shopPage(url.pathname, bagError) });
    }
    if (url.origin + url.pathname === image) return route.fulfill({
      contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>',
    });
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
  const pairPage = browser.waitForEvent("page");
  await popup.getByRole("button", { name: "Open pairing page" }).click();
  const pair = await pairPage;
  await pair.getByLabel("Pairing code").fill(await code.getAttribute("data-code"));
  await pair.getByRole("button", { name: "Pair Chrome", exact: true }).click();
  await pair.getByRole("heading", { name: "Chrome is paired." }).waitFor();
  await popup.getByRole("switch", { name: "Nykaa", checked: false }).click();
  await popup.getByRole("switch", { name: "Nykaa", checked: true }).waitFor();

  const cart = async () => (await (await browser.request.get(origin + "/api/dashboard")).json()).carts
    .find(entry => entry.store === "nykaa");
  const item = async sku => (await cart()).items.find(entry => entry.key === sku);
  const shop = await browser.newPage();
  await shop.bringToFront();
  await shop.goto(retailer + productPath);
  await shop.getByRole("button", { name: "Add to bag undefined" }).click();
  await web.bringToFront();
  const berry = await until(() => item(ids[0]), "product-page add without opening the bag");
  assert(bagReads > 0, "The add must use the background bag reader.");
  assert.equal(shop.url(), retailer + productPath);
  assert.equal(berry.pricePaise, 27900);
  assert.equal(berry.variant, "Berry Boost · 8ml");
  assert.equal(berry.url, retailer + "/product/p/" + ids[0]);
  assert.equal(berry.imageUrl, image);
  assert.equal(berry.delivery.from, berry.delivery.to);
  await web.getByRole("navigation", { name: "Retailers", exact: true }).getByRole("button", { name: "Nykaa", exact: true }).click();
  await web.getByRole("heading", { name: products[ids[0]].name }).waitFor();
  assert.equal(await web.getByRole("link", { name: "Open cart", exact: true }).getAttribute("href"), retailer + bagPath);

  await shop.bringToFront();
  await shop.getByRole("button", { name: "Add to bag undefined" }).click();
  await web.bringToFront();
  const pairOfBalms = await until(async () => {
    const result = await item(ids[0]);
    return result?.quantity === 2 && result;
  }, "delayed repeat add");
  assert.equal(pairOfBalms.pricePaise, 27900);
  await shop.bringToFront();
  await shop.getByRole("button", { name: "Add to bag undefined" }).click();
  await web.bringToFront();
  await until(async () => (await item(ids[0]))?.quantity === 3, "second repeat add with an unchanged badge");
  await shop.bringToFront();
  await shop.getByRole("button", { name: "Add to bag unavailable product" }).click();
  assert.equal((await shop.getByRole("status").innerText()), "Could not add to bag");
  await shop.goto(retailer + "/lip-care");
  await shop.getByRole("button", { name: "Add to bag " + products[ids[1]].name }).click();
  await web.bringToFront();
  await until(() => item(ids[1]), "listing add of a different shade");
  await web.getByRole("heading", { name: products[ids[1]].name }).waitFor();
  assert.equal((await cart()).items.length, 2);

  await shop.bringToFront();
  bagError = true;
  await shop.goto(retailer + bagPath);
  await until(async () => (await cart()).attention, "bag error reported");
  assert.equal((await cart()).items.length, 2);
  bagError = false;
  await shop.reload();
  await until(async () => !(await cart()).attention, "bag recovers");
  await shop.getByRole("button", { name: "Increase quantity for Plum Therapy" }).click();
  await until(async () => (await item(ids[1]))?.quantity === 2, "quantity edited in the bag");
  await shop.getByRole("button", { name: "Delete Berry Boost" }).click();
  await until(async () => (await cart()).items.length === 1, "one product removed");
  await shop.getByRole("button", { name: "Delete Plum Therapy" }).click();
  await until(async () => (await cart()).items.length === 0, "explicit empty bag");
  console.log("Verified Nykaa product and listing adds, repeat adds, shades, prices, bag errors, quantity changes and removals.");
} finally {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
}
