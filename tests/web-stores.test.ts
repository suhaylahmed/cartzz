import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import { test } from "node:test";
import { amazonStoreIds, cartStore, observationSchema, productImageUrl, productUrl, retailerName, storeCurrency, storeIds, storeLogo, storeLogoForUrl, type Observation, type CartStore } from "../lib/cart";
import { formatMoney } from "../lib/money";
import { cleanStoreName, isWebStore, minorDigits, recipeSchema, registrableDomain, webCatalog, webImageUrl, webProductUrl, webStoreFor } from "../lib/web-stores";
import { amounts, parseMoney, parseNumber } from "../extension/generic/dom";
import { mapPlatformCart } from "../extension/generic/platforms";
import { mapJsonRecipe } from "../extension/generic/recipe";
import { applyObservation, approvePairing, dashboard, digest, history, setConsent, startPairing } from "../server/repository";

process.env.CARTFOLIO_DEMO = "1";
process.env.CARTFOLIO_FIXTURES = "1";

test("names web stores by registrable domain", () => {
  assert.equal(registrableDomain("www.ajio.com"), "ajio.com");
  assert.equal(registrableDomain("shop.example.co.in"), "example.co.in");
  assert.equal(registrableDomain("us.shein.com"), "shein.com");
  assert.equal(registrableDomain("www.argos.co.uk"), "argos.co.uk");
  assert.equal(registrableDomain("localhost"), null);
  assert.equal(registrableDomain("127.0.0.1"), null);
  assert.equal(webStoreFor("https://www.boat-lifestyle.com/products/x"), "web:boat-lifestyle.com");
  assert.equal(webStoreFor("http://www.boat-lifestyle.com/"), undefined);
  assert.equal(webStoreFor("https://shop.test:8443/"), undefined);
  assert.ok(isWebStore("web:ajio.com"));
  assert.ok(!isWebStore("web:"), "an empty domain is not a store");
  assert.ok(!isWebStore("ajio.com"));
  assert.ok(cartStore.safeParse("web:ajio.com").success);
  assert.ok(!cartStore.safeParse("web:Bad Domain").success);
  assert.equal(retailerName("web:ajio.com"), "AJIO");
  assert.equal(retailerName("web:boat-lifestyle.com"), "Boat Lifestyle");
  assert.equal(cleanStoreName("Buy earphones online | boAt", "boat-lifestyle.com"), "boAt");
});

test("bundles a logo for every dedicated and catalog retailer", async () => {
  const retailers: CartStore[] = [...storeIds, ...webCatalog.map(({ domain }) => `web:${domain}` as const)];
  await Promise.all(retailers.map(async store => {
    const logo = storeLogo(store);
    assert.ok(logo, store);
    await access(new URL("../public" + logo, import.meta.url));
  }));
  for (const store of amazonStoreIds) assert.equal(storeLogo(store), storeLogo("amazon"));
  assert.equal(storeLogo("web:unknown-shop.com"), null);
  assert.equal(storeLogoForUrl("https://www.amazon.co.uk/dp/example"), storeLogo("amazon"));
  assert.equal(storeLogoForUrl("https://cart.ebay.com/"), storeLogo("ebay"));
  assert.equal(storeLogoForUrl("https://us.shein.com/product"), storeLogo("web:shein.com"));
  assert.equal(storeLogoForUrl("https://amazon.in.example.com/product"), null);
});

test("keeps web product and image links on the store or a known image CDN", () => {
  assert.equal(webProductUrl("https://www.ajio.com/p/123?utm_source=x&variant=42#top", "ajio.com"), "https://www.ajio.com/p/123?variant=42");
  assert.equal(webProductUrl("https://evil.example/p/1", "ajio.com"), null);
  assert.equal(webProductUrl("http://www.ajio.com/p/1", "ajio.com"), null);
  assert.equal(webProductUrl("https://user:pw@www.ajio.com/p/1", "ajio.com"), null);
  assert.equal(webImageUrl("https://cdn.shopify.com/s/files/1/shirt.jpg?v=12&track=me", "example.com"), "https://cdn.shopify.com/s/files/1/shirt.jpg?v=12");
  assert.equal(webImageUrl("https://target.scene7.com/is/image/Target/GUEST_1?wid=300", "target.com"), "https://target.scene7.com/is/image/Target/GUEST_1?wid=300");
  assert.equal(webImageUrl("https://tracker.example/pixel.jpg", "ajio.com"), null);
  assert.equal(webImageUrl("https://assets.ajio.com/medias/x.svg", "ajio.com"), null);
  assert.equal(productUrl("https://www.ajio.com/p/1", "web:ajio.com"), "https://www.ajio.com/p/1");
  assert.equal(productImageUrl("https://assets.ajio.com/medias/x.jpg", "web:ajio.com"), "https://assets.ajio.com/medias/x.jpg");
});

test("reads money in many currencies and number styles", () => {
  assert.equal(parseNumber("1,299.00"), 1299);
  assert.equal(parseNumber("1.299,00"), 1299);
  assert.equal(parseNumber("12,99"), 12.99);
  assert.equal(parseNumber("1,29,999"), 129999);
  assert.equal(parseNumber("1.299"), 1299);
  assert.equal(parseNumber("12.99"), 12.99);
  assert.deepEqual(parseMoney("₹1,299", "INR"), { minor: 129900, currency: "INR" });
  assert.deepEqual(parseMoney("12,99 €", "INR"), { minor: 1299, currency: "EUR" });
  assert.deepEqual(parseMoney("£9.99", "INR"), { minor: 999, currency: "GBP" });
  assert.deepEqual(parseMoney("AED 59.00", "INR"), { minor: 5900, currency: "AED" });
  assert.deepEqual(parseMoney("$24.50", "CAD"), { minor: 2450, currency: "CAD" });
  assert.deepEqual(parseMoney("¥1,200", "JPY"), { minor: 1200, currency: "JPY" });
  assert.equal(parseMoney("1299", "INR"), null, "a bare number is not a price");
  assert.deepEqual(amounts("MRP ₹1,999 Now ₹1,299", "INR").map(money => money.minor), [199900, 129900]);
  assert.equal(minorDigits("JPY"), 0);
  assert.equal(minorDigits("KWD"), 3);
  assert.match(formatMoney(1200, "JPY"), /1,200/);
  assert.match(formatMoney(129900, "INR"), /1,299/);
  assert.equal(storeCurrency("amazon-uk"), "GBP");
  assert.equal(storeCurrency("web:noon.com"), "AED");
  assert.equal(storeCurrency("web:unknown-shop.com", [{ priceCurrency: "EUR" }]), "EUR");
});

test("maps platform cart JSON to cart lines", () => {
  const shopify = mapPlatformCart("shopify", {
    currency: "INR", items: [
      { key: "40123:abc123", product_title: "Airdopes 141", variant_title: "Bold Black", quantity: 2, final_price: 129900,
        url: "/products/airdopes-141?variant=40123", featured_image: { url: "//cdn.shopify.com/s/files/1/a.jpg?v=1" } },
      { key: "40124:def456", product_title: "Cable", variant_title: "Default Title", quantity: 1, price: 19900, url: "/products/cable" }
    ]
  }, "https://www.boat-lifestyle.com", "INR");
  assert.deepEqual(shopify?.map(item => [item.key, item.name, item.variant, item.quantity, item.pricePaise, item.url, item.imageUrl]), [
    ["40123:abc123", "Airdopes 141", "Bold Black", 2, 129900, "https://www.boat-lifestyle.com/products/airdopes-141?variant=40123", "https://cdn.shopify.com/s/files/1/a.jpg?v=1"],
    ["40124:def456", "Cable", null, 1, 19900, "https://www.boat-lifestyle.com/products/cable", null]
  ]);
  const woo = mapPlatformCart("woocommerce", { items: [{ key: "a1b2", name: "Tea &amp; Honey", quantity: 3,
    variation: [{ attribute: "Size", value: "250 g" }], prices: { price: "45000", currency_code: "INR", currency_minor_unit: 2 },
    permalink: "https://teashop.in/product/tea/", images: [{ thumbnail: "https://teashop.in/wp-content/uploads/tea.jpg" }] }] },
  "https://teashop.in", "INR");
  assert.deepEqual(woo?.[0], { key: "a1b2", name: "Tea & Honey", variant: "Size: 250 g", quantity: 3, pricePaise: 45000, priceCurrency: "INR",
    url: "https://teashop.in/product/tea/", imageUrl: "https://teashop.in/wp-content/uploads/tea.jpg", delivery: null });
  const magento = mapPlatformCart("magento", { cart: { items: [{ item_id: "77", product_name: "Desk Lamp", qty: 1,
    product_price_value: 2499, product_url: "https://lamps.example/desk-lamp.html", product_image: { src: "https://lamps.example/media/lamp.jpg" },
    options: [{ label: "Colour", value: "White" }] }] } }, "https://lamps.example", "EUR");
  assert.equal(magento?.[0].pricePaise, 249900);
  assert.equal(magento?.[0].priceCurrency, "EUR");
  assert.equal(magento?.[0].variant, "Colour: White");
  const big = mapPlatformCart("bigcommerce", [{ currency: { code: "USD" }, lineItems: { physicalItems: [{ id: "li-1", name: "Mug",
    quantity: 4, salePrice: 12.5, url: "https://mugs.example/mug/", imageUrl: "https://cdn11.bigcommerce.com/s-x/mug.jpg", options: [] }] } }],
  "https://mugs.example", "USD");
  assert.deepEqual(big?.map(item => [item.key, item.quantity, item.pricePaise, item.priceCurrency]), [["li-1", 4, 1250, "USD"]]);
  assert.deepEqual(mapPlatformCart("bigcommerce", [], "https://mugs.example", "USD"), []);
  assert.equal(mapPlatformCart("shopify", { error: "not found" }, "https://x.example", "INR"), null);
});

test("validates recipes and maps JSON recipes", () => {
  assert.ok(recipeSchema.safeParse({ version: 1, rows: ".cart-line", fields: { name: ".title", qty: "input[type=number]" } }).success);
  assert.ok(!recipeSchema.safeParse({ version: 1, rows: "<script>", fields: { name: ".t", qty: ".q" } }).success);
  assert.ok(!recipeSchema.safeParse({ version: 1, rows: ".r", cartPath: "([", fields: { name: ".t", qty: ".q" } }).success);
  const recipe = recipeSchema.parse({ version: 1, json: { url: "/api/cart", items: "data.lines", currency: "data.currency", priceUnit: "major",
    fields: { key: "id", name: "product.name", qty: "quantity", price: "unitPrice", url: "product.url", image: "product.image" } } });
  assert.ok("json" in recipe);
  const items = mapJsonRecipe(recipe, { data: { currency: "INR", lines: [{ id: 9, quantity: 2, unitPrice: 349.5,
    product: { name: "Notebook", url: "https://example.com/p/notebook", image: "https://example.com/n.jpg" } }] } }, "USD");
  assert.deepEqual(items?.[0], { key: "9", name: "Notebook", variant: null, quantity: 2, pricePaise: 34950, priceCurrency: "INR",
    url: "https://example.com/p/notebook", imageUrl: "https://example.com/n.jpg", delivery: null });
});

test("tracks a web store's cart with its own currency, and caps how many are tracked", async () => {
  const user = randomUUID();
  const token = digest(user);
  const code = "ABCDEF12";
  const pairing = await startPairing(digest(token), digest(code), "web-store");
  await approvePairing(user, pairing.id, code);
  const store = "web:boat-lifestyle.com" as const;
  const { revision } = await setConsent(store, true, { token }, "Buy earphones | boAt");
  const frame = { store, revision, documentStartedAt: Date.now(), capturedAt: new Date().toISOString() };
  const line = { key: "40123:abc", name: "Airdopes 141", variant: "Black", quantity: 1, pricePaise: 129900, priceCurrency: "INR" as const,
    url: "https://www.boat-lifestyle.com/products/airdopes?variant=40123&utm_source=ads",
    imageUrl: "https://tracker.example/pixel.jpg", delivery: null };
  const snapshot: Observation = { ...frame, id: randomUUID(), sequence: 1, kind: "snapshot", items: [line] };
  assert.ok(observationSchema.safeParse(snapshot).success);
  assert.equal((await applyObservation(token, snapshot)).status, "applied");
  await applyObservation(token, { ...snapshot, id: randomUUID(), sequence: 2, items: [{ ...line, quantity: 3 }] });
  const cart = (await dashboard(user)).carts.find(entry => entry.store === store);
  assert.equal(cart?.items[0].quantity, 3);
  assert.equal(cart?.items[0].url, "https://www.boat-lifestyle.com/products/airdopes?variant=40123");
  assert.equal(cart?.items[0].imageUrl, null, "an image off the store and its CDNs is dropped");
  assert.equal(cart?.items[0].priceCurrency, "INR");
  // The first complete cart is the baseline; the quantity change after it is history.
  assert.equal((await history(user, store)).entries.length, 1);
  // Other accounts never see it.
  assert.equal((await dashboard(randomUUID())).carts.some(entry => entry.store === store), false);

  for (let index = 1; index < 60; index++) await setConsent(`web:shop-${index}.example`, true, { token });
  await assert.rejects(setConsent("web:one-too-many.example", true, { token }), /up to 60/);
  // Turning off a tracked store is always allowed.
  assert.equal((await setConsent("web:shop-1.example", false, { token })).enabled, false);
});
