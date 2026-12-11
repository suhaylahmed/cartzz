import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const live = process.argv.includes("--live");
if (live) process.loadEnvFile();
const token = live ? process.env.CARTFOLIO_AGENT_TOKEN : randomBytes(32).toString("hex");
assert(token && token.length >= 32, "A configured agent token is required for the live smoke test");
const products = live ? {
  amazon: { name: "EvoFox Katana S Mini Wired Mechanical Keyboard", variant: "Black" },
  flipkart: { name: "Samsung Galaxy S25 Ultra 5G", variant: "Titanium Whitesilver, 256 GB" },
} : {
  amazon: { name: "Acme Phone X", variant: "Silver" },
  flipkart: { name: "Acme Phone Y", variant: "Silver" },
};
const seen = [];
const agent = createServer(async (req, res) => {
  try {
    assert.equal(req.method, "POST");
    assert.equal(req.url, "/compare");
    assert.equal(req.headers.authorization, "Bearer " + token);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks));
    assert.deepEqual(Object.keys(input).sort(), ["name", "store", "url", "variant"]);
    seen.push(input.store);
    const result = input.store === "flipkart" ? { status: "grounded", offers: [], grounded: {
      text: "A web source listed this model at ₹900.\n\nAnother source listed this model at ₹920.", sources: [
        { title: "Example source", url: "https://shop.example/product" },
        { title: "Another source", url: "https://second.example/product" },
      ],
      suggestionsHtml: '<a href="https://www.google.com/search?q=example">Example search</a>',
    } } : { status: "ok", offers: [{
      seller: "Fixture retailer", verification: "Vetted retailer", evidenceUrl: "https://shop.example/about",
      url: "https://shop.example/product", pricePaise: 90000, shippingPaise: null,
      stock: "in_stock", delivery: { from: "2026-11-25", to: "2026-11-25" }, checkedAt: new Date().toISOString(),
    }] };
    if (req.headers.accept === "application/x-ndjson") {
      res.writeHead(200, { "Content-Type": "application/x-ndjson" });
      res.write(JSON.stringify({ type: "progress", message: "Searching the web for the exact variant." }) + "\n");
      await new Promise(resolve => setTimeout(resolve, 400));
      res.write(JSON.stringify({ type: "progress", message: "Checking shop.example for a verified offer.", url: "https://shop.example/product" }) + "\n");
      await new Promise(resolve => setTimeout(resolve, 1200));
      res.end(JSON.stringify({ type: "result", result }) + "\n");
    } else {
      await new Promise(resolve => setTimeout(resolve, 400));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
    }
  } catch {
    res.writeHead(400);
    res.end();
  }
});
if (!live) await new Promise((resolve, reject) => agent.listen(0, "127.0.0.1", resolve).once("error", reject));
const port = Number(process.env.CARTFOLIO_QA_PORT ?? 3097);
const origin = "http://127.0.0.1:" + port;
const serverEnv = { ...process.env, CARTFOLIO_DEMO: "1", CARTFOLIO_FIXTURES: "1", NEXT_TELEMETRY_DISABLED: "1",
  NEXT_PUBLIC_APP_ORIGIN: origin, CARTFOLIO_COMPARE_ENABLED: "1", CARTFOLIO_AGENT_TOKEN: token,
  CARTFOLIO_COMPARE_DAILY_LIMIT: "5", CARTFOLIO_COMPARE_MINUTE_LIMIT: "8",
  CARTFOLIO_AGENT_URL: live ? process.env.CARTFOLIO_AGENT_URL ?? "http://127.0.0.1:8090"
    : "http://127.0.0.1:" + agent.address().port };
delete serverEnv.CARTFOLIO_DEMO_DATA;
delete serverEnv.CARTFOLIO_DEMO_SECRET;
const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
  env: serverEnv, stdio: "inherit", windowsHide: true,
});
const digest = input => createHash("sha256").update(input).digest("hex");
let browser;
try {
  for (let n = 0; n < 40; n++) {
    assert.equal(app.exitCode, null, "Fixture server stopped");
    if (await fetch(origin + "/api/health").then(r => r.ok, () => false)) break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  browser = await chromium.launch({ headless: true });
  const first = await browser.newContext();
  const second = await browser.newContext();
  const api = first.request;
  const post = (endpoint, data, access) => api.post(origin + "/api/" + endpoint, {
    data, headers: { origin: endpoint.startsWith("extension/") ? "chrome-extension://" + "a".repeat(32) : origin,
      ...(access ? { authorization: "Bearer " + access } : {}) },
  });
  const deviceToken = randomBytes(32).toString("hex");
  const code = "A119FDEA";
  assert.equal((await post("auth/sign-in", {})).status(), 200);
  const pair = await post("extension/pair", { tokenDigest: digest(deviceToken), codeDigest: digest(code) });
  assert.equal(pair.status(), 201);
  assert.equal((await post("device/approve", { id: (await pair.json()).id, code })).status(), 200);
  let sequence = 0;
  for (const store of ["amazon", "flipkart"]) {
    const consent = await post("extension/consent", { store, enabled: true }, deviceToken);
    assert.equal(consent.status(), 200);
    const observed = await post("extension/observe", {
      id: randomUUID(), store, sequence: ++sequence, revision: (await consent.json()).revision,
      documentStartedAt: Date.now(), capturedAt: new Date().toISOString(), kind: "snapshot", items: [{
        key: store + "-test", ...products[store], pricePaise: 100000, quantity: 1, url: null, delivery: null,
      }],
    }, deviceToken);
    assert.equal(observed.status(), 200);
  }

  const secondPost = (path, data) => second.request.post(origin + "/api/" + path, { data, headers: { origin } });
  assert.equal((await secondPost("compare", { store: "amazon", itemKey: "amazon-test" })).status(), 401);
  assert.equal((await secondPost("auth/sign-in", {})).status(), 200);
  assert.equal((await secondPost("compare", { store: "amazon", itemKey: "amazon-test" })).status(), 404);
  assert.equal((await api.post(origin + "/api/compare", {
    data: { store: "amazon", itemKey: "amazon-test" }, headers: { origin: "https://other.example" },
  })).status(), 403);
  assert.equal(seen.length, 0);
  const page = await first.newPage();
  await page.goto(origin);
  const compareButton = store => page.getByRole("button", { name: "Find live prices for " + products[store].name });
  const panel = page.getByRole("dialog", { name: "Product prices and estimated delivery" });
  if (live) {
    for (const [store, original] of [["amazon", /amazon\.in|Amazon India/i], ["flipkart", /flipkart/i]]) {
      const responsePromise = page.waitForResponse(response =>
        response.url() === origin + "/api/compare" && response.request().method() === "POST");
      await compareButton(store).click();
      const search = await responsePromise;
      const result = await search.json();
      assert.equal(search.status(), 200, result.error);
      const prices = panel.locator(result.grounded ? ".comparison-web-card" : ".compare-offer-card");
      await prices.first().waitFor();
      assert.match((await prices.allTextContents()).join(" "), /(?:₹|\bINR)\s*\d/);
      assert((result.grounded?.sources ?? result.offers).some(source =>
        !original.test((source.title ?? source.seller) + " " + source.url)));
      if (result.grounded) await panel.getByRole("list", { name: "Price sources" }).waitFor();
      console.log("Verified the live button for " + store + " through Gemini with an INR price and an external source.");
      await page.keyboard.press("Escape");
      await panel.waitFor({ state: "hidden" });
    }
  } else {
    await page.route("**/api/compare", route => route.fulfill({
      status: 429, headers: { "Retry-After": "1" }, json: { error: "Too many attempts." },
    }), { times: 1 });
    await compareButton("amazon").click();
    await panel.getByText("Price search limit reached.", { exact: false }).waitFor();
    await panel.getByRole("button", { name: "Try again" }).click();
    await panel.getByText("Fixture retailer", { exact: true }).waitFor();
    await panel.getByText("Estimated delivery · 25 Nov").waitFor();
    assert.equal(await panel.getByRole("link", { name: "Acme Phone X" }).getAttribute("href"), "https://shop.example/product");
    assert.equal(await panel.getByRole("log").count(), 0);
    if (process.env.CARTFOLIO_COMPARE_QA_DIR) {
      const dir = process.env.CARTFOLIO_COMPARE_QA_DIR;
      await mkdir(dir, { recursive: true });
      await page.screenshot({ path: dir + "/comparison-desktop.png" });
    }
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "List view" }).click();
    await page.getByRole("button", { name: "Find live prices for Acme Phone Y" }).click();
    await panel.getByText("Last seen in cart").waitFor();
    await panel.locator("[aria-busy=false]").waitFor();
    const rail = panel.getByRole("list", { name: "Product prices and estimated delivery" });
    assert.equal(await rail.getByRole("listitem").count(), 3);
    await rail.getByText("Another source listed this model at ₹920.").waitFor({ state: "attached" });
    assert(await rail.evaluate(element => element.scrollWidth > element.clientWidth));
    await panel.getByRole("link", { name: "Example source" }).waitFor();
    await page.frameLocator('iframe[title="Google Search suggestions"]').getByRole("link", { name: "Example search" }).waitFor();
    assert(await panel.evaluate(node => {
      const box = node.getBoundingClientRect();
      return Math.abs(box.left + box.width / 2 - innerWidth / 2) < 2 &&
        Math.abs(box.top + box.height / 2 - innerHeight / 2) < 4;
    }));
    assert(await panel.evaluate(node => node.scrollWidth <= node.clientWidth));
    if (process.env.CARTFOLIO_COMPARE_QA_DIR) {
      await page.screenshot({ path: process.env.CARTFOLIO_COMPARE_QA_DIR + "/comparison-mobile.png" });
    }
    assert.deepEqual(seen, ["amazon", "flipkart"]);
    const compareAmazon = () => post("compare", { store: "amazon", itemKey: "amazon-test" });
    const overlapping = await Promise.all([compareAmazon(), compareAmazon()]);
    assert.deepEqual(overlapping.map(response => response.status()), [200, 200]);
    assert.equal(seen.length, 3, "Overlapping searches for a cart item share one provider request");
    for (let i = 0; i < 2; i++) assert.equal((await compareAmazon()).status(), 200);
    const limited = await compareAmazon();
    assert.equal(limited.status(), 429);
    assert(Number(limited.headers()["retry-after"]) > 0);
    assert.equal(seen.length, 5);
    console.log("Verified both stores, desktop and mobile comparison controls, account isolation, origin checks, retries, and shared searches.");
  }
} finally {
  await browser?.close();
  app.kill();
  if (agent.listening) await new Promise(resolve => agent.close(resolve));
}

