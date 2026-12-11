import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";

const origin = new URL(process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3093").origin;
assert.match(origin, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/);
const retailer = "https://www.flipkart.com";
const myntra = "https://www.myntra.com";
const myntraShirtPath = "/Tshirts/Cartfolio+Test/Test-Shirt/123456/buy";
const source = process.env.CARTFOLIO_EXTENSION_DIR;
assert(source, "Set CARTFOLIO_EXTENSION_DIR to the extension built for the isolated loopback server.");
const loaded = await mkdtemp(resolve(tmpdir(), "cartfolio-flipkart-"));
let browser;
const skus = { blue: "CFBLUE0001", gold: "CFGOLD0001", silver: "CFSILVER01", black: "CFBLACK001" };
const photo = "https://rukminim2.flixcart.com/image/128/128/controlled-product.jpeg";
const largePhoto = photo.replace("/128/128/", "/832/832/");
const shirtPhoto = "https://assets.myntassets.com/assets/images/test-shirt.jpg";
const href = "/test-phone/p/itmcontrolled";

function shopPage(path, desktop, quiet, noLink, lag, quickAdd, sticky, badgeOnly, newIcon, readerDelay, priceCase) {
  const cart = path === "/viewcart";
  const product = path === href;
  const controls = sticky ? '<div style="position:sticky;bottom:0;display:flex;gap:6px">' +
    '<div data-add="black" style="width:44px;height:44px;display:grid;place-items:center"><div>' +
    '<svg width="24" height="24" viewBox="0 0 24 24"><g clip-path="url(#AddToCart_a)">' +
    '<path d="M18 4v6m-3-3h6" stroke="black"/></g><defs><clipPath id="AddToCart_a">' +
    '<rect x="14" y="3" width="8" height="8"/></clipPath></defs></svg></div></div>' +
    '<button><span><svg width="16" height="16"><circle cx="8" cy="8" r="4"/></svg></span><span>Buy with EMI</span></button>' +
    '<button>Buy now</button></div>'
    : quickAdd ? '<section><h2>Test phones</h2>' +
    '<div role="button" tabindex="0" title="Add Test silver phone to cart" style="width:40px;height:40px" data-add="silver">' +
    '<svg width="20" height="20" aria-hidden="true"><path d="M1 10h18m-9-9v18" stroke="black"/></svg></div>' +
    '<button data-add="blue">Add to cart</button><button data-add="noop">Add</button></section>'
    : product ? '<div class="grid-formation"><div data-add="gold">Add to cart</div></div>'
    : Object.entries(skus).filter(([variant]) => variant === "blue" || variant === "gold").map(([variant, pid]) => '<article data-testid="product-card" data-pid="' + pid +
      '"><a href="' + href + '?pid=' + pid + '">Test phone</a><button data-add="' + variant + '">Add to cart</button></article>').join("");
  return `<!doctype html><html lang="en-IN"><head><meta charset="utf-8"></head><body>
    ${badgeOnly ? '<nav><a href="' + retailer + '/viewcart?marketplace=FLIPKART" aria-label="Cart"></a></nav>' : ""}
    ${cart
    ? (desktop ? '<div id="container"></div>' : '<main data-testid="cart"></main>') +
      '<button id="busy">Toggle loading</button><button id="unfamiliar">Hide cart markup</button>'
    : controls + '<button id="fail" data-add="failure">Add to cart</button><div id="result"></div>'}
    <script>
      const skus = ${JSON.stringify(skus)}, href = ${JSON.stringify(href)}, photo = ${JSON.stringify(photo)};
      const items = JSON.parse(localStorage.getItem("items") || "{}");
      const root = document.querySelector("main, #container");
      const badge = document.querySelector("nav a");
      function updateBadge() {
        if (!badge) return;
        const units = Object.values(items).reduce((a, b) => a + b, 0);
        badge.textContent = "Cart";
        badge.setAttribute("aria-label", "Cart, " + units + " items");
      }
      function saveCart() { localStorage.setItem("items", JSON.stringify(items)); updateBadge(); }
      if (${JSON.stringify(newIcon)}) {
        document.querySelector("#AddToCart_a").id = "UnknownCartIcon";
        document.querySelector("[clip-path]").setAttribute("clip-path", "url(#UnknownCartIcon)");
      }
      updateBadge();
      const desktop = ${JSON.stringify(desktop)};
      const quiet = ${JSON.stringify(quiet)};
      const noLink = ${JSON.stringify(noLink)};
      const lag = ${JSON.stringify(lag)};
      const priceCase = ${JSON.stringify(priceCase)};
      function prices(id) {
        if (priceCase === "previous") return '<span>₹69</span>';
        if (priceCase === "competing" && (id === "blue" || id === "silver")) {
          return '<span>₹69</span><div><span>77%</span><span style="text-decoration:line-through">699</span><span>₹160</span></div>';
        }
        if (priceCase === "offers") {
          return '<div><span>Buy at</span> <strong>₹69</strong></div><span>₹160</span>' +
            '<div><span>+</span><span>₹9</span> <span>Protect Promise Fee</span></div>';
        }
        if (priceCase === "ambiguous") return '<span>77%</span><span>₹69</span><span>₹160</span>';
        return '<del><span>₹16,999</span></del><span>₹14,999</span>';
      }
      function fields(id) {
        return '<a href="' + href + '?pid=' + skus[id] + '&ref=unneeded">Test phone</a>' +
          '<span data-testid="item-variant">' + (id === "blue" ? "Soft blue" : "Gold") + ' / 128 GB</span>' +
          '<input aria-label="Quantity" value="' + items[id] + '">' +
          '<span data-testid="item-unit-price">₹14,999</span>' +
          '<span data-testid="item-delivery">' + (id === "blue" ? "Delivery in 3–5 days" : "Delivery by tomorrow") + '</span>' +
          '<img width="35" height="35" src="' + photo + '?q=70">';
      }
      function render() {
        const rows = Object.keys(items);
        root.dataset.cartLineCount = rows.length;
        if (desktop) {
          root.innerHTML = rows.length ? rows.map(id => '<div>' +
            (noLink ? '<span>Qty: ' + items[id] + '</span><div>Test ' + id + ' phone</div><div>Test ' + id + ' phone, 128 GB</div>' :
              '<a href="' + href + '?pid=' + skus[id] + '">Test phone</a><span>Qty: ' + items[id] + '</span>') +
            '<div>Color: ' + id + '</div>' + prices(id) +
            (noLink ? '<div><span>EXPRESS</span><span>Delivery by today</span></div><div>Delivery in 2 days</div>' :
              '<div><span>Delivery by</span><span>Tomorrow</span></div>') +
            '<div style="width:35px;height:35px;background-image:url(' + photo + ')"></div>' +
            '<div><span>Save for later</span><button data-remove="' + id + '">Remove</button></div></div>').join("") +
            '<button>Place Order</button>' : '<div>Your cart is empty!</div><div>Continue Shopping</div>';
          return;
        }
        root.innerHTML = rows.map(id => '<article data-testid="cart-item">' + fields(id) +
          '<button data-change="' + id + '" aria-label="Increase quantity">+</button>' +
          '<button data-remove="' + id + '">Remove</button></article>').join("") ||
          '<p data-testid="empty-cart">Your cart is empty</p>';
      }
      if (root) {
        render();
        const delay = ${JSON.stringify(readerDelay)};
        if (delay) {
          root.style.visibility = "hidden";
          setTimeout(() => { root.style.visibility = "visible"; }, delay);
        }
      }
      document.addEventListener("click", event => {
        const { add, change, remove } = event.target.closest("[data-add], [data-change], [data-remove]")?.dataset || {};
        if (event.target.id === "busy") root.setAttribute("aria-busy", root.getAttribute("aria-busy") !== "true");
        if (event.target.id === "unfamiliar") root.replaceChildren();
        if (add === "failure") {
          document.querySelector("#result").innerHTML = '<p role="alert">Could not be added to cart</p>';
          return;
        }
        if (add === "noop") return;
        if (add || change) items[add || change] = (items[add || change] || 0) + 1;
        else if (remove) delete items[remove];
        else return;
        if (lag && add) setTimeout(saveCart, lag);
        else saveCart();
        if (root) render();
        else if (!quiet) document.querySelector("#result").innerHTML = '<section data-testid="add-to-cart-success" data-pid="' +
          skus[add] + '"><p>Added to cart</p>' + fields(add) + '</section>';
      });
    </script></body></html>`;
}

// Prices and counts are drawn by number-flow in a shadow root, so read its value instead of the page text.
const showsNumber = (container, text) => container.locator("number-flow-react").evaluateAll((elements, text) =>
  elements.some(element => (element._data?.valueAsString ?? element.textContent) === text), text);
// True when some element in the container reads exactly `text`, with number-flow values filled in.
const showsText = (container, text) => container.first().evaluate((root, text) => {
  const read = node => node.nodeType === Node.TEXT_NODE ? node.data
    : node.localName === "number-flow-react" ? node._data?.valueAsString ?? ""
    : [...node.childNodes].map(read).join("");
  const tidy = value => value.replace(/\s+/g, " ").trim();
  return [root, ...root.querySelectorAll("*")].some(element => element.localName !== "number-flow-react" && tidy(read(element)) === text);
}, text).catch(() => false);
const waitText = (container, text, label = text) => until(() => showsText(container, text), label);

async function until(check, label) {
  for (let attempt = 0; attempt < 70; attempt++) {
    const result = await check();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("Timed out waiting for " + label);
}

function myntraPage(path) {
  const isBag = path === "/checkout/cart";
  return `<!doctype html><meta charset="utf-8"><body>${isBag
    ? '<div id="mountRoot"><div id="appContent"></div></div><button id="loading">Toggle loading</button><button id="unknown">Hide quantity</button>'
    : '<h1 class="pdp-title">Cartfolio</h1><h2 class="pdp-name">Test shirt</h2><span class="pdp-price"><strong>₹799</strong></span>' +
      '<a class="desktop-cart" href="/checkout/cart"><span class="desktop-badge"></span> Bag</a>' +
      (path.endsWith("/buy") ? '<button class="size-buttons-size-button-selected"><span class="size-buttons-unified-size">L</span></button>' : "") +
      '<button class="pdp-add-to-wishlist" aria-pressed="false">Wishlist</button>' +
      '<div role="dialog" aria-label="Add to bag: choose size">' +
      '<button data-size="M">M</button><button data-size="XL" disabled>XL</button></div>' +
      '<button data-size="UK 8">Size UK 8</button><div id="add" role="button" class="pdp-add-to-bag">Add to Bag</div><p role="alert"></p>'}
    <script>
      const root = document.querySelector("#appContent");
      const items = JSON.parse(localStorage.getItem("bag") || "{}");
      const photo = ${JSON.stringify(shirtPhoto)};
      const productLink = ${JSON.stringify(myntraShirtPath)};
      const onProduct = location.pathname === productLink;
      const badge = document.querySelector(".desktop-badge");
      function showBagCount() { if (badge) badge.textContent = Object.values(items).reduce((a, b) => a + b, 0); }
      function save() { localStorage.setItem("bag", JSON.stringify(items)); showBagCount(); }
      showBagCount();
      function render() {
        const rows = Object.entries(items).map(([size, qty]) =>
          '<article class="itemContainer-base-item"><span class="itemContainer-base-brand">Cartfolio</span>' +
          '<a class="itemContainer-base-itemLink" href="' + productLink + '?mini=true&amp;skuId=789&amp;sellerPartnerId=42">Test shirt</a>' +
          '<div data-testid="cart-item-size" class="itemComponentsRevamp-base-size"><span data-testid="cart-item-size-value">Size: ' + size + '</span></div>' +
          '<div data-testid="cart-item-qty" class="itemComponentsRevamp-base-quantity"><span data-testid="cart-item-qty-value">Qty: ' + qty + '</span></div>' +
          '<div class="itemContainer-base-price"><div class="itemComponentsRevamp-base-price"><div><span>₹</span>' + (799 * qty) +
          '</div></div><div class="itemContainer-base-discountBlock"><s class="itemComponentsRevamp-base-price">₹999</s></div></div>' +
          '<div class="itemComponentsRevamp-base-deliveryDateContainer"><span>Delivery by</span><span> tomorrow</span></div>' +
          '<div style="background-image:url(' + photo + ');height:30px;width:30px"></div>' +
          '<button data-minus="' + size + '">Remove ' + size + '</button></article>').join("");
        const soldOut = localStorage.getItem("sold-out") ? '<article class="itemContainer-base-item itemContainer-base-disabledItem">' +
          '<a class="itemContainer-base-itemLink" href="/shirts/cartfolio/sold-out-shirt/654321/buy">Sold-out shirt</a>' +
          '<div class="itemComponents-base-oosMessage">Item out of stock</div></article>' : '';
        const wishlist = '<aside data-testid="wishlist"><article class="itemContainer-base-item">Wishlist shirt</article></aside>';
        root.innerHTML = rows || soldOut
          ? '<div class="desktop-base-cartLayout"><div class="itemBlock-base-leftBlock">' + rows + soldOut + wishlist + '</div></div>'
          : '<div class="desktop-base-emptyCart"><div class="emptyCart-base-mainContainer"><div class="emptyCart-base-emptyText">Hey, it feels so light!</div>' +
            '<div class="emptyCart-base-emptyDesc">There is nothing in your bag. Let’s add some items.</div></div>' + wishlist + '</div>';
      }
      if (root) requestAnimationFrame(render);
      document.addEventListener("click", event => {
        const node = event.target;
        const { minus } = node.dataset;
        if (node.matches(".pdp-add-to-wishlist") && !node.hasAttribute("data-fail")) {
          setTimeout(() => {
            const saved = node.getAttribute("aria-pressed") !== "true";
            node.setAttribute("aria-pressed", String(saved));
            node.textContent = saved ? "Wishlisted" : "Wishlist";
          }, 500);
        }
        const size = node.dataset.size || (onProduct && node.id === "add" ? "L" : null);
        if (node.id === "loading") {
          const bag = root.querySelector(".desktop-base-cartLayout");
          bag.setAttribute("aria-busy", bag.getAttribute("aria-busy") !== "true");
        }
        if (node.id === "unknown") root.querySelector('[data-testid="cart-item-qty"]').remove();
        if (node.id === "add" && !size) document.querySelector("[role=alert]").textContent = "Please select a size";
        if (size) {
          items[size] = (items[size] || 0) + 1;
          setTimeout(() => {
            if (!onProduct) localStorage.setItem("sold-out", "true");
            save();
            if (onProduct) {
              node.classList.add("pdp-goToCart");
              node.textContent = "Go to Bag";
            }
          }, onProduct ? 4250 : 2350);
        }
        if (minus) { delete items[minus]; save(); render(); }
      });
    </script></body>`;
}

try {
  await cp(source, loaded, { recursive: true });
  const manifestPath = resolve(loaded, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  assert(manifest.optional_host_permissions?.includes("https://www.amazon.in/*"), "Use a loopback pilot build with real adapters.");
  assert(["https://www.myntra.com/*", "https://myntra.com/*"].every(host => manifest.optional_host_permissions.includes(host)),
    "The normal pilot must let the shopper grant Myntra access.");
  // Only the disposable test profile receives this grant. Routes below intercept all retailer and CDN traffic.
  manifest.host_permissions.push(retailer + "/*", "https://flipkart.com/*", myntra + "/*", "https://myntra.com/*");
  delete manifest.optional_host_permissions;
  await writeFile(manifestPath, JSON.stringify(manifest));
  browser = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true, viewport: { width: 1800, height: 930 },
    args: ["--disable-extensions-except=" + loaded, "--load-extension=" + loaded]
  });
  let textOnlyReader = false;
  let readerVisits = 0;
  let readerDelay = 0;
  let readerPriceCase;
  let blockMyntraBag = false;
  await browser.route("https://**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === myntra) {
      if (blockMyntraBag && url.pathname === "/checkout/cart") {
        return route.fulfill({ status: 503, contentType: "text/html", body: "Bag unavailable" });
      }
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: myntraPage(url.pathname) });
    }
    if (url.origin === retailer) {
      const reader = url.pathname === "/viewcart" && url.searchParams.has("marketplace");
      if (reader) readerVisits++;
      const textOnly = reader && textOnlyReader;
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: shopPage(url.pathname,
        textOnly || url.searchParams.has("desktop"), url.searchParams.has("quiet"),
        textOnly || url.searchParams.has("no-link"), Number(url.searchParams.get("lag")), url.searchParams.has("quick-add"),
        url.searchParams.has("sticky"), url.searchParams.has("badge-only"), url.searchParams.has("new-icon"),
        reader ? readerDelay : 0, reader ? readerPriceCase : url.searchParams.get("price-case")) });
    }
    if ([photo, largePhoto, shirtPhoto].includes(url.origin + url.pathname)) return route.fulfill({ contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect x="9" y="2" width="22" height="36" rx="4" fill="#164fab"/></svg>' });
    return route.abort();
  });
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent("serviceworker");
  const web = browser.pages()[0] ?? await browser.newPage();
  assert.equal((await browser.request.get(origin + "/api/health")).status(), 200, "Start the isolated local server.");
  await web.goto(origin);
  await web.getByRole("button", { name: "Open local dashboard" }).click();
  await web.getByRole("heading", { name: "Shopping carts" }).waitFor();

  const popup = await browser.newPage();
  await popup.goto(worker.url().replace(/\/worker\.js$/, "/popup.html"));
  await popup.getByRole("button", { name: "Pair Chrome", exact: true }).click();
  const code = popup.locator("#code").filter({ hasText: /^[A-F0-9]{8}$/ });
  await code.waitFor();
  const pairPage = browser.waitForEvent("page");
  await popup.getByRole("button", { name: "Open pairing page" }).click();
  const pair = await pairPage;
  const pairingCode = await code.getAttribute("data-code");
  assert.match(pairingCode, /^[A-F0-9]{8}$/);
  const pairButton = pair.getByRole("button", { name: "Pair Chrome", exact: true });
  const pairInput = pair.getByLabel("Pairing code");
  await until(async () => {
    if (await pairButton.isEnabled()) return true;
    await pairInput.fill("");
    await pairInput.fill(pairingCode);
    return pairButton.isEnabled();
  }, "pairing page ready");
  await pairButton.click();
  await pair.getByRole("heading", { name: "Chrome is paired." }).waitFor();
  await popup.getByRole("switch", { name: "Flipkart", checked: false }).click();
  await popup.getByRole("switch", { name: "Flipkart", checked: true }).waitFor();

  const readCart = async (name = "flipkart") => (await (await browser.request.get(origin + "/api/dashboard")).json()).carts
    .find(cart => cart.store === name);
  const readHistory = async () => (await (await browser.request.get(origin + "/api/history?store=flipkart")).json()).entries;
  const shop = await browser.newPage();
  await shop.bringToFront();
  await shop.goto(retailer + "/search?q=controlled");
  await shop.locator("[data-add=blue]").click();
  const blue = await until(async () => (await readCart()).items.find(item => item.key === skus.blue), "search add without opening cart");
  assert.equal(blue.pricePaise, 1499900);
  assert.equal(blue.imageUrl, photo);
  assert.equal(blue.url, retailer + href + "?pid=" + skus.blue);
  assert.equal(blue.variant, "Soft blue / 128 GB");
  assert(blue.delivery.from < blue.delivery.to);
  await shop.locator("[data-add=blue]").click();
  await until(async () => (await readCart()).items[0]?.quantity === 2, "repeat add before baseline");
  await shop.goto(retailer + href + "?pid=" + skus.gold);
  await shop.locator("[data-add=gold]").click();
  const gold = await until(async () => (await readCart()).items.find(item => item.key === skus.gold), "product add and second variant");
  assert.equal(gold.delivery.from, gold.delivery.to);
  await shop.locator("#fail").click();
  await shop.getByRole("alert").waitFor();
  await new Promise(resolve => setTimeout(resolve, 700));
  assert.equal((await readHistory()).length, 3);

  await web.bringToFront();
  await web.reload();
  const nav = web.getByRole("navigation", { name: "Retailers", exact: true });
  await nav.getByRole("button", { name: "Flipkart", exact: true }).waitFor();
  assert.equal(await nav.getByRole("button", { name: "Amazon", exact: true }).count(), 0);
  // The app shell paints the retailer gradient on the column beside the sidebar.
  await nav.getByRole("button", { name: "Flipkart", exact: true }).click();
  await web.waitForFunction(() => document.querySelector(".workspace").getAnimations().some(animation => animation.playState === "running"));
  await web.waitForFunction(() => getComputedStyle(document.querySelector(".app-column")).backgroundImage.includes("255, 235, 153"));
  assert(await web.locator(".app-column").evaluate(node => {
    const content = node.querySelector("main").getBoundingClientRect();
    return node.getBoundingClientRect().right === innerWidth && content.right < innerWidth
      && getComputedStyle(node.querySelector("main")).backgroundImage === "none";
  }), "The gradient should span beyond the centered content on wide screens.");
  await web.getByRole("link", { name: "Open cart", exact: true }).waitFor();
  const qa = process.env.CARTFOLIO_QA_DIR;
  if (qa) {
    await mkdir(qa, { recursive: true });
    await web.screenshot({ path: resolve(qa, "flipkart-wide.png"), animations: "disabled" });
  }
  await web.emulateMedia({ reducedMotion: "reduce" });
  await web.setViewportSize({ width: 390, height: 844 });
  await web.getByRole("button", { name: "All carts", exact: true }).click();
  await nav.getByRole("button", { name: "Flipkart", exact: true }).click();
  assert.equal(await web.locator(".workspace").evaluate(node => node.getAnimations().length), 0);
  assert(await web.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  assert(await web.locator("main").evaluate(node =>
    node.getBoundingClientRect().width === innerWidth && getComputedStyle(node).backgroundImage.includes("255, 235, 153")));

  await shop.bringToFront();
  await shop.goto(retailer + "/viewcart");
  await until(async () => (await readCart()).baseline, "first complete cart");
  assert.equal((await readHistory()).length, 3);
  await shop.getByRole("button", { name: "Increase quantity" }).first().click();
  await until(async () => (await readCart()).items.some(item => item.key === skus.blue && item.quantity === 3), "cart quantity change");
  await shop.getByRole("button", { name: "Remove" }).last().click();
  await until(async () => (await readCart()).items.length === 1, "cart removal");
  await shop.goto(retailer + "/viewcart?desktop");
  await until(async () => (await readCart()).items[0]?.variant === "Color: blue", "desktop cart row without test IDs");
  assert.equal((await readCart()).items[0].quantity, 3);
  await shop.getByRole("button", { name: "Toggle loading" }).click();
  await until(async () => (await readCart()).attention, "loading preserves last snapshot");
  assert.equal((await readCart()).items.length, 1);
  await shop.getByRole("button", { name: "Toggle loading" }).click();
  await until(async () => !(await readCart()).attention, "complete snapshot clears refresh flag");
  await shop.getByRole("button", { name: "Hide cart markup" }).click();
  await until(async () => (await readCart()).attention, "unfamiliar cart preserves last snapshot");
  assert.equal((await readCart()).items.length, 1);
  await shop.reload();
  await shop.getByRole("button", { name: "Remove" }).click();
  await until(async () => (await readCart()).items.length === 0 && !(await readCart()).attention, "confirmed empty cart");
  assert.deepEqual((await readHistory()).map(entry => entry.kind), ["removed", "removed", "quantity", "added", "quantity", "added"]);
  await shop.goto(retailer + "/search?q=controlled&quiet");
  await shop.locator("[data-add=blue]").click();
  await until(async () => (await readCart()).items.some(item => item.key === skus.blue && item.quantity === 1),
    "background cart refresh for a quick add without a confirmation");
  assert.equal(new URL(shop.url()).pathname, "/search");
  assert.equal(await shop.locator("#result").textContent(), "");
  assert.equal((await readHistory()).filter(entry => entry.kind === "added").length, 3);
  await shop.goto(retailer + "/viewcart?desktop&no-link");
  const unlinked = await until(async () => (await readCart()).items.find(item => item.name === "Test blue phone, 128 GB"),
    "cart row with a text-only product name");
  assert.equal(unlinked.quantity, 1);
  assert.equal(unlinked.pricePaise, 1499900);
  assert.equal(unlinked.imageUrl, photo);
  assert.equal(unlinked.url, null);
  assert(unlinked.delivery && unlinked.delivery.from < blue.delivery.from);
  const historyBeforePriceChange = await readHistory();
  for (const [priceCase, expected] of [["previous", 6900], ["competing", 16000], ["ambiguous", null], ["offers", 16000]]) {
    await shop.goto(retailer + "/viewcart?desktop&no-link&price-case=" + priceCase);
    await until(async () => (await readCart()).items.some(item => item.key === unlinked.key && item.pricePaise === expected),
      "Flipkart cart price with " + priceCase + " amounts");
  }
  assert.deepEqual(await readHistory(), historyBeforePriceChange, "A price correction must not create an add or removal.");
  textOnlyReader = true;
  await web.bringToFront();
  await nav.getByRole("button", { name: "Flipkart", exact: true }).click();
  await until(() => showsNumber(web.getByRole("list", { name: "Flipkart cart items" }), "₹160.00"), "Flipkart unit price on the dashboard");
  await shop.bringToFront();
  await shop.goto(retailer + href + "?quiet&lag=2400");
  const visitsBeforeAdd = readerVisits;
  await shop.locator("[data-add=gold]").click();
  await until(async () => (await readCart()).items.some(item => item.name === "Test gold phone, 128 GB"),
    "add from a product page without an ID populates the cart with no cart navigation");
  await web.bringToFront();
  await web.getByRole("heading", { name: "Test gold phone, 128 GB", exact: true }).waitFor({ timeout: 19000 });
  assert.equal(new URL(shop.url()).pathname, href);
  assert.equal(await shop.locator("#result").textContent(), "");
  assert(readerVisits >= visitsBeforeAdd + 2, "Retry the background reader if the first snapshot predates the change.");
  assert.equal((await readCart()).items.length, 2);
  await shop.bringToFront();
  await shop.goto(retailer + "/search?q=controlled&quiet");
  await shop.locator("[data-add=blue]").click();
  await until(async () => (await readCart()).items.some(item => item.key === unlinked.key && item.quantity === 2),
    "background cart row with a text-only identity after an add with a product ID");
  assert.equal(new URL(shop.url()).pathname, "/search");
  assert.equal((await readHistory()).filter(entry => entry.kind === "added" && entry.item.name === "Test gold phone, 128 GB").length, 1);
  readerPriceCase = "competing";
  await shop.goto(retailer + "/search?q=controlled&quick-add&quiet&lag=2400");
  const beforeQuickAdd = await readHistory();
  await shop.locator("[data-add=silver] svg").click();
  const silver = await until(async () => (await readCart()).items.find(item => item.name === "Test silver phone, 128 GB"),
    "icon quick add on a listing without a product link or a toast");
  assert.equal(silver.quantity, 1);
  assert.equal(silver.pricePaise, 16000);
  assert.equal(silver.imageUrl, photo);
  assert(silver.delivery);
  readerPriceCase = undefined;
  console.log("Verified the saved price changes from ₹69 to ₹160, ambiguous amounts remain unknown, and background adds use the selling price.");
  await shop.goto(retailer + "/search?q=controlled&quick-add&quiet&lag=4900");
  await shop.locator("[data-add=blue]").click();
  await web.bringToFront();
  await until(async () => (await readCart()).items.some(item => item.key === unlinked.key && item.quantity === 3),
    "delayed text quick add on a listing without a product link or a toast after switching tabs");
  await web.getByRole("heading", { name: "Test silver phone, 128 GB", exact: true }).waitFor({ timeout: 19000 });
  await waitText(web.getByRole("heading", { name: "Test blue phone, 128 GB", exact: true }).locator(".."), "Qty 3");
  assert.equal(new URL(shop.url()).pathname, "/search");
  assert.equal(await shop.locator("#result").textContent(), "");
  assert.equal((await readHistory()).length, beforeQuickAdd.length + 2);
  assert.equal((await readHistory()).filter(entry => entry.kind === "added" && entry.item.key === silver.key).length, 1);
  await shop.bringToFront();
  const visitsBeforeUnrelatedClick = readerVisits;
  await shop.locator("[data-add=noop]").click();
  await new Promise(resolve => setTimeout(resolve, 4500));
  assert.equal(readerVisits, visitsBeforeUnrelatedClick, "An unrelated Add button must not trigger a cart read.");
  assert.equal((await readHistory()).length, beforeQuickAdd.length + 2);

  await shop.goto(retailer + href + "?sticky&new-icon&quiet&lag=2400");
  const visitsBeforePurchaseButtons = readerVisits;
  await shop.getByRole("button", { name: "Buy with EMI" }).locator("svg").click();
  await shop.getByRole("button", { name: "Buy now" }).click();
  await new Promise(resolve => setTimeout(resolve, 2100));
  assert.equal(readerVisits, visitsBeforePurchaseButtons, "The other sticky-bar buttons must not trigger a cart read.");
  await shop.locator("[data-add=black] svg").click();
  const black = await until(async () => (await readCart()).items.find(item => item.name === "Test black phone, 128 GB"),
    "Flipkart sticky cart icon without a text label");
  assert.equal(black.quantity, 1);
  await shop.locator("[data-add=black]").click({ position: { x: 4, y: 4 } });
  await until(async () => (await readCart()).items.some(item => item.key === black.key && item.quantity === 2),
    "clicking the padding around Flipkart's sticky cart icon");
  await web.bringToFront();
  await waitText(web.getByRole("heading", { name: black.name, exact: true }).locator(".."), "Qty 2");
  assert.equal(new URL(shop.url()).pathname, href);
  assert.equal((await readHistory()).filter(entry => entry.kind === "added" && entry.item.key === black.key).length, 1);
  console.log("Verified Flipkart listing adds, the unlabeled sticky cart icon and its padding, delayed updates, live dashboard refresh, and history.");

  await popup.bringToFront();
  await popup.getByRole("switch", { name: "Myntra", checked: false }).click();
  await popup.getByRole("switch", { name: "Myntra", checked: true }).waitFor();
  await shop.bringToFront();
  await shop.goto(myntra + "/checkout/cart");
  await until(async () => (await readCart("myntra")).baseline, "Myntra confirmed empty bag");
  await shop.goto(myntra + "/shirts");
  await shop.getByRole("button", { name: "Add to Bag" }).click();
  await shop.getByRole("alert").filter({ hasText: "Please select a size" }).waitFor();
  assert(await shop.getByRole("button", { name: "XL" }).isDisabled());
  assert.deepEqual((await readCart("myntra")).items, []);
  await shop.getByRole("button", { name: "M", exact: true }).click();
  const shirt = await until(async () => (await readCart("myntra")).items.find(item => item.variant === "Size M"),
    "Myntra listing add with a sold-out item in the bag");
  assert.equal(shirt.quantity, 1);
  assert.equal(shirt.pricePaise, 79900);
  assert.equal(shirt.imageUrl, shirtPhoto);
  assert.equal(shirt.url, myntra + myntraShirtPath);
  assert(shirt.delivery);
  await shop.getByRole("button", { name: "Size UK 8", exact: true }).click();
  await until(async () => (await readCart("myntra")).items.length === 2, "Myntra bag badge confirms a silent add of a different size");
  await shop.getByRole("button", { name: "M", exact: true }).click();
  const pairOfShirts = await until(async () => (await readCart("myntra")).items.find(item => item.key === shirt.key && item.quantity === 2),
    "Myntra quantity updated from the listing");
  assert.equal(pairOfShirts.pricePaise, 79900, "The bag line total resolves to the price per unit.");
  assert.equal(new URL(shop.url()).pathname, "/shirts");
  const myntraHistory = (await (await browser.request.get(origin + "/api/history?store=myntra")).json()).entries;
  assert.deepEqual(myntraHistory.map(entry => entry.kind), ["quantity", "added", "added"]);
  blockMyntraBag = true;
  await shop.goto(myntra + myntraShirtPath);
  await shop.getByRole("button", { name: "Add to Bag" }).click();
  const productAdd = await until(async () => (await readCart("myntra")).items.find(item => item.variant === "Size L"),
    "confirmed Myntra product-page add even when the background bag is unavailable");
  assert.equal(productAdd.name, "Cartfolio Test shirt");
  assert.equal(productAdd.pricePaise, 79900);
  assert.equal(productAdd.quantity, 1);
  assert.equal((await readCart("myntra")).items.length, 3);
  assert(new URL(shop.url()).pathname.endsWith("/buy"));
  blockMyntraBag = false;
  console.log("Verified the confirmed product-page add despite an unavailable background bag.");

  const wishButton = shop.getByRole("button", { name: "Wishlist", exact: true });
  await wishButton.evaluate(node => node.setAttribute("data-fail", ""));
  await wishButton.click();
  await shop.waitForTimeout(700);
  assert.deepEqual((await readCart("myntra")).wishlisted, [], "A click with no confirmation cannot change the wishlist.");
  await wishButton.evaluate(node => node.removeAttribute("data-fail"));
  await wishButton.click();
  const wish = await until(async () => (await readCart("myntra")).wishlisted.find(item => item.key === "style:123456"),
    "confirmed Myntra wishlist entry");
  assert.equal(wish.name, "Cartfolio Test shirt");
  assert.equal(wish.pricePaise, 79900);
  assert.equal((await readCart("myntra")).items.length, 3);
  await web.bringToFront();
  await web.getByRole("button", { name: "All carts", exact: true }).click();
  const myntraToggle = web.getByRole("button", { name: "Expand Myntra cart", exact: true });
  const disclosures = web.locator(".cart-disclosure");
  await myntraToggle.waitFor();
  assert.deepEqual(await disclosures.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label"))),
    ["Expand Flipkart cart", "Expand Myntra cart"]);
  assert.equal(await web.locator('.cart-disclosure[aria-expanded="true"]').count(), 0);
  await waitText(myntraToggle, "4 items");
  await until(() => showsNumber(myntraToggle, "₹3,196.00"), "Myntra subtotal on the dashboard");
  await waitText(myntraToggle, "1 wishlisted");
  await myntraToggle.click();
  const myntraItems = web.getByRole("list", { name: "Myntra cart and wishlist items" });
  const wishlist = myntraItems.locator(".wishlist-card");
  await myntraItems.getByText("Size L", { exact: true }).waitFor();
  await wishlist.getByRole("link", { name: wish.name }).waitFor();
  await wishlist.getByText("Wishlisted", { exact: true }).waitFor();
  assert.equal(await myntraItems.getByRole("button", { name: "Find better deals for " + wish.name }).count(), 4);
  await web.setViewportSize({ width: 390, height: 844 });
  assert(await web.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  if (qa) await wishlist.screenshot({ path: resolve(qa, "myntra-wishlist-mobile.png"), animations: "disabled" });
  await shop.bringToFront();
  await shop.getByRole("button", { name: "Wishlisted", exact: true }).click();
  await until(async () => !(await readCart("myntra")).wishlisted.length, "confirmed Myntra wishlist removal");
  await wishlist.waitFor({ state: "hidden" });
  console.log("Verified confirmed wishlist adds and removals, failed clicks, and mobile display.");

  await web.bringToFront();
  await web.getByRole("button", { name: "All carts", exact: true }).click();
  await web.getByRole("button", { name: "Grid view" }).click();
  await web.setViewportSize({ width: 1440, height: 950 });
  await web.locator('img[src="' + largePhoto + '"]').first().waitFor();
  await web.waitForFunction(url => [...document.images].some(img => img.src === url && img.complete && img.naturalWidth > 0), largePhoto);
  // All carts leads with the overview, whose arrivals panel takes the place of the single next-delivery button.
  await web.getByRole("region", { name: "Arriving soon" }).getByRole("listitem").first().waitFor();
  if (qa) await web.locator(".store-list-accordion").screenshot({ path: resolve(qa, "collapsed-carts-desktop.png"), animations: "disabled" });
  await web.getByRole("button", { name: "Expand Flipkart cart", exact: true }).click();
  const collapse = web.getByRole("button", { name: "Collapse Flipkart cart" });
  await collapse.focus();
  await web.keyboard.press("Enter");
  await web.getByRole("button", { name: "Expand Flipkart cart" }).waitFor();
  assert.equal(await web.getByRole("list", { name: "Flipkart cart items" }).count(), 0);
  await myntraToggle.click();
  await web.getByRole("list", { name: "Myntra cart items" }).getByText("Size L", { exact: true }).waitFor();
  await web.getByRole("textbox", { name: "Search cart items" }).fill("Test silver phone");
  await web.getByRole("heading", { name: "Test silver phone, 128 GB", exact: true }).waitFor();
  await web.getByRole("button", { name: "Clear cart search" }).click();
  await web.getByRole("button", { name: "Expand Flipkart cart" }).click();
  if (qa) await web.screenshot({ path: resolve(qa, "all-carts-desktop.png"), animations: "disabled" });
  await web.setViewportSize({ width: 360, height: 820 });
  assert(await web.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  if (qa) await web.screenshot({ path: resolve(qa, "all-carts-mobile.png"), animations: "disabled" });
  await web.getByRole("button", { name: "All carts", exact: true }).click();
  assert.equal(await web.locator('.cart-disclosure[aria-expanded="false"]').count(), 2);
  if (qa) await web.locator(".store-list-accordion").screenshot({ path: resolve(qa, "collapsed-carts-mobile.png"), animations: "disabled" });

  await shop.bringToFront();
  await shop.goto(myntra + "/checkout/cart");
  await shop.getByText("Item out of stock", { exact: true }).waitFor();
  await shop.getByRole("button", { name: "Toggle loading" }).click();
  await until(async () => (await readCart("myntra")).attention, "busy Myntra bag");
  assert.equal((await readCart("myntra")).items.length, 3);
  await shop.getByRole("button", { name: "Toggle loading" }).click();
  await until(async () => !(await readCart("myntra")).attention, "loaded Myntra bag");
  await shop.getByRole("button", { name: "Hide quantity" }).click();
  await until(async () => (await readCart("myntra")).attention, "incomplete Myntra row");
  assert.equal((await readCart("myntra")).items.length, 3);
  await shop.reload();
  await shop.getByRole("button", { name: "Remove M", exact: true }).click();
  await until(async () => (await readCart("myntra")).items.length === 2, "Myntra bag removal");
  await shop.getByRole("button", { name: "Remove UK 8" }).click();
  await shop.getByRole("button", { name: "Remove L" }).click();
  await until(async () => !(await readCart("myntra")).attention && (await readCart("myntra")).items.length === 0,
    "Myntra has no trackable bag lines when only the sold-out row remains");
  console.log("Verified Myntra listing adds, size variants, quantities, sold-out and wishlist exclusion, loading, and removal, plus All carts at desktop and mobile widths.");

  // Registration covers new documents. An existing tab can lack a valid content script after an update.
  const [registration] = await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts({ ids: ["cartfolio-flipkart"] }));
  await worker.evaluate(id => chrome.scripting.unregisterContentScripts({ ids: [id] }), registration.id);
  await shop.goto(retailer + "/search?q=controlled&sticky&new-icon&badge-only&quiet&lag=2400");
  const originalDocument = await shop.evaluate(() => performance.timeOrigin);
  await worker.evaluate(script => chrome.scripting.registerContentScripts([script]), registration);
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "refresh" }));
  await shop.bringToFront();
  await shop.locator("[data-add=black]").click();
  await web.bringToFront();
  await until(async () => (await readCart()).items.some(item => item.key === black.key && item.quantity === 3),
    "badge-confirmed cart add from an already-open tab after reattaching the content script");
  await nav.getByRole("button", { name: "Flipkart", exact: true }).click();
  await waitText(web.getByRole("heading", { name: black.name, exact: true }).locator(".."), "Qty 3");
  assert.equal(await shop.evaluate(() => performance.timeOrigin), originalDocument);
  console.log("Verified reconnect to an already-open tab and badge-based sync without refreshing the Flipkart page.");

  textOnlyReader = false;
  readerDelay = 2300;
  await shop.bringToFront();
  await shop.goto(retailer + href + "?pid=CFMISMATCH01&sticky&quiet");
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "refresh" }));
  const beforeReaderRegression = readerVisits;
  await worker.evaluate(id => chrome.scripting.unregisterContentScripts({ ids: [id] }), registration.id);
  await shop.locator("[data-add=black] svg").click();
  await web.bringToFront();
  try {
    await until(async () => (await readCart()).items.some(item => item.key === skus.black && item.quantity === 4),
      "background reader injection, delayed rendering, and the authoritative cart ID for a mismatched variant");
  } catch (error) {
    const quantities = (await readCart()).items.map(item => [item.key, item.quantity]);
    throw new Error("Reader visits: " + (readerVisits - beforeReaderRegression) + "; quantities: " +
      JSON.stringify(quantities), { cause: error });
  }
  await waitText(web.locator("body"), "Qty 4");
  assert.equal(new URL(shop.url()).pathname, href);
  console.log("Verified background cart sync with no registered reader, delayed visibility, and a different cart variant ID.");
} finally {
  await browser?.close();
  await rm(loaded, { recursive: true, force: true });
}
