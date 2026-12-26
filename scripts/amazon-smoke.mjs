import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { amazonStoreIds, storeBrand, storeIds, storePermissionPatterns } from "../lib/cart.ts";

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000";
const amazon = "https://www.amazon.in";
const asins = { stand: "B000TEST01", cable: "B000TEST02", failed: "B000TEST03", lamp: "B000TEST04", toast: "B000TOAST1" };
const directory = resolve("extension-dist");
await mkdir(directory, { recursive: true });
const testExtension = await mkdtemp(resolve(directory, "amazon-qa-"));
let context;

function page(kind, compact = false) {
  const script = [
    "const ids = " + JSON.stringify(asins) + ";",
    "const titles = {stand:'Test stand',cable:'Test cable',failed:'Test failure',lamp:'Test lamp',toast:'Test toast add'};",
    "const prices = {stand:'₹699.00',cable:'₹349.00',lamp:'₹799.00'};",
    "const photo = key => '<a href=/dp/'+ids[key]+'><img src=https://m.media-amazon.com/images/G/placeholder.gif><img class=s-image width=60 height=60 '+(key === 'lamp' ? 'data-original=' : 'src=')+'https://m.media-amazon.com/images/W/test-'+key+'.jpg?ref=qa></a>';",
    "prices.toast='INR 539'; const cart = JSON.parse(localStorage.getItem('cart') || '{}');",
    "const link = key => '<a class=sc-product-link href=/gp/product/' + ids[key] + '>' + titles[key] + '</a>';",
    "const qty = key => '<button aria-label=\"Increase quantity by one, Quantity is ' + cart[key] + '\">+</button>';",
    "function cartCount() { const badge=document.querySelector('#nav-cart-count'); if(badge) badge.textContent=Object.values(cart).reduce((a,b) => a+b,0); }",
    "function update(key) { cart[key] = (cart[key] || 0)+1; localStorage.setItem('cart',JSON.stringify(cart)); cartCount();",
    "  if (key==='toast') document.querySelector('#NATC_SMART_WAGON_CONF_MSG_SUCCESS').textContent='Added to Cart';",
    "  else if (key !== 'lamp') document.querySelector('#nav-flyout-ewc').innerHTML = '<ul><li>'+link(key)+qty(key)+'</li></ul>'; }",
    "const cartView = document.querySelector('#sc-active-cart');",
    "if (cartView) requestAnimationFrame(() => { cartView.innerHTML=Object.keys(cart).map(key => '<li id=sc-active-'+key+'>'+photo(key)+link(key)+'<span class=sc-product-price>'+prices[key]+'</span>'+qty(key)+(cart[key] > 1 || key === 'lamp' ? '<div><span>FREE delivery</span><span>Tomorrow</span></div>' : '')+'</li>').join(''); });",
    "document.body.addEventListener('click', event => { const key=event.target.dataset.add; if (key && key !== 'failed') setTimeout(() => update(key), 100); });",
    "cartCount();"
  ].join("\n");
  const card = (key, name, cost, eta) => "<li class=s-result-item data-component-type=s-search-result data-asin=" +
    asins[key] + "><a href=/dp/" + asins[key] + "><img class=s-image width=60 height=60 src=https://m.media-amazon.com/images/I/test-" +
    key + ".jpg?ref=qa></a><h2>" + name + "</h2><span class=a-price><span class=a-offscreen>" + cost +
    "</span></span><div data-cy=delivery-recipe>" + eta + "</div><button data-add=" + key + ">" +
    (compact && key === "lamp" ? "Add item" : "Add to cart") + "</button></li>";
  const body = kind === "cart" ? "<h1>Shopping Cart</h1><main id=sc-active-cart></main>"
    : kind === "detail" ? "<div id=dp><h1 id=productTitle>Test cable</h1><button data-add=cable id=add-to-cart-button>Add to Cart</button></div>"
      : kind === "toast" ? '<div id="dp"><h1 id="productTitle">Test toast add</h1><span class="a-price"><span class="a-offscreen">INR 539</span></span>' +
        '<button data-add="toast" id="add-to-cart-button">Add to Cart</button></div><div id="NATC_SMART_WAGON_CONF_MSG_SUCCESS"></div>'
      : "<h1>Results</h1><ul>" + card("stand", "Test stand", "₹699.00", "FREE delivery in 3–5 days") +
        card("cable", "Test cable", "₹349.00", "FREE delivery Tomorrow") +
        card("failed", "Test failure", "₹29.00", "") + card("lamp", "Test lamp", "₹799.00", "FREE delivery Tomorrow") + "</ul>";
  return "<!doctype html><html><head><meta charset=utf-8></head><body>" +
    (kind === "toast" ? "" : "<a id=nav-cart href=/gp/cart/view.html><span id=nav-cart-count></span></a>") +
    "<div id=nav-flyout-ewc></div>" + body + "<script>" + script + "</script></body></html>";
}

async function until(predicate, label) {
  const deadline = Date.now() + 18000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("Timed out waiting for " + label);
}

async function checkPrimaryStyle(button, radius = "10px") {
  await button.waitFor();
  await button.page().mouse.move(0, 0);
  const style = await button.evaluate(node => {
    const computed = getComputedStyle(node);
    return { fill: computed.backgroundImage, radius: computed.borderRadius, color: computed.color };
  });
  assert.match(style.fill, /linear-gradient.*rgb\(42, 128, 255\).*rgb\(6, 109, 255\)/);
  assert.equal(style.radius, radius);
  assert.equal(style.color, "rgb(255, 255, 255)");
}

try {
  await cp(process.env.CARTFOLIO_EXTENSION_DIR || resolve(directory, "demo"), testExtension, { recursive: true });
  const manifestPath = resolve(testExtension, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const amazonPermissions = [...amazonStoreIds.flatMap(storePermissionPatterns), "https://www.amazon.fr/*", "https://amazon.fr/*"];
  const flipkartPermissions = ["https://www.flipkart.com/*", "https://flipkart.com/*"];
  assert(manifest.host_permissions.includes("https://*/*"));
  assert(storeIds.flatMap(storePermissionPatterns).every(pattern => manifest.host_permissions.includes(pattern)));
  // Grant the mocked retailer hosts only in the isolated test extension.
  // Every Amazon request in this test profile is served by the HTML above.
  manifest.host_permissions = [...manifest.host_permissions.filter(host => host.startsWith("http://")), ...amazonPermissions];
  manifest.optional_host_permissions = flipkartPermissions;
  await writeFile(manifestPath, JSON.stringify(manifest));
  context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: ["--disable-extensions-except=" + testExtension, "--load-extension=" + testExtension]
  });
  let blockCart = true;
  let canadaQuantity = 0;
  const canada = "https://www.amazon.ca";
  await context.route(canada + "/**", route => route.fulfill({
    contentType: "text/html; charset=utf-8",
    body: canadaQuantity ? `<main id="sc-active-cart"><li id="sc-active-canada">
      <a class="sc-product-link" href="/gp/product/${asins.stand}">Canada cart item</a>
      <span class="sc-product-price">$19.99</span>
      <button aria-label="Increase quantity by one, Quantity is ${canadaQuantity}">+</button>
    </li></main>` : '<p id="sc-empty-cart">Your Amazon Cart is empty</p>'
  }));
  await context.route("https://www.amazon.com/**", route => route.fulfill({
    contentType: "text/html", body: "<h1>Your Amazon Cart is empty</h1>"
  }));
  await context.route("https://www.amazon.fr/**", route => {
    if (!new URL(route.request().url()).pathname.startsWith("/dp/")) {
      return route.fulfill({ status: 503, body: "Cart temporarily unavailable" });
    }
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<div id="dp">
      <h1 id="productTitle">Lampe de test</h1><span class="a-price"><span class="a-offscreen">12,99 €</span></span>
      <button id="add-to-cart-button">Ajouter au panier</button>
      </div><div id="NATC_SMART_WAGON_CONF_MSG_SUCCESS"></div>
      <script>document.querySelector("button").onclick = () => setTimeout(() => {
        document.querySelector("#NATC_SMART_WAGON_CONF_MSG_SUCCESS").textContent = "Ajouté au panier";
      }, 100);</script>` });
  });
  await context.route("https://www.amazon.in/**", async route => {
    const url = new URL(route.request().url());
    const kind = url.pathname.includes("/cart/") ? "cart" : url.pathname.endsWith(asins.toast) ? "toast"
      : url.pathname.startsWith("/dp/") ? "detail" : "search";
    if (kind === "cart" && blockCart) return route.fulfill({ status: 503, body: "Cart temporarily unavailable" });
    await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: page(kind, url.searchParams.has("compact")) });
  });
  await context.route("https://m.media-amazon.com/**", route => {
    if (!/\/images\/[IW]\/test-/.test(new URL(route.request().url()).pathname)) return route.abort();
    return route.fulfill({
      contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect x="12" y="8" width="36" height="44" rx="6" fill="#3a5949"/></svg>'
    });
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const web = context.pages()[0] ?? await context.newPage();
  await web.goto(origin);
  const welcomeButton = web.getByRole("button", { name: "Open local dashboard" });
  await welcomeButton.waitFor();
  const { admin } = await (await context.request.get(origin + "/api/config")).json();
  if (admin) await checkPrimaryStyle(web.locator(".admin-login .primary"));
  else await checkPrimaryStyle(welcomeButton, "14px");
  const qaDir = process.env.CARTFOLIO_QA_DIR;
  if (qaDir) {
    await mkdir(qaDir, { recursive: true });
    await web.setViewportSize({ width: 1400, height: 830 });
    await web.evaluate(() => document.fonts.ready);
    await web.screenshot({ path: resolve(qaDir, "cartfolio-welcome.png"), fullPage: true });
    await web.setViewportSize({ width: 390, height: 844 });
    assert(await web.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    await web.screenshot({ path: resolve(qaDir, "cartfolio-welcome-mobile.png"), fullPage: true });
    await web.setViewportSize({ width: 1400, height: 830 });
  }
  await welcomeButton.click();
  await web.getByRole("heading", { name: "Shopping carts" }).waitFor();
  await web.getByRole("button", { name: "Pairing steps" }).waitFor();
  assert.equal(await web.locator(".cart-disclosure").count(), 0);
  assert.equal(await web.getByText("Sample store", { exact: true }).count(), 0);
  assert.equal((await context.request.get(origin + "/demo/amazon")).status(), 404);
  if (process.env.CARTFOLIO_QA_DIR) {
    await web.setViewportSize({ width: 1400, height: 960 });
    await mkdir(process.env.CARTFOLIO_QA_DIR, { recursive: true });
    await web.screenshot({ path: resolve(process.env.CARTFOLIO_QA_DIR, "amazon-pilot-empty.png"), fullPage: true });
  }
  const popup = await context.newPage();
  await popup.goto(worker.url().replace(/\/worker\.js$/, "/popup.html"));
  const pairButton = popup.getByRole("button", { name: "Pair Chrome", exact: true });
  await checkPrimaryStyle(pairButton);
  if (qaDir) await popup.locator("body").screenshot({ path: resolve(qaDir, "cartfolio-popup-welcome.png") });
  await pairButton.click();
  await popup.locator("#code").filter({ hasText: /[A-F0-9]{8}/ }).waitFor();
  const code = (await popup.locator("#code").textContent()).trim();
  const opened = context.waitForEvent("page");
  const openPairing = popup.getByRole("button", { name: "Open pairing page" });
  await checkPrimaryStyle(openPairing);
  await openPairing.click();
  const pair = await opened;
  await pair.getByLabel("Pairing code").fill(code);
  await pair.getByRole("button", { name: "Pair Chrome", exact: true }).click();
  await pair.getByRole("heading", { name: "Chrome is paired." }).waitFor();
  await popup.getByRole("switch", { name: "Amazon", checked: true, exact: true }).waitFor();
  await popup.getByText("Paired", { exact: true }).waitFor();
  await web.getByRole("heading", { name: "No cart items synced yet" }).waitFor();
  await web.getByText(/retailers? syncing/).waitFor();
  // Before pairing the footer link is deliberately secondary; once paired it becomes the primary action.
  await checkPrimaryStyle(popup.getByRole("link", { name: "Open dashboard" }));
  await popup.getByRole("switch", { name: "Flipkart", checked: false }).waitFor();
  await popup.getByRole("switch", { name: "Nykaa", checked: false }).waitFor();
  await until(() => popup.locator("#shops .retailer-logo").evaluateAll((logos, count) =>
    logos.length === count && logos.every(logo => !(logo instanceof HTMLImageElement) || logo.complete && logo.naturalWidth > 0),
    new Set(storeIds.map(storeBrand)).size), "popup retailer marks");
  if (qaDir) await popup.locator("body").screenshot({ path: resolve(qaDir, "cartfolio-popup-connected.png") });

  const cartData = async () => (await (await context.request.get(origin + "/api/dashboard")).json()).carts
    .find(cart => cart.store === "amazon");
  const row = async asin => (await cartData()).items.find(item => item.key === asin);
  await web.bringToFront();
  const search = await context.newPage();
  await search.bringToFront();
  search.on("pageerror", error => console.error("Amazon browser fixture:", error.message));
  await search.goto(amazon + "/s?k=fixture");
  await search.getByText("Results", { exact: true }).waitFor();
  await web.evaluate(() => {
    window.cartfolioSignals = 0;
    addEventListener("cartfolio:changed", () => { window.cartfolioSignals++; });
  });
  const clickedAt = Date.now();
  await search.getByRole("button", { name: "Add to cart" }).first().click();
  // Switch to the dashboard right away, as a shopper would. The retailer tab is no longer the active tab
  // when its add confirmation renders, and the dashboard must still update without a reload.
  await web.bringToFront();
  try {
    await web.getByRole("button", { name: "Expand Amazon cart", exact: true }).click({ timeout: 4000 });
    await web.getByRole("list", { name: "Amazon cart items" }).getByRole("link", { name: "Test stand", exact: true })
      .waitFor({ timeout: 4000 });
    const elapsed = Date.now() - clickedAt;
    // No baseline yet means the add itself was accepted, ahead of the background cart read.
    assert.equal((await cartData()).baseline, false, "The add from the now-inactive results tab should sync directly.");
    // The dashboard's own focus refresh can show the add a moment before the extension's signal lands.
    await web.waitForFunction(() => window.cartfolioSignals > 0, null, { timeout: 1500 })
      .catch(() => assert.fail("The extension should signal the open dashboard."));
    console.log("Dashboard showed the add " + elapsed + " ms after the click, without a reload.");
    await until(async () => (await row(asins.stand))?.delivery, "confirmed result-card add");
  } catch (error) {
    console.error("Cart", JSON.stringify(await cartData()));
    console.error("Browser", await search.evaluate(() => ({
      count: document.querySelector("#nav-cart-count")?.textContent,
      drawer: document.querySelector("#nav-flyout-ewc")?.textContent, visibility: document.visibilityState
    })));
    console.error("Registered scripts", await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts()));
    throw error;
  }
  assert.equal(new URL(search.url()).pathname, "/s");
  await search.bringToFront();
  const first = await row(asins.stand);
  assert.equal(first.quantity, 1);
  assert.equal(first.pricePaise, 69900);
  assert(first.delivery.from < first.delivery.to);
  // The confirmed cart read can already have replaced the same item's preview image.
  assert.match(first.imageUrl, /^https:\/\/m\.media-amazon\.com\/images\/[IW]\/test-stand\.jpg$/);

  const cartTab = await context.newPage();
  blockCart = false;
  await cartTab.bringToFront();
  await cartTab.goto(amazon + "/gp/cart/view.html");
  await until(async () => (await cartData()).baseline, "full cart baseline");
  assert.deepEqual((await row(asins.stand)).delivery, first.delivery);
  assert.equal((await row(asins.stand)).imageUrl, "https://m.media-amazon.com/images/W/test-stand.jpg");

  await search.bringToFront();
  await search.getByRole("button", { name: "Add to cart" }).first().click();
  await until(async () => (await row(asins.stand))?.quantity === 2, "repeat add from an older search tab");
  await search.getByRole("button", { name: "Add to cart" }).first().dblclick();
  await until(async () => (await row(asins.stand))?.quantity === 4, "two fast adds to one item");
  await search.getByRole("button", { name: "Add to cart" }).nth(2).click();
  await search.getByRole("button", { name: "Add to cart" }).nth(1).click();
  await until(async () => (await row(asins.cable))?.quantity === 1, "second distinct quick-add");
  assert.equal(await row(asins.failed), undefined);
  assert.deepEqual((await row(asins.cable)).delivery.from, (await row(asins.cable)).delivery.to);

  await search.goto(amazon + "/dp/" + asins.cable);
  await search.getByRole("button", { name: "Add to Cart" }).click();
  await until(async () => (await row(asins.cable))?.quantity === 2, "product-page add");
  await cartTab.bringToFront();
  const beforeReload = (await cartData()).syncedAt;
  await cartTab.reload();
  await until(async () => (await cartData()).syncedAt !== beforeReload, "cart reconciliation");
  assert.equal((await cartData()).items.reduce((sum, item) => sum + item.quantity, 0), 6);
  assert.equal((await row(asins.stand)).delivery.from, (await row(asins.stand)).delivery.to);
  const history = await (await context.request.get(origin + "/api/history?store=amazon")).json();
  assert.equal(history.entries.filter(entry => entry.kind === "added").length, 2);
  assert(history.entries.filter(entry => entry.kind === "quantity").length >= 3);
  await search.bringToFront();
  await search.goto(amazon + "/s?k=fixture&compact=1");
  await search.getByRole("button", { name: "Add item", exact: true }).click();
  await web.bringToFront();
  await until(async () => (await row(asins.lamp))?.quantity === 1, "background sync with no quick-add confirmation drawer");
  assert.equal(new URL(search.url()).pathname, "/s");
  assert.equal((await row(asins.lamp)).imageUrl, "https://m.media-amazon.com/images/W/test-lamp.jpg");
  await web.bringToFront();
  await web.reload();
  await web.getByRole("navigation", { name: "Retailers", exact: true }).getByRole("button", { name: "Amazon", exact: true }).click();
  await web.getByRole("link", { name: "Test stand", exact: true }).waitFor();
  await web.getByRole("link", { name: "Test cable", exact: true }).waitFor();
  await web.getByRole("link", { name: "Test lamp", exact: true }).waitFor();
  await web.getByRole("heading", { name: "Amazon cart" }).waitFor();
  const openCart = web.getByRole("link", { name: "Open cart", exact: true });
  await checkPrimaryStyle(openCart);
  assert.equal(await openCart.getAttribute("href"), amazon + "/gp/cart/view.html");
  assert.equal(await web.locator(".retailer-nav .store-mark").count(), 1);
  await until(() => web.locator(".product-thumb img").first().evaluate(img => img.complete && img.naturalWidth > 0), "dashboard thumbnail");
  const cartSearch = web.getByRole("textbox", { name: "Search cart items" });
  await cartSearch.fill("cable");
  assert.equal(await web.getByRole("status").ariaSnapshot(), "- status: 1 matching product");
  assert.equal(await web.getByRole("link", { name: "Test stand", exact: true }).count(), 0);
  await cartSearch.fill("missing product");
  await web.getByRole("heading", { name: "No matching products" }).waitFor();
  await web.getByRole("button", { name: "Clear cart search" }).click();
  assert(await cartSearch.evaluate(element => element === document.activeElement));
  await web.getByLabel("Sort cart items").selectOption("price-low");
  assert.deepEqual(await web.locator(".product-copy h3").allTextContents(), ["Test cable", "Test stand", "Test lamp"]);
  await web.getByRole("button", { name: "List view" }).click();
  assert.equal(await web.locator(".products.list .product-card").count(), 3);
  const standDetails = web.getByRole("button", { name: "View details for Test stand" });
  await standDetails.focus();
  await web.keyboard.press("Enter");
  const productDetails = web.getByRole("dialog", { name: "Test stand" });
  await productDetails.getByText("Expected delivery", { exact: true }).waitFor();
  assert.equal(await productDetails.getByRole("link", { name: "View on Amazon" }).getAttribute("href"), amazon + "/dp/" + asins.stand);
  if (qaDir) await web.screenshot({ path: resolve(qaDir, "cartfolio-product-details.png"), animations: "disabled" });
  await web.keyboard.press("Escape");
  await productDetails.waitFor({ state: "detached" });
  await until(() => standDetails.evaluate(element => element === document.activeElement), "product details focus restoration");
  await web.reload();
  await web.getByRole("navigation", { name: "Retailers", exact: true }).getByRole("button", { name: "Amazon", exact: true }).click();
  await web.locator(".products.list").waitFor();
  await web.getByLabel("Sort cart items").selectOption("price-low");
  await web.getByRole("button", { name: "Grid view" }).click();
  await web.getByRole("button", { name: "Next expected delivery" }).click();
  await web.getByRole("dialog").getByRole("button", { name: "Close product details" }).click();
  if (process.env.CARTFOLIO_QA_DIR) {
    await web.screenshot({ path: resolve(process.env.CARTFOLIO_QA_DIR, "cartfolio-products-desktop.png"), fullPage: true });
    await web.setViewportSize({ width: 390, height: 844 });
    await web.screenshot({ path: resolve(process.env.CARTFOLIO_QA_DIR, "cartfolio-products-mobile.png"), fullPage: true });
    assert(await web.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    await web.setViewportSize({ width: 320, height: 740 });
    assert(await web.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  }
  await web.getByRole("button", { name: "Store history", exact: true }).click();
  await web.getByRole("heading", { name: "Cart history" }).waitFor();
  const amazonHistory = web.getByRole("region", { name: "Amazon activity" });
  await amazonHistory.getByText("Test lamp", { exact: true }).waitFor();
  const retailerFilter = web.getByRole("button", { name: /^Filter by retailer,/ });
  assert.equal(await retailerFilter.innerText(), "Amazon");
  await web.getByRole("navigation", { name: "Dashboard" }).getByRole("button", { name: "History", exact: true }).click();
  assert.equal(await retailerFilter.innerText(), "All retailers");
  await web.getByRole("region", { name: "All activity" }).getByText("Test lamp", { exact: true }).waitFor();
  if (qaDir) {
    assert(await web.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    await web.setViewportSize({ width: 1400, height: 960 });
    await web.screenshot({ path: resolve(qaDir, "cartfolio-history-desktop.png"), fullPage: true });
  }
  await retailerFilter.click();
  await web.getByRole("listbox", { name: "Filter by retailer" }).getByRole("option", { name: "Amazon", exact: true }).click();
  await amazonHistory.getByText("Test lamp", { exact: true }).waitFor();
  await web.getByRole("navigation", { name: "Dashboard" }).getByRole("button", { name: "Settings", exact: true }).click();
  await web.getByRole("heading", { name: "Settings", exact: true }).waitFor();
  await web.getByRole("button", { name: "Delete cart data", exact: true }).click();
  await web.setViewportSize({ width: 320, height: 740 });
  assert(await web.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  await web.getByRole("group", { name: "Confirm deletion" }).getByRole("button", { name: "Cancel" }).click();
  assert.equal(await web.getByRole("group", { name: "Confirm deletion" }).count(), 0);
  if (qaDir) {
    await web.screenshot({ path: resolve(qaDir, "cartfolio-settings-mobile.png"), fullPage: true });
    await web.setViewportSize({ width: 1400, height: 960 });
    await web.screenshot({ path: resolve(qaDir, "cartfolio-settings-desktop.png"), fullPage: true });
  }
  blockCart = true;
  await search.bringToFront();
  await search.goto(amazon + "/dp/" + asins.toast);
  await search.getByRole("button", { name: "Add to Cart" }).click();
  await web.bringToFront();
  await until(async () => (await row(asins.toast))?.pricePaise === 53900, "confirmed Amazon add with the background cart unavailable");
  assert.equal((await row(asins.toast)).quantity, 1);
  assert.equal(new URL(search.url()).pathname, "/dp/" + asins.toast);
  const canadaTab = await context.newPage();
  const canadaCart = async () => (await (await context.request.get(origin + "/api/dashboard")).json())
    .carts.find(cart => cart.store === "amazon-ca");
  canadaQuantity = 2;
  await canadaTab.bringToFront();
  await canadaTab.goto(canada + "/gp/cart/view.html");
  await until(async () => (await canadaCart()).items[0]?.quantity === 2, "Amazon Canada cart snapshot");
  const [canadianItem] = (await canadaCart()).items;
  assert.equal(canadianItem.priceCurrency, "CAD");
  assert.equal(canadianItem.pricePaise, 1999);
  assert.equal(canadianItem.url, canada + "/dp/" + asins.stand);
  assert.equal((await row(asins.stand)).pricePaise, 69900, "Regional carts keep separate observations");
  canadaQuantity = 0;
  await canadaTab.reload();
  await until(async () => (await canadaCart()).items.length === 0, "Amazon Canada cart removal");

  const franceTab = await context.newPage();
  await franceTab.goto("https://www.amazon.fr/dp/" + asins.lamp);
  await franceTab.bringToFront();
  await franceTab.getByRole("button", { name: "Ajouter au panier" }).click();
  await web.bringToFront();
  await until(async () => {
    const history = await (await context.request.get(origin + "/api/history")).json();
    return history.entries.some(entry => entry.store === "web:amazon.fr" && entry.kind === "added" &&
      entry.item.key === asins.lamp && entry.item.priceCurrency === "EUR" && entry.item.pricePaise === 1299);
  }, "Amazon France confirmation in the combined history while its cart is unavailable");
  console.log("Verified Amazon capture from results and product pages, including a compact button and a confirmation while the cart is unavailable.");
} finally {
  if (context) {
    await context.request.post(origin + "/api/data/delete", { data: {}, headers: { Origin: origin } }).catch(() => {});
    await context.close();
  }
  await rm(testExtension, { recursive: true, force: true });
}
