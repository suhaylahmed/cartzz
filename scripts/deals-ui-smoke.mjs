// Renders the "Find better deals" panel against a fake streaming agent: delivery charges, the total-cost ranking,
// the unusually-low-price flag and a replayed recent check. Uses an in-memory demo database on its own port, so it
// never touches the real dashboard data.  Run:  node scripts/deals-ui-smoke.mjs [screenshot-dir]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { chromium } from "playwright";

const shots = process.argv[2];
const token = randomBytes(32).toString("hex");
const product = { name: "Acme Phone X", variant: "Navy, 256 GB" };
const asin = "B012345678";
const productUrl = "https://www.amazon.in/dp/" + asin;
const aliStore = "web:aliexpress.com";
const aliItem = { key: "ali-reel", name: "Baitcasting Fishing Reel", variant: "Left hand", quantity: 1,
  pricePaise: 8396, priceCurrency: "CAD", url: "https://www.aliexpress.com/item/1005009867517367.html", delivery: null };
const savedStore = "web:gear-shop.jp";
const savedItem = { key: "saved-reel", name: "Compact Fishing Reel", variant: null, quantity: 1,
  pricePaise: 4990, priceCurrency: "JPY", url: "https://www.gear-shop.jp/products/compact-reel", delivery: null };
const now = new Date().toISOString();
const today = now.slice(0, 10);
const offer = (id, rupees, changes = {}) => ({
  id: id + ":1", store: changes.store ?? id, host: id + ".example", title: "Acme Phone X (Navy, 256 GB)",
  url: `https://${id}.example/p/acme-phone-x`, imageUrl: null, pricePaise: rupees * 100, priceCurrency: "INR",
  mrpPaise: null, stock: "in_stock", delivery: null, deliveryText: null, via: "http", cartStore: false, checkedAt: now,
  condition: "new", match: "confirmed", variant: "Navy, 256 GB", location: null, offerPricePaise: null, offerText: null,
  shippingPaise: null, shippingText: null, ...changes,
});
const requests = [];
const agent = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const input = JSON.parse(Buffer.concat(chunks));
  requests.push(input);
  res.writeHead(200, { "Content-Type": "application/x-ndjson" });
  const send = event => res.write(JSON.stringify(event) + "\n");
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  send({ type: "plan", query: "Acme Phone X 256 GB Navy", edited: false, identity: "Acme · Phone X · Navy · 256 GB", kind: "model" });
  send({ type: "step", id: "s1", status: "done", kind: "search", label: "Cartzz found 9 sources", detail: "4 searches" });
  await pause(300);
  if (input.store === aliStore || input.store === savedStore) {
    const canadian = input.store === aliStore;
    const match = { title: input.name, variant: input.variant, shippingPaise: 0, shippingText: "Free shipping" };
    send({ type: "offer", offer: offer("regional", 0, { ...match, store: "Regional Store",
      priceCurrency: canadian ? "CAD" : "JPY", pricePaise: canadian ? 7499 : 4690 }) });
    send({ type: "offer", offer: offer("us", 0, { ...match, store: "US Store", priceCurrency: "USD", pricePaise: 4999 }) });
    send({ type: "done", checked: 2, found: 2 });
    return res.end();
  }
  if (input.mode === "used") { // A search that finds nothing.
    send({ type: "done", checked: 6, found: 0, cachedAt: new Date(Date.now() - 4 * 60_000).toISOString() });
    return res.end();
  }
  // The cheapest sticker price pays ₹999 delivery, so a free-delivery store is the better deal.
  send({ type: "offer", offer: offer("pricey", 76_499, { store: "Pricey Mart", shippingPaise: 99_900, shippingText: "₹999 delivery charge" }) });
  send({ type: "offer", offer: offer("freeship", 76_999, { store: "FreeShip Store", shippingPaise: 0, shippingText: "FREE Delivery",
    delivery: { from: today, to: today }, deliveryText: "Get it today" }) });
  send({ type: "offer", offer: offer("third", 79_999, { store: "Third Shop", seller: "Acme Retail",
    condition: "unknown", conditionAssumed: true,
    rating: { value: 4.4, count: 12_400 } }) });
  send({ type: "offer", offer: offer("scam", 18_999, { store: "Super Cheap Phones" }) });
  await pause(300);
  send({ type: "done", checked: 6, found: 4, ...(input.fresh ? {} : { cachedAt: new Date(Date.now() - 4 * 60_000).toISOString() }) });
  res.end();
});
await new Promise((resolve, reject) => agent.listen(0, "127.0.0.1", resolve).once("error", reject));

const port = 3093;
const origin = "http://127.0.0.1:" + port;
const env = { ...process.env, CARTFOLIO_DEMO: "1", CARTFOLIO_FIXTURES: "1", NEXT_TELEMETRY_DISABLED: "1",
  NEXT_PUBLIC_APP_ORIGIN: origin, CARTFOLIO_COMPARE_ENABLED: "1", CARTFOLIO_AGENT_TOKEN: token,
  CARTFOLIO_COMPARE_MINUTE_LIMIT: "12", CARTFOLIO_COMPARE_DAILY_LIMIT: "100",
  CARTFOLIO_AGENT_URL: "http://127.0.0.1:" + agent.address().port };
delete env.CARTFOLIO_DEMO_DATA; // In-memory database.
delete env.CARTFOLIO_DEMO_SECRET;
const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", String(port)],
  { env, stdio: "ignore", windowsHide: true });
const digest = input => createHash("sha256").update(input).digest("hex");
let browser;
try {
  for (let n = 0; n < 240 && !(await fetch(origin + "/api/health").then(r => r.ok, () => false)); n++) {
    assert.equal(app.exitCode, null, "Demo server stopped");
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const post = (endpoint, data, access) => context.request.post(origin + "/api/" + endpoint, {
    data, headers: { origin: endpoint.startsWith("extension/") ? "chrome-extension://" + "a".repeat(32) : origin,
      ...(access ? { authorization: "Bearer " + access } : {}) },
  });
  assert.equal((await post("auth/sign-in", {})).status(), 200);
  const device = randomBytes(32).toString("hex");
  const code = "A119FDEA";
  const pair = await post("extension/pair", { tokenDigest: digest(device), codeDigest: digest(code) });
  assert.equal((await post("device/approve", { id: (await pair.json()).id, code })).status(), 200);
  const consent = await post("extension/consent", { store: "amazon", enabled: true }, device);
  assert.equal((await post("extension/observe", {
    id: randomUUID(), store: "amazon", sequence: 1, revision: (await consent.json()).revision, documentStartedAt: Date.now(),
    capturedAt: new Date().toISOString(), kind: "snapshot",
    items: [
      { key: asin, ...product, pricePaise: 7_999_900, quantity: 1, url: null, delivery: null },
      { key: "case-test", name: "Acme Phone Case", variant: null, pricePaise: 99_900, quantity: 1, url: null, delivery: null },
    ],
  }, device)).status(), 200);

  for (const [store, items, saved] of [[aliStore, [aliItem], []], [savedStore, [], [savedItem]]]) {
    const consent = await post("extension/consent", { store, enabled: true }, device);
    assert.equal(consent.status(), 200);
    assert.equal((await post("extension/observe", {
      id: randomUUID(), store, sequence: 1, revision: (await consent.json()).revision, documentStartedAt: Date.now(),
      capturedAt: new Date().toISOString(), kind: "snapshot", items, saved,
    }, device)).status(), 200);
  }

  const myntra = await post("extension/consent", { store: "myntra", enabled: true }, device);
  const wish = { name: "Weekend Shirt", key: "style:123456", variant: null, quantity: 1,
    pricePaise: 89_900, url: "https://www.myntra.com/shirts/brand/weekend-shirt/123456/buy", delivery: null };
  assert.equal((await post("extension/observe", {
    id: randomUUID(), store: "myntra", sequence: 1, revision: (await myntra.json()).revision,
    documentStartedAt: Date.now(), capturedAt: new Date().toISOString(), kind: "wishlist", saved: true, item: wish
  }, device)).status(), 200);

  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(origin);
  await page.getByRole("button", { name: "Open Amazon cart" }).click();
  const cart = page.getByRole("list", { name: "Amazon cart items" });
  const viewProduct = cart.getByRole("link", { name: "View product on Amazon — " + product.name, exact: true });
  const compare = cart.getByRole("button", { name: "Find better deals for " + product.name, exact: true });
  await viewProduct.waitFor();
  assert.equal(await viewProduct.getAttribute("href"), productUrl, "Recover the direct product URL from the item’s ASIN");
  const unavailable = cart.getByRole("button", { name: "Product link unavailable", exact: true });
  assert.equal(await unavailable.isDisabled(), true);
  await context.route(productUrl, route => route.fulfill({ contentType: "text/html", body: "<h1>Acme Phone X at Amazon</h1>" }));
  const [retailerPage] = await Promise.all([context.waitForEvent("page"), viewProduct.click()]);
  await retailerPage.getByRole("heading", { name: "Acme Phone X at Amazon" }).waitFor();
  assert.equal(retailerPage.url(), productUrl);
  await retailerPage.close();
  for (const viewport of [{ width: 1280, height: 1000 }, { width: 320, height: 720 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    for (const layout of ["List view", "Grid view"]) {
      await page.getByRole("button", { name: layout, exact: true }).click();
      assert(await viewProduct.isVisible());
      assert(await compare.locator(".deals-label").evaluate(label => label.scrollWidth <= label.clientWidth));
      assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    }
  }
  if (shots) await cart.screenshot({ path: shots + "/product-actions-mobile.png", animations: "disabled" });
  await page.setViewportSize({ width: 1280, height: 1000 });
  const panel = page.locator("dialog.live-compare");
  const choose = name => panel.getByRole("button", { name, exact: true }).click();
  await compare.click();
  await panel.getByText("What are you looking for?").waitFor();
  if (shots) await panel.screenshot({ path: shots + "/choice.png", animations: "disabled" });
  assert.equal(requests.length, 0);
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.classList.contains("deals-button"));
  assert.equal(requests.length, 0);
  await compare.click();
  await choose("Same product");
  await panel.getByText("Checked at", { exact: false }).or(panel.getByText("Read from each page at", { exact: false })).first().waitFor();
  const cards = panel.locator(".lc-results > li.lc-card");
  await cards.nth(3).waitFor();
  const text = await cards.allInnerTexts();
  // Ranked by total cost: free delivery beats a cheaper sticker price plus delivery; the suspicious price goes last.
  assert.match(text[0], /FreeShip Store/);
  assert.match(text[0], /Lowest confirmed total/);
  assert.match(text[0], /Free delivery/);
  assert.match(text[1], /Pricey Mart/);
  // Amounts render inside NumberFlow's shadow DOM, so only the labels are in innerText; the screenshot shows amounts.
  assert.match(text[1], /\+\s*delivery ·\s*total/);
  assert.match(text[2], /Third Shop · Sold by Acme Retail/);
  assert.match(text[2], /4\.4\s*\(12\.4K ratings\)/);
  assert.match(text[2], /New \(not stated\)/);
  assert.match(text[3], /Super Cheap Phones/);
  assert.match(text[3], /Unusually low price/);
  assert.doesNotMatch(text[3], /Lowest confirmed total/);
  assert.match(await panel.locator(".lc-highlight.cheapest").innerText(), /FreeShip Store/);
  assert.match(await panel.locator(".lc-footnote").innerText(), /Check prices again/);
  if (shots) await page.screenshot({ path: shots + "/deals-panel.png" });
  await panel.getByRole("button", { name: "Top rated" }).click();
  assert.match(await cards.first().innerText(), /Third Shop/);
  await panel.getByRole("button", { name: "Lowest price" }).click();

  await panel.getByRole("button", { name: "Check prices again" }).click();
  for (let n = 0; n < 50 && requests.length < 2; n++) await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(requests.length, 2);
  assert.equal(requests[0].mode, "exact");
  assert.equal(requests[0].url, productUrl);
  assert.equal(requests[1].fresh, true, "Check prices again asks the agent for a fresh run");
  assert.equal(requests[0].fresh, undefined);
  // The fresh run isn't a replay, so the footnote no longer offers to check again.
  await page.waitForFunction(() => document.querySelector("dialog.live-compare .lc-results")?.getAttribute("aria-busy") === "false"
    && !document.querySelector("dialog.live-compare .lc-footnote button"));
  await choose("Close price comparison");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await cart.getByRole("button", { name: "View details for " + product.name }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Find better deals for " + product.name }).click();
  await panel.getByText("What are you looking for?").waitFor();
  assert.equal(requests.length, 2);
  assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
  if (shots) await panel.screenshot({ path: shots + "/choice-mobile.png", animations: "disabled" });
  await choose("Something similar");
  await panel.locator("#lc-panel-similar .lc-footnote button").waitFor();
  assert.deepEqual(requests.map(r => r.mode), ["exact", "exact", "similar"]);
  await page.getByRole("tab", { name: /Second-hand/ }).click();
  await panel.locator("#lc-panel-used .lc-footnote button").waitFor();
  assert.deepEqual(await panel.locator("#lc-panel-used").evaluate(el => [...el.childNodes]
    .filter(node => node.nodeType === 3 && node.textContent.trim()).map(node => node.textContent)), [], "No stray 0 in an empty result");
  if (shots) await panel.screenshot({ path: shots + "/empty-mobile.png", animations: "disabled" });
  await panel.getByRole("button", { name: "See similar options" }).click();
  assert.equal(await page.getByRole("tab", { name: /Similar/ }).getAttribute("aria-selected"), "true");
  await page.getByRole("tab", { name: /Similar/ }).click();
  await panel.locator("#lc-panel-similar .lc-footnote button").waitFor();
  assert.deepEqual(requests.map(r => r.mode), ["exact", "exact", "similar", "used"]);
  await choose("Close price comparison");
  await compare.click();
  await choose("Second-hand");
  await panel.locator("#lc-panel-used .lc-footnote button").waitFor();
  assert.deepEqual(requests.map(r => r.mode), ["exact", "exact", "similar", "used", "used"]);
  await choose("Close price comparison");
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.getByRole("navigation", { name: "Retailers" }).getByRole("button", { name: "Myntra", exact: true }).click();
  await page.locator(".wishlist-card").getByRole("button", { name: "Find better deals for " + wish.name }).click();
  await panel.getByText("What are you looking for?").waitFor();
  assert.equal(requests.length, 5);
  assert.match(await panel.locator(".lc-head").innerText(), /wishlist/);
  await choose("Same product");
  await panel.locator("#lc-panel-exact .lc-footnote button").waitFor();
  assert.equal(requests.length, 6);
  assert.equal(requests.at(-1).store, "myntra");
  assert.equal(requests.at(-1).name, wish.name);
  await choose("Close price comparison");

  const retailers = page.getByRole("navigation", { name: "Retailers" });
  await page.getByRole("navigation", { name: "Dashboard" }).getByRole("button", { name: "All carts", exact: true }).click();
  await page.getByRole("button", { name: "Expand AliExpress cart", exact: true }).click();
  const aliCart = page.getByRole("list", { name: "AliExpress cart items" });
  const aliCompare = aliCart.getByRole("button", { name: "Find better deals for " + aliItem.name, exact: true });
  await aliCompare.locator(".deals-icon .lucide-tag").waitFor();
  await aliCompare.click();
  await panel.getByText("What are you looking for?").waitFor();
  await choose("Close price comparison");
  await aliCart.getByRole("button", { name: "View details for " + aliItem.name, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Find better deals for " + aliItem.name }).click();
  await choose("Same product");
  await panel.getByText("Lowest confirmed total", { exact: true }).first().waitFor();
  await panel.locator(".lc-highlight-note").getByText("CAD\u00a08.97 below your cart price including stated delivery", { exact: true }).waitFor();
  assert.equal(await panel.getByText("US Store", { exact: true }).count(), 0, "Skip offers in a different currency");
  const aliRequest = requests.at(-1);
  assert.deepEqual([aliRequest.store, aliRequest.url, aliRequest.variant, aliRequest.pricePaise, aliRequest.priceCurrency,
    aliRequest.market.country], [aliStore, aliItem.url, aliItem.variant, 8396, "CAD", "CA"]);
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await panel.getByRole("textbox", { name: "New list name" }).fill("Fishing gear");
  const saveResponse = page.waitForResponse(response => response.url().endsWith("/api/saved/add"));
  await panel.getByRole("button", { name: "Create", exact: true }).click();
  const savedResponse = await saveResponse;
  assert.equal(savedResponse.status(), 201);
  const { offer: savedOffer } = savedResponse.request().postDataJSON();
  assert.equal(savedOffer.foundIn, aliStore);
  assert.equal(savedOffer.priceCurrency, "CAD");
  await choose("Close price comparison");

  await retailers.getByRole("button", { name: "Gear Shop", exact: true }).click();
  await page.getByRole("list", { name: /^Saved for later/ })
    .getByRole("button", { name: "Find better deals for " + savedItem.name }).click();
  await choose("Same product");
  await panel.locator(".lc-highlight-note").getByText("JPY\u00a0300 below your saved price including stated delivery", { exact: true }).waitFor();
  const japanRequest = requests.at(-1);
  assert.deepEqual([japanRequest.store, japanRequest.pricePaise, japanRequest.priceCurrency, japanRequest.market.country],
    [savedStore, 4990, "JPY", "JP"]);
  console.log("Verified cart, details, wishlist and saved-for-later comparisons, including AliExpress in CAD and a custom store in JPY.");
} finally {
  await browser?.close();
  app.kill();
  agent.close();
}
