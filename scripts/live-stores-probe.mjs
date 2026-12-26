// Live check of the stores Cartzz added for direct cart reading. It drives the real sites in a visible Chromium
// window with the extension loaded: search, open a product, use the store's own add button on a guest cart, open
// the cart page, then reads what reached the dashboard. Nothing is bought, no account or location is entered, and
// a site that shows bot protection is reported as blocked rather than worked around.
// Run against an isolated pilot server, never the live dashboard:
//   CARTFOLIO_ORIGIN=http://127.0.0.1:3093 CARTFOLIO_EXTENSION_DIR=<dir> node scripts/live-stores-probe.mjs [store ...]
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { storePermissionPatterns } from "../lib/cart.ts";
import { allWebStorefronts, catalogStoreId, webPermissionPatterns } from "../lib/web-stores.ts";
import { build } from "esbuild";

// The extension's own cart reader, bundled for a look at pages where nothing synced.
const readerBundle = (await build({ stdin: { resolveDir: resolve("."), contents: `
  import { cartPageEvidence, heuristicCart } from "./extension/generic/heuristic";
  import { textOf } from "./extension/generic/dom";
  import { quantityIn, unitPriceFrom } from "./extension/generic/recipe";
  globalThis.__cf = { run(fallback) {
    const evidence = cartPageEvidence();
    if (!evidence) return null;
    const result = heuristicCart(fallback, evidence);
    return { reading: result.reading, rows: result.rows.length, confident: result.confident,
      rowInfo: result.rows.slice(0, 3).map(row => ({ text: textOf(row), qty: quantityIn(row), price: unitPriceFrom(row, quantityIn(row) ?? 1, fallback) })) };
  } };`, loader: "ts" }, bundle: true, write: false, format: "iife",
  define: { __APP_ORIGIN__: '""', __DEMO__: "false" } })).outputFiles[0].text;

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3093";
const out = resolve(process.env.CARTFOLIO_PROBE_DIR || "probe-results");
const addLabel = /^(add (\d+ items? )?to (cart|bag|basket|trolley)|add to shopping (cart|bag)|in den einkaufswagen|add$|\+ add|add item)/i;

// Search page and product-link pattern for each store. Queries avoid sizes and colours where possible.
const plans = {
  "web:ajio.com": { search: "https://www.ajio.com/search/?text=water%20bottle", product: /\/p\/\d/ },
  "web:tatacliq.com": { search: "https://www.tatacliq.com/search/?searchCategory=all&text=water%20bottle", product: /\/p-mp\d/ },
  "web:croma.com": { search: "https://www.croma.com/searchB?q=usb%20cable", product: /\/p\/\d/ },
  "web:reliancedigital.in": { search: "https://www.reliancedigital.in/products?q=usb%20cable", product: /\/product\/|\/p\/\d/ },
  "web:jiomart.com": { search: "https://www.jiomart.com/search/water%20bottle", product: /\/p\/[a-z]/ },
  "web:snapdeal.com": { search: "https://www.snapdeal.com/search?keyword=water%20bottle", product: /\/product\// },
  "web:firstcry.com": { search: "https://www.firstcry.com/search?q=sipper", product: /product-detail/ },
  "web:lenskart.com": { search: "https://www.lenskart.com/sunglasses.html", product: /lenskart\.com\/[a-z0-9-]+-\d{4,}\.html/ },
  "web:decathlon.in": { search: "https://www.decathlon.in/search?query=water%20bottle", product: /\/p\/\d/ },
  "web:ikea.com": { search: "https://www.ikea.com/in/en/search/?q=mug", product: /\/in\/en\/p\// },
  "web:ikea.com~us": { search: "https://www.ikea.com/us/en/search/?q=mug", product: /\/us\/en\/p\// },
  "web:ikea.com~ca": { search: "https://www.ikea.com/ca/en/search/?q=lamp", product: /\/ca\/en\/p\// },
  "web:blinkit.com": { search: "https://blinkit.com/s/?q=salt", product: /\/prn\// },
  "web:zepto.com": { search: "https://www.zepto.com/search?query=salt", product: /\/pn\// },
  "web:swiggy.com": { search: "https://www.swiggy.com/instamart/search?query=salt", product: /\/instamart\/item\// },
  "web:bigbasket.com": { search: "https://www.bigbasket.com/ps/?q=salt", product: /\/pd\/\d/ },
  "web:walmart.com": { search: "https://www.walmart.com/search?q=water+bottle", product: /\/ip\// },
  "web:target.com": { search: "https://www.target.com/s?searchTerm=water+bottle", product: /\/p\/.*\/-\/A-\d/ },
  "web:bestbuy.com": { search: "https://www.bestbuy.com/site/searchpage.jsp?st=usb+cable&intl=nosplash", product: /\/product\/.+\/sku\/\d+|\.p\?skuId=/ },
  "web:etsy.com": { search: "https://www.etsy.com/search?q=mug", product: /\/listing\/\d/ },
  "web:aliexpress.com": { search: "https://www.aliexpress.com/w/wholesale-usb-cable.html", product: /\/item\/\d/ },
  "web:shein.com": { search: "https://us.shein.com/pdsearch/water%20bottle/", product: /-p-\d+\.html/ },
  "web:noon.com": { search: "https://www.noon.com/uae-en/search/?q=usb%20cable", product: /\/p\/?(\?|$)/ },
  "web:costco.com": { search: "https://www.costco.com/s?keyword=water+bottle", product: /\.product\.\d+\.html/ },
  "web:ebay.ca": { search: "https://www.ebay.ca/sch/i.html?_nkw=usb+cable&LH_BIN=1", product: /\/itm\/\d{9,}/ },
  ebay: { search: "https://www.ebay.com/sch/i.html?_nkw=usb+cable&LH_BIN=1", product: /\/itm\/\d{9,}/, cart: "https://cart.ebay.com/" },
  "amazon-uk": { search: "https://www.amazon.co.uk/s?k=usb+cable", product: /\/dp\/[A-Z0-9]{10}/, cart: "https://www.amazon.co.uk/gp/cart/view.html" },
  "amazon-de": { search: "https://www.amazon.de/s?k=usb+kabel", product: /\/dp\/[A-Z0-9]{10}/, cart: "https://www.amazon.de/gp/cart/view.html" },
  "amazon-ae": { search: "https://www.amazon.ae/s?k=usb+cable", product: /\/dp\/[A-Z0-9]{10}/, cart: "https://www.amazon.ae/gp/cart/view.html" }
};
const blockedText = /captcha|are you a (human|robot)|verify (that )?you are (a )?human|access denied|pardon our interruption|request (was )?blocked|unusual traffic|press (&|and) hold|bot detection|robot check/i;
const wait = ms => new Promise(done => setTimeout(done, ms));

const only = process.argv.slice(2);
const ids = Object.keys(plans).filter(id => !only.length || only.some(name => id.includes(name)));
await mkdir(out, { recursive: true });
const temp = await mkdtemp(resolve(tmpdir(), "cartfolio-live-"));
const loaded = resolve(temp, "extension");
await cp(process.env.CARTFOLIO_EXTENSION_DIR || "extension-dist/demo", loaded, { recursive: true });
const manifestPath = resolve(loaded, "manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
// The test profile is granted the stores up front; a script cannot answer Chrome's permission prompt.
manifest.host_permissions.push(...ids.flatMap(id => id.startsWith("web:") ? webPermissionPatterns(id) : storePermissionPatterns(id)));
await writeFile(manifestPath, JSON.stringify(manifest));

const browser = await chromium.launchPersistentContext(resolve(temp, "profile"), { channel: "chromium", headless: false,
  viewport: { width: 1366, height: 860 }, args: ["--disable-extensions-except=" + loaded, "--load-extension=" + loaded] });
const results = [];
try {
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent("serviceworker");
  if (process.env.CARTFOLIO_PROBE_DEBUG) worker.on("console", message => console.log("[worker] " + message.text().slice(0, 300)));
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
  const cart = async store => (await (await browser.request.get(origin + "/api/dashboard")).json()).carts.find(entry => entry.store === store);
  const consent = (store, name) => popup.evaluate(([store, name]) =>
    chrome.runtime.sendMessage({ type: "consent", store, enabled: true, name }), [store, name]);

  for (const id of ids) {
    const plan = plans[id];
    const entry = allWebStorefronts.find(item => catalogStoreId(item) === id);
    const result = { store: id, name: entry?.name ?? id, steps: [] };
    const probedAt = new Date().toISOString();
    results.push(result);
    const note = text => { result.steps.push(text); console.log(`[${id}] ${text}`); };
    const shop = await browser.newPage();
    const snap = name => shop.screenshot({ path: resolve(out, id.replace(/[:.]/g, "_") + "-" + name + ".png") }).catch(() => {});
    const blocked = async () => {
      const text = (await shop.locator("body").innerText({ timeout: 5000 }).catch(() => "")).slice(0, 4000);
      const title = await shop.title().catch(() => "");
      return blockedText.test(text + " " + title) ? (title || text.slice(0, 80)).trim() : "";
    };
    const decline = async () => {
      const button = shop.getByRole("button", { name: /^(reject all|reject|decline|only necessary|necessary only|alle ablehnen|ablehnen|continue without accepting)/i }).first();
      if (await button.isVisible().catch(() => false)) await button.click({ timeout: 3000 }).catch(() => {});
    };
    try {
      const consented = await consent(id, result.name);
      if (process.env.CARTFOLIO_PROBE_DEBUG) note("consent: " + JSON.stringify(consented).slice(0, 300));
      const response = await shop.goto(plan.search, { waitUntil: "domcontentloaded", timeout: 45000 });
      await wait(5000);
      await decline();
      note("search page HTTP " + (response?.status() ?? "?") + " – " + (await shop.title()).slice(0, 70));
      await snap("1-search");
      const block = await blocked();
      if (block || (response && response.status() >= 400 && response.status() !== 404)) { result.outcome = "blocked"; note("blocked: " + (block || response.status())); continue; }
      let product = null;
      let links = [];
      for (let attempt = 0; attempt < 4 && !product; attempt++) {
        links = await shop.locator("a[href]").evaluateAll(anchors => anchors.map(anchor => anchor.href)).catch(() => []);
        product = links.find(link => plan.product.test(link) && !/sponsored|\/sspa\/|\/sp\/track|adclick|redirect/i.test(link));
        if (!product) { await shop.mouse.wheel(0, 1400).catch(() => {}); await wait(2500); }
      }
      result.productUrl = product;
      if (!product) {
        result.outcome = "no-product";
        const sample = [...new Set(links.filter(link => /^https?:/.test(link)).map(link => link.split("?")[0]))].slice(20, 32);
        note("no product link found on the search page; sample links: " + sample.join(" "));
        continue;
      }
      await shop.goto(product, { waitUntil: "domcontentloaded", timeout: 45000 });
      await wait(6000);
      await decline();
      note("product " + product.slice(0, 110));
      if (await blocked()) { result.outcome = "blocked"; note("blocked on product page"); await snap("2-product"); continue; }
      // The main add button is the largest one; small icons belong to recommendation tiles.
      const largest = async locator => {
        const areas = await locator.evaluateAll(elements => elements.map(element => {
          const box = element.getBoundingClientRect();
          return element.checkVisibility() ? box.width * box.height : 0;
        }));
        const best = areas.indexOf(Math.max(0, ...areas));
        return best >= 0 && areas[best] > 0 ? locator.nth(best) : null;
      };
      const known = shop.locator("#add-to-cart-button, [data-test=addToCartButton], [data-test=shippingButton], [data-automation-id=atc]");
      const buttons = shop.getByRole("button", { name: addLabel });
      await buttons.filter({ visible: true }).first().waitFor({ timeout: 10000 }).catch(() => {});
      const safely = locator => largest(locator).catch(() => null);
      const control = await safely(known) ?? await safely(buttons)
        ?? await safely(shop.locator("button, [role=button], a, div, span").filter({ hasText: addLabel }).filter({ hasNotText: /wishlist|buy now/i }));
      await snap("2-product");
      if (!control) { result.outcome = "no-add-button"; note("no visible add-to-cart control"); continue; }
      note("clicking " + (await control.evaluate(element => element.outerHTML.slice(0, 140)).catch(() => "?")));
      await control.click({ timeout: 8000 }).catch(error => note("click failed: " + error.message.split("\n")[0]));
      const started = Date.now();
      let early = null;
      while (Date.now() - started < 12000 && !early) {
        const current = await cart(id);
        if (current?.items.length) early = current;
        else await wait(700);
      }
      await snap("3-after-add");
      if (early) note(`synced after the add in ${((Date.now() - started) / 1000).toFixed(1)} s without opening the cart`);
      const cartPage = plan.cart ?? entry?.cart;
      await shop.goto(cartPage, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(error => note("cart page: " + error.message.split("\n")[0]));
      await wait(4000);
      await decline();
      if (await blocked()) note("cart page shows bot protection");
      let synced = early;
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        const current = await cart(id);
        if (current?.items.length) { synced = current; break; }
        if (current?.attention) { result.attention = true; }
        await wait(1000);
      }
      await snap("4-cart");
      await writeFile(resolve(out, id.replace(/[:.]/g, "_") + "-cart.html"), await shop.content().catch(() => ""));
      if (!(await cart(id))?.items.length && id.startsWith("web:")) {
        // Show what Cartzz's own cart reader sees on this page.
        await shop.addScriptTag({ content: readerBundle }).catch(() => {});
        result.reader = await shop.evaluate(currency => globalThis.__cf?.run(currency), entry?.currency ?? "INR").catch(error => ({ error: error.message }));
        note("reader on this page: " + JSON.stringify({ reading: result.reader?.reading, rows: result.reader?.rows, rowInfo: result.reader?.rowInfo?.map(row => ({ text: row.text?.slice(0, 120), qty: row.qty, price: row.price })) }).slice(0, 700));
      }
      if (process.env.CARTFOLIO_PROBE_DEBUG) {
        note("registered: " + JSON.stringify(await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts()
          .then(scripts => scripts.map(script => script.id + " " + script.matches.join(" "))))));
        note("cart entry: " + JSON.stringify(await cart(id)));
      }
      const visible = (await shop.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 300);
      result.cartPageText = visible;
      if (synced?.items.length) {
        result.outcome = "synced";
        result.items = synced.items.map(item => ({ name: item.name, variant: item.variant, quantity: item.quantity,
          price: item.pricePaise, currency: item.priceCurrency ?? "INR", image: !!item.imageUrl, url: !!item.url }));
        note("dashboard: " + JSON.stringify(result.items));
        // The probe only adds, so a removal in the history means a half-loaded cart was recorded.
        const past = await (await browser.request.get(origin + "/api/history?store=" + encodeURIComponent(id))).json();
        const changes = (past.entries ?? []).filter(change => change.observedAt >= probedAt);
        note("history: " + (changes.map(change => change.kind + " " + change.item.name.slice(0, 40)).join("; ") || "none"));
      } else {
        const current = await cart(id);
        result.outcome = current?.attention ? "attention" : current?.baseline ? "empty-read" : "nothing";
        note("dashboard has no items (" + result.outcome + "); cart page reads: " + visible.slice(0, 140));
      }
    } catch (error) {
      result.outcome = result.outcome ?? "error";
      note("error: " + error.message.split("\n")[0]);
    } finally {
      await shop.close().catch(() => {});
      await writeFile(resolve(out, "results.json"), JSON.stringify(results, null, 2));
    }
  }
} finally {
  await browser.close();
  await rm(temp, { recursive: true, force: true }).catch(() => {});
}
console.log("\nSUMMARY");
for (const result of results) console.log(result.outcome.padEnd(14), result.name);
