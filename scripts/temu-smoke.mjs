// End-to-end check of Temu in several regions: existing carts, adds from a region's pages, removals and empty carts,
// from the store's page to the dashboard. Every Temu request is served locally by Playwright.
// Temu opens /shopping_cart.html in every country and keeps the region in the session, so each pass changes only what
// the server returns. The Canadian markup is cut down from a live guest cart (December 2026). The other regions reuse
// it with translated labels and are approximations: they were not seen live.
// Run against an isolated pilot server, never the live dashboard, with the same setup as web-stores-smoke.mjs.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { resolve } from "node:path";

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000";
const extension = resolve(process.env.CARTFOLIO_EXTENSION_DIR || "extension-dist/demo");
const english = { all: "Select all", quantity: "Quantity: 1. Click to change quantity", was: "Original price ", add: "Add to cart", empty: "Your shopping cart is empty" };
/** `label` is what screen readers get for a price. Temu leaves the country out of it. */
const regions = [
  { path: "", currency: "USD", label: "$2.66", price: ["$", "2.66"], minor: 266, ...english },
  { path: "/ca", currency: "CAD", label: "$2.66", price: ["CA$", "2.66"], minor: 266, ...english },
  { path: "/ca-fr", currency: "CAD", label: "2,66 $", price: ["2,66", " $CA"], minor: 266, all: "Tout sélectionner", quantity: "Quantité : 1. Cliquez pour modifier la quantité",
    was: "Prix d’origine ", add: "Ajouter au panier", empty: "Votre panier est vide" },
  { path: "/uk", currency: "GBP", label: "£1.94", price: ["£", "1.94"], minor: 194, ...english },
  { path: "/au", currency: "AUD", label: "$4.10", price: ["AU$", "4.10"], minor: 410, ...english },
  { path: "/de", currency: "EUR", label: "1.299,50€", price: ["1.299,50", "€"], minor: 129950, all: "Alle auswählen", quantity: "Menge: 1. Klicken, um die Menge zu ändern",
    was: "Ursprünglicher Preis ", add: "In den Warenkorb", empty: "Dein Warenkorb ist leer" },
  { path: "/pl", currency: "PLN", label: "12,49zł", price: ["12,49", "zł"], minor: 1249, all: "Wybierz wszystko", quantity: "Ilość: 1. Kliknij, aby zmienić",
    was: "Cena pierwotna ", add: "Dodaj do koszyka", empty: "Twój koszyk jest pusty" },
  { path: "/ro", currency: "RON", label: "9,99Lei", price: ["9,99", "Lei"], minor: 999, all: "Selectează tot", quantity: "Cantitate: 1. Click pentru a modifica",
    was: "Preț inițial ", add: "Adaugă în coș", empty: "Coșul tău este gol" },
  { path: "/jp", currency: "JPY", label: "¥398", price: ["¥", "398"], minor: 398, all: "すべて選択", quantity: "数量:1。クリックして変更", was: "元の価格", add: "カートに追加", empty: "カートは空です" },
  { path: "/mu", currency: "MUR", label: "Rs129", price: ["Rs", "129"], minor: 12900, ...english },
  { path: "/kw", currency: "KWD", label: "KD1.250", price: ["KD", "1.250"], minor: 1250, ...english },
  { path: "/sa", currency: "SAR", label: "9.75 ر.س", price: ["9.75", " ر.س"], minor: 975, all: "تحديد الكل", quantity: "الكمية: 1. انقر للتغيير",
    was: "السعر الأصلي ", add: "أضف إلى عربة التسوق", empty: "عربة التسوق فارغة" }
];
const toy = { goods: "606767459175942", sku: "109548241213606", name: "1pc Squishy Watermelon Toy, Soft Fidget Squeeze Toy", option: "Fresh Sweet Watermelon Slices" };
const lamp = { goods: "601099512345678", sku: "17592186044416", name: "LED Desk Lamp with USB Charging Port", option: "2XL" }; // A short option with a digit must not pass for a price.
let region = regions[0];
let lines = [toy];

function cart() {
  const { path, currency, label, price, all, quantity, was, empty, add } = region;
  const photo = '<img src="https://img.kwcdn.com/product/fancy/fixture.jpg" width="90" height="90"';
  const row = line => `<div><div><span role="radio" tabindex="0" aria-checked="true" aria-label="Product Checkbox uncheck"><svg aria-label="" aria-hidden="true" width="20" height="20"></svg></span></div>
    <div role="button" aria-label="Click the product image to go to the product details page.">${photo} alt="${line.name}"></div>
    <div><div><a href="/goods.html?_bg_fs=1&goods_id=${line.goods}&sku_id=${line.sku}&_oak_page_source=501" aria-label="${line.name}, Opens in new tab."><span>${line.name}</span></a>
      <div role="button" aria-label="Remove" data-drop="${line.sku}"><svg aria-label="" width="14" height="14"></svg></div></div>
    <div role="button" aria-label="${line.option}"><span>${line.option}</span><svg aria-hidden="true" width="8" height="8"></svg></div>
    <div><span aria-label="${label}">${price.map(part => `<span>${part}</span>`).join("")}</span><div aria-label="${was}${label.replace(/[\d.,]+/, "777")}"><span>777</span></div><div aria-label="-65% off"><span>-65%</span></div></div>
    <div role="button" tabindex="0" aria-label="${quantity}"><div>Qty</div><input aria-label="1" tabindex="-1" value="1" size="2"><svg aria-hidden="true" width="8" height="8"></svg></div></div></div>`;
  // Suggestions sit in the same region and can carry their own quantity box.
  const suggestion = `<div role="group" aria-label="Items you may want to add"><h2>Items you may want to add</h2><div role="group"><a href="${path}/toast-squishies-g-601100000000001.html">${photo} alt="Toast Squishies"></a>
    <h3>Toast Squishies</h3><span aria-label="${label}">${price.join("")}</span><div role="button" aria-label="${add}">+</div><div role="button" aria-label="1"><input value="1" size="2"></div></div></div>`;
  return `<title>Temu | Shopping Cart</title><script>window.rawData={"store":{"currency":"${currency}","region":"37"}}</script><div role="main"><nav aria-label="Breadcrumb"><a href="/">Home</a></nav>
    <h1 aria-current="page" aria-label="Shopping cart" tabindex="-1">Cart</h1>${lines.length ? `<div role="button">Free shipping</div>
    <div><div><div><span role="radio" tabindex="0" aria-checked="true" aria-label="Deselect all cart items"><svg aria-label="" width="20" height="20"></svg></span></div><span>${all} (${lines.length})</span></div>
      <div role="button" aria-label="Manage or share cart"><svg width="14" height="14"></svg></div></div>${lines.map(row).join("")}` : `<div><p>${empty}</p></div>`}${suggestion}</div>`;
}

async function respond(route) {
  const url = new URL(route.request().url());
  if (url.hostname !== "www.temu.com") return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="90"/>' });
  if (url.searchParams.has("add")) lines = [...lines, lamp];
  if (url.searchParams.has("drop")) lines = lines.filter(line => line.sku !== url.searchParams.get("drop"));
  const body = url.pathname.endsWith("/shopping_cart.html") ? cart()
    : `<h1>${lamp.name}</h1><div role="button" aria-label="${region.add}" data-add>+</div>`;
  return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html lang="${region.path.split("-")[1] ?? "en"}"><meta charset="utf-8"><body><div id="page">${body}</div><script>
    document.addEventListener("click", async event => {
      if (event.target.closest("[data-add]")) await fetch("?add=1");
      const drop = event.target.closest("[data-drop]")?.dataset.drop;
      if (drop) document.querySelector("#page").innerHTML = new DOMParser().parseFromString(await (await fetch("?drop=" + drop)).text(), "text/html").querySelector("#page").innerHTML;
    });</script>` });
}

async function until(read, name, timeout = 25000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const found = await read();
    if (found) return found;
    await new Promise(done => setTimeout(done, 150));
  }
  throw new Error("Timed out waiting for " + name);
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
  await popup.getByRole("switch", { name: "Temu", checked: true, exact: true }).waitFor({ timeout: 20000 });

  const carts = async () => (await (await browser.request.get(origin + "/api/dashboard")).json()).carts;
  const saved = async () => (await carts()).find(entry => entry.store === "temu");
  const listed = (count, step) => until(async () => {
    const { items } = await saved();
    return items.length === count && items.every(item => item.priceCurrency === region.currency) && items;
  }, `${region.path || "/us"} ${step}`);

  for (region of regions) {
    const name = region.path || "/us";
    lines = [toy];
    const shop = await browser.newPage();
    await shop.goto("https://www.temu.com/shopping_cart.html");
    await shop.bringToFront();
    const [first] = await listed(1, "existing cart");
    assert.deepEqual([first.key, first.name, first.variant, first.quantity, first.pricePaise, first.priceCurrency, first.url],
      [toy.goods + ":" + toy.sku, toy.name, toy.option, 1, region.minor, region.currency, `https://www.temu.com/goods.html?goods_id=${toy.goods}&sku_id=${toy.sku}`], name);
    assert.equal(first.imageUrl, "https://img.kwcdn.com/product/fancy/fixture.jpg");
    // The region is in the address of its product pages. The add is read from the cart in a background tab.
    await shop.goto(`https://www.temu.com${region.path}/led-desk-lamp-g-${lamp.goods}.html?refer_page_name=home`);
    await shop.locator("[data-add]").click();
    const added = (await listed(2, "add from a product page")).find(item => item.key === lamp.goods + ":" + lamp.sku);
    assert.deepEqual([added?.name, added?.variant, added?.pricePaise, added?.priceCurrency], [lamp.name, lamp.option, region.minor, region.currency], name + " add");
    await shop.goto(`https://www.temu.com${region.path}/shopping_cart.html`);
    await shop.bringToFront();
    await shop.locator("[data-drop]").first().click();
    await listed(1, "removal");
    await shop.locator("[data-drop]").first().click();
    await until(async () => !(await saved()).items.length, name + " empty cart");
    assert.equal((await saved()).attention, false, name + " empty cart is confirmed");
    assert.deepEqual((await carts()).filter(entry => entry.store.includes("temu")).map(entry => entry.store), ["temu"], "one Temu store");
    await shop.close();
    console.log(`Temu ${name} passed existing cart, add, removals and empty cart in ${region.currency}.`);
  }
} finally {
  await browser.close();
}
