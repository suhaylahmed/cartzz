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
const now = new Date().toISOString();
const today = now.slice(0, 10);
const offer = (id, rupees, changes = {}) => ({
  id: id + ":1", store: changes.store ?? id, host: id + ".example", title: "Acme Phone X (Navy, 256 GB)",
  url: `https://${id}.example/p/acme-phone-x`, imageUrl: null, pricePaise: rupees * 100, priceCurrency: "INR",
  mrpPaise: null, stock: "in_stock", delivery: null, deliveryText: null, via: "http", cartStore: false, checkedAt: now,
  condition: "new", variant: "Navy, 256 GB", location: null, offerPricePaise: null, offerText: null,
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
  send({ type: "step", id: "s1", status: "done", kind: "search", label: "Cartfolio found 9 sources", detail: "4 searches" });
  await pause(300);
  // The cheapest sticker price pays ₹999 delivery, so a free-delivery store is the better deal.
  send({ type: "offer", offer: offer("pricey", 76_499, { store: "Pricey Mart", shippingPaise: 99_900, shippingText: "₹999 delivery charge" }) });
  send({ type: "offer", offer: offer("freeship", 76_999, { store: "FreeShip Store", shippingPaise: 0, shippingText: "FREE Delivery",
    delivery: { from: today, to: today }, deliveryText: "Get it today" }) });
  send({ type: "offer", offer: offer("third", 79_999, { store: "Third Shop", seller: "Acme Retail",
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
    items: [{ key: "amazon-test", ...product, pricePaise: 7_999_900, quantity: 1, url: null, delivery: null }],
  }, device)).status(), 200);

  const page = await context.newPage();
  await page.goto(origin);
  await page.getByRole("button", { name: "Open Amazon cart" }).click();
  await page.getByRole("button", { name: "Find better deals for " + product.name }).first().click();
  const panel = page.locator("dialog.live-compare");
  await panel.getByText("Checked at", { exact: false }).or(panel.getByText("Read from each page at", { exact: false })).first().waitFor();
  const cards = panel.locator(".lc-results > li.lc-card");
  await cards.nth(3).waitFor();
  const text = await cards.allInnerTexts();
  // Ranked by total cost: free delivery beats a cheaper sticker price plus delivery; the suspicious price goes last.
  assert.match(text[0], /FreeShip Store/);
  assert.match(text[0], /Cheapest/);
  assert.match(text[0], /Free delivery/);
  assert.match(text[1], /Pricey Mart/);
  // Amounts render inside NumberFlow's shadow DOM, so only the labels are in innerText; the screenshot shows amounts.
  assert.match(text[1], /\+\s*delivery ·\s*total/);
  assert.match(text[2], /Third Shop · Sold by Acme Retail/);
  assert.match(text[2], /4\.4\s*\(12\.4K ratings\)/);
  assert.match(text[3], /Super Cheap Phones/);
  assert.match(text[3], /Unusually low price/);
  assert.doesNotMatch(text[3], /Cheapest/);
  assert.match(await panel.locator(".lc-highlight.cheapest").innerText(), /FreeShip Store/);
  assert.match(await panel.locator(".lc-footnote").innerText(), /Check prices again/);
  if (shots) await page.screenshot({ path: shots + "/deals-panel.png" });
  await panel.getByRole("button", { name: "Top rated" }).click();
  assert.match(await cards.first().innerText(), /Third Shop/);
  await panel.getByRole("button", { name: "Lowest price" }).click();

  await panel.getByRole("button", { name: "Check prices again" }).click();
  for (let n = 0; n < 50 && requests.length < 2; n++) await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(requests.length, 2);
  assert.equal(requests[1].fresh, true, "Check prices again asks the agent for a fresh run");
  assert.equal(requests[0].fresh, undefined);
  // The fresh run isn't a replay, so the footnote no longer offers to check again.
  await page.waitForFunction(() => document.querySelector("dialog.live-compare .lc-results")?.getAttribute("aria-busy") === "false"
    && !document.querySelector("dialog.live-compare .lc-footnote button"));
  console.log("Verified total-cost ranking, delivery charges, the unusually-low flag, and replayed vs fresh checks.");
} finally {
  await browser?.close();
  app.kill();
  agent.close();
}
