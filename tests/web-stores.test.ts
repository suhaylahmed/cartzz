import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import { test } from "node:test";
import { amazonStoreIds, cartStore, observationSchema, productImageUrl, productUrl, retailerName, storeCurrency, storeIds, storeLogo, storeLogoForUrl, type Observation, type CartStore } from "../lib/cart";
import { cartTotals, formatMoney } from "../lib/money";
import { allWebStorefronts, catalogStoreId, cleanStoreName, isWebStore, marketCurrency, maxWebStores, minorDigits, recipeSchema, registrableDomain, regionalRetailerNames, regionalRetailers, retailerRegions, webCartUrl, webImageUrl, webProductUrl, webStoreFor } from "../lib/web-stores";
import { amounts, isAddLabel, moneyIn, parseMoney, parseNumber } from "../extension/generic/dom";
import { emptyCart } from "../extension/generic/heuristic";
import { mapPlatformCart } from "../extension/generic/platforms";
import { mapJsonRecipe } from "../extension/generic/recipe";
import { bundledRecipe } from "../extension/recipes";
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
  const retailers: CartStore[] = [...storeIds, ...allWebStorefronts.map(catalogStoreId)];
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

test("routes localized storefronts independently and retains the existing cart identifiers", () => {
  for (const entry of allWebStorefronts) assert.equal(webStoreFor(entry.cart), catalogStoreId(entry), entry.cart);
  assert.equal(webStoreFor("https://www.nike.com/ca/fr/cart"), "web:nike.com~ca");
  assert.equal(webStoreFor("https://www.nike.com/cart"), "web:nike.com");
  assert.equal(webStoreFor("https://www.ikea.com/in/en/shoppingcart/"), "web:ikea.com");
  assert.equal(webStoreFor("https://www.ikea.com/us/en/shoppingcart/"), "web:ikea.com~us");
  assert.equal(webStoreFor("https://ca.puma.com/ca/en/cart"), "web:puma.com~ca");
  assert.equal(webStoreFor("https://m.shein.com/ca/cart"), "web:shein.com~ca");
  assert.equal(webStoreFor("https://www.noon.com/saudi-ar/cart/"), "web:noon.com~sa");
  assert.equal(webStoreFor("https://www.amazon.com.be/gp/cart/view.html"), "web:amazon.com.be");
  assert.equal(webCartUrl("web:nike.com~ca"), "https://www.nike.com/ca/cart");
  assert.equal(storeCurrency("web:walmart.ca"), "CAD");
  assert.equal(storeCurrency("web:ikea.com~fr"), "EUR");
  assert.equal(cartStore.safeParse("web:nike.com~ca~us").success, false);
  assert.equal(productUrl("https://www.amazon.co.jp/gp/product/b00p43pci8/?ref=test", "web:amazon.co.jp"),
    "https://www.amazon.co.jp/dp/B00P43PCI8");
});

test("connects every catalog and dedicated cart to the extension reader", async () => {
  Object.assign(globalThis, { __APP_ORIGIN__: "https://cartzz.example", __DEMO__: false });
  const { cartReaderStore, frameCartPatterns, patterns, storeFor } = await import("../extension/config");
  const { cartUrl } = await import("../lib/cart");
  for (const store of [...storeIds, ...allWebStorefronts.map(catalogStoreId)]) {
    const url = cartUrl(store)!;
    const parsed = new URL(url);
    assert.equal(storeFor(url), store, url);
    assert.equal(cartReaderStore(url), store, url);
    assert(patterns(store).some(pattern => url.startsWith(pattern.slice(0, -1))), url);
    if (isWebStore(store)) {
      const path = parsed.origin + parsed.pathname;
      assert(frameCartPatterns(store).some(match => match.endsWith("*") ? path.startsWith(match.slice(0, -1)) : path === match), url);
    }
  }
  assert.equal(cartReaderStore("https://www.walmart.co.cr/checkout/#/payment"), undefined);
  assert.equal(cartReaderStore("https://www.amazon.fr/cart/smart-wagon"), undefined);
  assert.equal(cartReaderStore("https://blinkit.com/"), undefined);
  assert.equal(storeFor("https://www.swiggy.com/restaurants/example"), undefined);
});

// Every region Temu lists on its Canadian home page (December 2026).
const temuRegions = ("us-es ca ca-fr au nz mx mx-en uk it-en it nl-en nl es es-en de-en de fr-en fr at at-en be be-fr be-nl pt-en pt pl-en pl se-en se " +
  "ch ch-fr ch-en ie gr-en fi-en sk-en lu lu-de si-en ee-en lv-en ro-en cy-en cz-en jp-en kr-en bg-en lu-fr jp kr dk-en hu-en hr-en lt-en no-en cl cz " +
  "il-en ph my-en gr cy-el sa sa-en ae-ar ae kw-ar kw qa qa-ar bh bh-ar om-en om jo-en jo ch-it il mt ro dk fi sk no hu si lt hr bg lv ee us-pt us-ru " +
  "us-fr uk-pl uk-ro de-ar de-ru de-ro de-tr nl-tr pl-uk ch-tr ch-pt cy-ru cy-tr il-ru il-ar za-zu za cz-uk ro-hu bg-tr be-tr at-ar at-tr fi-sv sk-hu " +
  "si-hr lt-ru ee-ru lv-ru lu-pt co ge-en ge-ru ua-en is-en kz-en ma-en mu mu-fr ma ua de-uk ph-fil de-pl nl-ar ma-ar kz-ru uk-ru ma-es pe de-hr de-it").split(" ");

test("reads Temu in every region as one store", async () => {
  Object.assign(globalThis, { __APP_ORIGIN__: "https://cartzz.example", __DEMO__: false });
  const { cartReaderStore, frameCartPatterns, patterns, storeFor } = await import("../extension/config");
  assert.equal(retailerName("temu"), "Temu");
  for (const region of ["", ...temuRegions.map(region => "/" + region)]) {
    const site = "https://www.temu.com" + region;
    assert.equal(storeFor(site + "/"), "temu", region);
    assert.equal(cartReaderStore(site + "/shopping_cart.html"), "temu", region);
    assert.equal(cartReaderStore(site + "/shopping_cart.html?refer_page_name=home"), "temu", region);
    assert.equal(cartReaderStore(site + "/bgn_verification.html"), undefined, region);
    assert.equal(productUrl(site + "/a-lamp-g-601099512345678.html?_x_sessn_id=abc", "temu"), "https://www.temu.com/goods.html?goods_id=601099512345678", region);
    assert.equal(productUrl(site + "/goods.html?goods_id=601099512345678&sku_id=17592186044416", "temu"),
      "https://www.temu.com/goods.html?goods_id=601099512345678&sku_id=17592186044416", region);
    const market = region.slice(1, 3);
    if (market) assert.ok(marketCurrency(market), "a currency for " + region);
  }
  assert.ok(patterns("temu").includes("https://www.temu.com/*"));
  assert.ok(frameCartPatterns("temu").includes("https://www.temu.com/*/shopping_cart.html*"));
  assert.equal(cartReaderStore("https://www.temu.com/ca/shopping_cart.html/other"), undefined);
  assert.equal(storeFor("https://www.temu.com.example.com/ca/shopping_cart.html"), "web:example.com");
  assert.equal(productUrl("https://www.temu.com/ca/deals/a-lamp-g-601099512345678.html", "temu"), null);
  assert.equal(productImageUrl("https://img-eu.kwcdn.com/product/lamp.jpg?imageView2=2", "temu"), "https://img-eu.kwcdn.com/product/lamp.jpg");
  assert.equal(productImageUrl("https://img.kwcdn.com.example.com/product/lamp.jpg", "temu"), null);
  assert.equal(storeCurrency("temu"), "USD");
  assert.equal(storeCurrency("temu", [{ priceCurrency: "CAD" }]), "CAD");
});

test("recognises adds and empty carts in the languages of Temu's regions", () => {
  for (const label of ["In winkelwagen", "Dodaj do koszyka", "Lägg i varukorgen", "Læg i kurv", "Legg i handlekurven", "Lisää ostoskoriin", "Přidat do košíku",
    "Kosárba", "Adaugă în coș", "Προσθήκη στο καλάθι", "Sepete ekle", "장바구니에 담기", "カートに追加", "הוסף לעגלה", "أضف إلى عربة التسوق"]) assert.ok(isAddLabel(label), label);
  for (const text of ["Your shopping cart is empty", "Votre panier est vide", "Je winkelwagen is leeg", "Twój koszyk jest pusty", "Din varukorg är tom", "Din kurv er tom",
    "Handlekurven er tom", "Ostoskorisi on tyhjä", "Váš košík je prázdný", "A kosarad üres", "Coșul tău este gol", "Το καλάθι σας είναι άδειο", "Sepetiniz boş",
    "장바구니가 비어 있습니다", "カートは空です", "העגלה שלך ריקה", "عربة التسوق فارغة"]) assert.ok(emptyCart.test(text), text);
  for (const text of ["Shopping cart", "Panier", "Koszyk", "Empty the bin"]) assert.ok(!emptyCart.test(text), text);
});

test("bundles one cart recipe for every country of a store", () => {
  for (const store of ["web:ikea.com", "web:ikea.com~ca", "web:ikea.com~us", "web:aliexpress.com", "web:aliexpress.us", "web:etsy.com"] as const) {
    assert.ok(recipeSchema.safeParse(bundledRecipe(store)).success, store);
  }
  assert.equal(bundledRecipe("web:ikea.com~ca"), bundledRecipe("web:ikea.com"));
  assert.equal(bundledRecipe("web:nike.com"), null);
  assert.equal(webStoreFor("https://es.aliexpress.com/item/1005006678175164.html"), "web:aliexpress.com");
  assert.equal(webStoreFor("https://cart.ebay.co.uk/"), "web:ebay.co.uk");
  const photo = "https://ae-pic-a1.aliexpress-media.com/kf/S7dd8.png_220x220.png_.avif";
  assert.equal(webImageUrl(photo, "aliexpress.com"), photo);
});

test("connects Best Buy, Adidas and Sephora in every country they sell in", async () => {
  Object.assign(globalThis, { __APP_ORIGIN__: "https://cartzz.example", __DEMO__: false });
  const { cartReaderStore, storeFor } = await import("../extension/config");
  assert.deepEqual(retailerRegions("bestbuy").map(catalogStoreId), ["web:bestbuy.com", "web:bestbuy.ca"]);
  assert.ok(retailerRegions("adidas").length >= 49);
  assert.ok(retailerRegions("sephora").length >= 32);
  for (const retailer of regionalRetailers) {
    assert.ok(regionalRetailerNames[retailer]);
    const names = retailerRegions(retailer).map(entry => entry.name);
    assert.equal(new Set(names).size, names.length, retailer + " region names are distinct");
  }
  for (const entry of [...retailerRegions("bestbuy"), ...retailerRegions("adidas"), ...retailerRegions("sephora")]) {
    const store = catalogStoreId(entry);
    assert.equal(marketCurrency(entry.market ?? entry.domain.split(".").at(-1)!) ?? entry.currency, entry.currency, store);
    if (entry.domain !== "sephora.me" && entry.domain !== "sephora.in") assert.ok(recipeSchema.safeParse(bundledRecipe(store)).success, store);
  }
  assert.equal(storeFor("https://www.adidas.co.in/cart"), "adidas", "India keeps its own reader");
  assert.equal(cartReaderStore("https://www.bestbuy.ca/fr-ca/panier"), "web:bestbuy.ca");
  assert.equal(cartReaderStore("https://www.adidas.ca/fr/cart"), "web:adidas.ca");
  assert.equal(cartReaderStore("https://www.sephora.ch/de/warenkorb"), "web:sephora.ch");
  assert.equal(webStoreFor("https://www.sephora.com/ca/en/product/blush-P1"), "web:sephora.com", "Canada shares the US basket");
  assert.equal(cartReaderStore("https://www.sephora.me/sa-ar/basket"), "web:sephora.me~sa");
  assert.equal(webStoreFor("https://www.sephora.me/ae-en/basket"), "web:sephora.me");
  assert.equal(storeCurrency("web:sephora.me~kw"), "KWD");
  assert.notEqual(bundledRecipe("web:sephora.com.au"), bundledRecipe("web:sephora.fr"));
  for (const [url, domain] of [["https://assets.adidas.com/images/w_280/samba.jpg", "adidas.de"], ["https://multimedia.bbycastatic.ca/multimedia/a.jpg", "bestbuy.ca"],
    ["https://media.sephora.eu/content/a.jpg", "sephora.fr"]]) assert.ok(webImageUrl(url, domain), url);
});

test("reads a price the way every connected storefront writes it", () => {
  const written: Record<string, [string, number]> = {
    USD: ["$1,299.99", 129999], CAD: ["$1,299.99", 129999], GBP: ["£95.00", 9500], EUR: ["1.299,95 €", 129995], MXN: ["$2,599", 259900],
    BRL: ["R$ 1.299,90", 129990], ARS: ["$ 159.999", 15999900], CLP: ["$ 59.990", 59990], COP: ["$ 399.950", 39995000], PEN: ["S/ 399.90", 39990],
    CHF: ["CHF 120.00", 12000], PLN: ["1 299,00 zł", 129900], CZK: ["2 799 Kč", 279900], HUF: ["39 990 Ft", 3999000], RON: ["549,99 lei", 54999],
    SEK: ["1 200 kr", 120000], NOK: ["kr 1 200", 120000], DKK: ["1.200,00 kr.", 120000], TRY: ["4.299,00 TL", 429900], ILS: ["₪ 499.90", 49990],
    ZAR: ["R 1 999.00", 199900], AED: ["AED 549", 54900], SAR: ["549 ر.س", 54900], QAR: ["QAR 549", 54900], KWD: ["47.500 د.ك", 47500], BHD: ["BHD 59.500", 59500],
    OMR: ["OMR 54.900", 54900], JOD: ["JOD 99.900", 99900], AUD: ["$180.00", 18000], NZD: ["$200.00", 20000], SGD: ["$199.00", 19900], MYR: ["RM 549.00", 54900],
    THB: ["฿4,200", 420000], IDR: ["Rp 2.200.000", 220000000], PHP: ["₱7,000.00", 700000], VND: ["3.300.000₫", 3300000], JPY: ["¥15,400", 15400],
    KRW: ["139,000 원", 139000], HKD: ["HK$1,099", 109900], INR: ["₹11,999", 1199900]
  };
  for (const entry of [...retailerRegions("bestbuy"), ...retailerRegions("adidas"), ...retailerRegions("sephora")]) {
    const sample = written[entry.currency];
    assert.ok(sample, "a sample price for " + entry.currency);
    assert.deepEqual(amounts(sample[0], entry.currency as "USD")[0], { minor: sample[1], currency: entry.currency }, catalogStoreId(entry) + " " + sample[0]);
  }
  assert.deepEqual(amounts("HDMI Cable 6 Ft", "CAD"), [], "feet are not forints");
  assert.deepEqual(amounts("Samba OG 2024", "TRY"), []);
});

test("recognises add-to-cart labels that name a quantity or product", () => {
  for (const label of ["Add to cart", "Add to your basket", "Add 2 items to cart", 'Add "TOBISFISK Mug" to cart', "Add item",
    "Ajouter au panier", "Ajouter 2 articles au panier"]) assert.ok(isAddLabel(label), label);
  for (const label of ["Add to wishlist", 'Add "TOBISFISK Mug" to favourites', "Add a gift card", "Go to cart"]) assert.ok(!isAddLabel(label), label);
});

test("separates totals when a retailer quotes prices in more than one currency", () => {
  const item = { key: "test", name: "Test item", quantity: 2, variant: null, url: null, delivery: null };
  assert.deepEqual(cartTotals([{ store: "amazon-ca", items: [
    { ...item, pricePaise: 4500, priceCurrency: "CAD" }, { ...item, pricePaise: 3000, priceCurrency: "USD" }, { ...item, pricePaise: null }
  ] }]), { units: 6, unpricedUnits: 2, subtotal: [{ currency: "CAD", amount: 9000 }, { currency: "USD", amount: 6000 }] });
});

test("keeps web product and image links on the store or a known image CDN", () => {
  assert.equal(webProductUrl("https://www.ajio.com/p/123?utm_source=x&variant=42#top", "ajio.com"), "https://www.ajio.com/p/123?variant=42");
  assert.equal(webProductUrl("https://evil.example/p/1", "ajio.com"), null);
  assert.equal(webProductUrl("http://www.ajio.com/p/1", "ajio.com"), null);
  assert.equal(webProductUrl("https://user:pw@www.ajio.com/p/1", "ajio.com"), null);
  assert.equal(webImageUrl("https://cdn.shopify.com/s/files/1/shirt.jpg?v=12&track=me", "example.com"), "https://cdn.shopify.com/s/files/1/shirt.jpg?v=12");
  assert.equal(webImageUrl("https://target.scene7.com/is/image/Target/GUEST_1?wid=300", "target.com"), "https://target.scene7.com/is/image/Target/GUEST_1?wid=300");
  assert.equal(webImageUrl("https://cdn.zeptonow.com/production/rice.png", "zepto.com"), "https://cdn.zeptonow.com/production/rice.png");
  assert.equal(webImageUrl("https://cdn.zeptonow.com/production/rice.png", "example.com"), null);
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
  assert.deepEqual(amounts("₡2.500,00", "CRC"), [{ minor: 250000, currency: "CRC" }]);
  assert.deepEqual(amounts("Q 12.50", "GTQ"), [{ minor: 1250, currency: "GTQ" }]);
  assert.deepEqual(amounts("L 35.50", "HNL"), [{ minor: 3550, currency: "HNL" }]);
  assert.deepEqual(amounts("C$99.50", "NIO"), [{ minor: 9950, currency: "NIO" }]);
  assert.deepEqual(parseMoney("$12.990", "CLP"), { minor: 12990, currency: "CLP" });
  assert.deepEqual(amounts("US $24.50", "CAD"), [{ minor: 2450, currency: "USD" }]);
  assert.deepEqual(parseMoney("AED ١٢٫٥٠", "INR"), { minor: 1250, currency: "AED" });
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

test("reads an amount once its currency is known", () => {
  assert.deepEqual(moneyIn("CA$2.66", "CAD"), { minor: 266, currency: "CAD" });
  assert.deepEqual(moneyIn("S/.12.90", "PEN"), { minor: 1290, currency: "PEN" });
  assert.deepEqual(moneyIn("1 299,50 Kč", "CZK"), { minor: 129950, currency: "CZK" });
  assert.deepEqual(moneyIn("1.299 kr", "ISK"), { minor: 1299, currency: "ISK" });
  assert.deepEqual(moneyIn("CHF 1’299.90", "CHF"), { minor: 129990, currency: "CHF" });
  assert.deepEqual(moneyIn("1.250 د.ك", "KWD"), { minor: 1250, currency: "KWD" });
  assert.deepEqual(moneyIn("12,345.500 BD", "BHD"), { minor: 12345500, currency: "BHD" });
  assert.deepEqual(parseMoney("KWD 2.450", "KWD"), { minor: 2450, currency: "KWD" });
  assert.deepEqual(parseMoney("€1.299", "EUR"), { minor: 129900, currency: "EUR" });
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
  assert.equal(mapPlatformCart("shopify", { items: [{ id: 2, title: "Incomplete line" }] }, "https://x.example", "CAD"), null);
});

test("keeps two markets on the same domain independently synced", async () => {
  const user = randomUUID();
  const token = digest(user);
  const code = "7788AAFF";
  const pairing = await startPairing(digest(token), digest(code), "regional-cart");
  await approvePairing(user, pairing.id, code);
  const markets = ["web:nike.com", "web:nike.com~ca"] as const;
  for (const [index, store] of markets.entries()) {
    const { revision } = await setConsent(store, true, { token });
    const observed: Observation = { id: randomUUID(), store, revision, sequence: index + 1, documentStartedAt: Date.now(),
      capturedAt: new Date().toISOString(), kind: "snapshot", items: [{ key: "same-sku", name: "Trainer", variant: null,
        quantity: index + 1, pricePaise: 10000, url: "https://www.nike.com/" + (index ? "ca/" : "") + "t/trainer", delivery: null }] };
    assert.equal((await applyObservation(token, observed)).status, "applied");
  }
  const { carts } = await dashboard(user);
  assert.deepEqual(carts.filter(cart => markets.some(store => store === cart.store)).map(cart =>
    [cart.store, cart.items[0].quantity, cart.items[0].priceCurrency]).sort(),
  [["web:nike.com", 1, "USD"], ["web:nike.com~ca", 2, "CAD"]]);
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

  for (let index = 1; index < maxWebStores; index++) await setConsent(`web:shop-${index}.example`, true, { token });
  await assert.rejects(setConsent("web:one-too-many.example", true, { token }), new RegExp(`up to ${maxWebStores}`));
  // Turning off a tracked store is always allowed.
  assert.equal((await setConsent("web:shop-1.example", false, { token })).enabled, false);
});

test("keeps a store's saved-for-later list beside its cart until the store shows a new one", async () => {
  const user = randomUUID(), token = "s".repeat(64), code = "A1B2C3D4";
  const pairing = await startPairing(digest(token), digest(code), "saved");
  await approvePairing(user, pairing.id, code);
  process.env.CARTFOLIO_FIXTURES = "0";
  try {
    const store = "web:ikea.com~ca" as const;
    const { revision } = await setConsent(store, true, { token });
    const lamp = { key: "r:1", name: "FADO Table lamp", variant: null, quantity: 1, pricePaise: 3499, priceCurrency: "CAD" as const,
      url: "https://www.ikea.com/ca/en/p/-70096377", imageUrl: null, delivery: null };
    const send = async (sequence: number, saved?: typeof lamp[]) => {
      const observation = observationSchema.parse({ id: randomUUID(), store, sequence, revision, documentStartedAt: Date.now(),
        capturedAt: new Date().toISOString(), kind: "snapshot", items: [], ...(saved ? { saved } : {}) });
      assert.equal((await applyObservation(token, observation)).status, "applied");
      const cart = (await dashboard(user)).carts.find(entry => entry.store === store)!;
      assert.equal(cart.items.length, 0, "saved items never count as cart items");
      return cart.wishlisted.map(item => item.name);
    };
    assert.deepEqual(await send(1, [lamp]), ["FADO Table lamp"]);
    assert.deepEqual(await send(2), ["FADO Table lamp"], "a read without the list keeps it");
    assert.deepEqual(await send(3, []), []);
    assert.equal((await history(user, store)).entries.length, 0);
  } finally { process.env.CARTFOLIO_FIXTURES = "1"; }
});
