import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDelivery } from "../lib/delivery";
import { type CartStore, deliveryProductIdentity, productIdentity, productImageUrl, productUrl, storeTimeZone } from "../lib/cart";

const observed = new Date("2026-11-18T20:15:00Z");
const eta = (from: string, to = from) => ({ from, to });

test("keeps a confirmed delivery day or range in IST, including year rollover", () => {
  assert.deepEqual(parseDelivery("Today by 10 pm", observed), eta("2026-11-19"));
  assert.deepEqual(parseDelivery("Tomorrow", observed), eta("2026-11-20"));
  assert.deepEqual(parseDelivery("Delivery in 3–5 days", observed), eta("2026-11-22", "2026-11-24"));
  assert.deepEqual(parseDelivery("Expected delivery 23–26 November", observed), eta("2026-11-23", "2026-11-26"));
  assert.deepEqual(parseDelivery("Free delivery Nov 23–26", observed), eta("2026-11-23", "2026-11-26"));
  assert.deepEqual(parseDelivery("23 Nov – Wed, 25 Nov", observed), eta("2026-11-23", "2026-11-25"));
  assert.deepEqual(parseDelivery("30 Dec – 3 Jan", observed), eta("2026-12-30", "2027-01-03"));
  assert.deepEqual(parseDelivery("2026-11-24 to 2026-11-28", observed), eta("2026-11-24", "2026-11-28"));
});

test("uses unavailable for missing, invalid, or ambiguous promises", () => {
  for (const text of ["", "Ships in 2 days", "Delivery in 3 business days", "Enter pincode",
    "Delivery by 31 November", "Tomorrow or Friday", "Delivery 21 Nov or 23 Nov", "2026-11-33"]) {
    assert.equal(parseDelivery(text, observed), null, text);
  }
});

test("reads the wording stores print on their product pages", () => {
  const now = new Date("2026-12-26T12:00:00Z");
  const cases: [string, ReturnType<typeof eta>][] = [
    ["Estimated Delivery: Jan 06 - 11", eta("2027-01-06", "2027-01-11")],
    ["Estimated between Fri, Jan 8 and Tue, Jan 12 to K1A 0B1", eta("2027-01-08", "2027-01-12")],
    ["Estimated between Fri, 8 Jan and Tue, 12 Jan to SW1A 1AA", eta("2027-01-08", "2027-01-12")],
    ["Arrives soon! Get it by 01–08 Jan if you order today", eta("2027-01-01", "2027-01-08")],
    ["FREE delivery Tuesday, January 6 on your first order", eta("2027-01-06")],
    ["$12.99 delivery December 30 - January 4", eta("2026-12-30", "2027-01-04")],
    ["Get it Tue 5 - Thu 7 Jan", eta("2027-01-05", "2027-01-07")],
    ["Arrives by Tuesday", eta("2026-12-29")]
  ];
  for (const [text, expected] of cases) assert.deepEqual(parseDelivery(text, now), expected, text);
  assert.equal(parseDelivery("Delivery 2 Jan and 9 Jan", now), null);
});

test("reads delivery dates in the store page's own language", () => {
  const now = new Date("2026-12-26T12:00:00Z");
  const range = eta("2027-01-05", "2027-01-08");
  const cases: [string, string, ReturnType<typeof eta>][] = [
    ["fr", "Livraison GRATUITE mar. 5 janv. - ven. 8 janv.", range], ["fr-CA", "Livraison entre le mar. 5 janv. et le ven. 8 janv.", range],
    ["fr", "Livraison mar. 5 janv. - ven. 8 janvier Deliver to Ottawa", range], ["fr", "Livraison demain", eta("2026-12-27")], ["de-DE", "Lieferung Dienstag, 5. Januar - Freitag, 8. Januar", range],
    ["de", "Lieferung zwischen Di, 5. Jan und Fr, 8. Jan nach 10115", range], ["de", "Lieferung 05.01. - 08.01.", range],
    ["es", "Entrega entre el mar. 5 ene. y el vie. 8 ene.", range], ["es-MX", "Entrega GRATIS del 5 al 8 de enero", range],
    ["it", "Consegna prevista tra mar 5 gen e ven 8 gen", range], ["pt-BR", "Entrega 5 - 8 de jan.", range],
    ["nl", "Bezorging dinsdag 5 januari - vrijdag 8 januari", range], ["sv", "Leverans 5 januari - 8 januari", range],
    ["pl", "Dostawa 5 stycznia - 8 stycznia", range], ["tr", "Teslimat 5 Ocak - 8 Ocak", range],
    ["ru", "Доставка 5 января - 8 января", range], ["ja", "お届け日 1月5日(火)～1月8日(金)", range], ["ja", "配送 1月5日～8日", range],
    ["ko", "1월 5일 - 1월 8일 도착 예정", range], ["ar", "التوصيل ٥ يناير - ٨ يناير", range]
  ];
  for (const [language, text, expected] of cases) {
    assert.deepEqual(parseDelivery(text, now, { timeZone: "UTC", languages: [language] }), expected, language + ": " + text);
  }
  assert.equal(parseDelivery("Livraison sous 3 jours ouvrés", now, { languages: ["fr"] }), null);
});

test("uses the store's own calendar day", () => {
  const now = new Date("2026-12-25T21:00:00Z"); // 26 December in India, still Christmas Day in Canada
  assert.deepEqual(parseDelivery("Delivery today", now), eta("2026-12-26"));
  assert.deepEqual(parseDelivery("Delivery today", now, { timeZone: storeTimeZone("amazon-ca", "Asia/Kolkata", now) }), eta("2026-12-25"));
  assert.equal(storeTimeZone("amazon-ca", "America/Vancouver", now), "America/Vancouver");
  assert.equal(storeTimeZone("amazon", "America/Toronto", now), "Asia/Kolkata");
  assert.equal(storeTimeZone("web:walmart.ca", "Asia/Kolkata", now), "America/Toronto");
  assert.equal(storeTimeZone("web:aliexpress.com", "Europe/Paris", now), "Europe/Paris");
});

test("matches a cart line to its product page across link styles", () => {
  const same: [Parameters<typeof productIdentity>[1], string, string][] = [
    ["web:aliexpress.com", "https://www.aliexpress.com/item/1005009867517367.html", "https://fr.aliexpress.com/item/1005009867517367.html?spm=a2g"],
    ["amazon-ca", "https://www.amazon.ca/dp/B09Z445488", "https://www.amazon.ca/Echo-Show/dp/B09Z445488/ref=sr_1_1"],
    ["web:amazon.fr", "https://www.amazon.fr/gp/product/B09Z445488", "https://www.amazon.fr/-/en/Echo/dp/B09Z445488"],
    ["web:ikea.com~ca", "https://www.ikea.com/ca/en/p/-70437814", "https://www.ikea.com/ca/en/p/barlast-floor-lamp-s70437814/"],
    ["web:etsy.com", "https://www.etsy.com/listing/1821827135/mug", "https://www.etsy.com/ca/listing/1821827135/stoneware-mug-202601"],
    ["temu", "https://www.temu.com/goods.html?goods_id=601099512345678&sku_id=17592186044416", "https://www.temu.com/a-lamp-g-601099512345678.html"],
    ["web:teashop.in", "https://teashop.in/products/green-tea", "https://www.teashop.in/collections/all/products/green-tea?variant=1"]
  ];
  for (const [store, cart, page] of same) {
    assert.ok(productIdentity(cart, store), cart);
    assert.equal(productIdentity(cart, store), productIdentity(page, store), store);
  }
  assert.notEqual(productIdentity("https://teashop.in/products/green-tea", "web:teashop.in"), productIdentity("https://teashop.in/products/black-tea", "web:teashop.in"));
  assert.equal(productIdentity("https://www.etsy.com/", "web:etsy.com"), null);
});

test("strips referral and destination parameters and limits retailer links", () => {
  assert.equal(productUrl("https://www.amazon.in/prefix/dp/B01ABCDEF1?tag=ref#random", "amazon"),
    "https://www.amazon.in/dp/B01ABCDEF1");
  assert.equal(productUrl("https://www.amazon.in/gp/cart/view.html", "amazon"), null);
  assert.equal(productUrl("https://www.amazon.in.evil.invalid/dp/B01ABCDEF1", "amazon"), null);
  assert.equal(productUrl("https://www.flipkart.com/phone/p/itma1?pid=mobtest123&ref=cart&pincode=110001", "flipkart"),
    "https://www.flipkart.com/phone/p/itma1?pid=MOBTEST123");
  assert.equal(productUrl("https://www.flipkart.com/phone/p/itma1?pid=invalid%20value", "flipkart"),
    "https://www.flipkart.com/phone/p/itma1");
  assert.equal(productUrl("https://www.myntra.com/Casual-Shoes/Brand+Name/Test-Sneakers/123456/buy?mini=true&skuId=789#details", "myntra"),
    "https://www.myntra.com/Casual-Shoes/Brand+Name/Test-Sneakers/123456/buy");
  assert.equal(productUrl("https://www.myntra.com.evil.invalid/Casual-Shoes/Brand+Name/Test-Sneakers/123456/buy", "myntra"), null);
});

test("only accepts HTTPS product images from the matching retailer", () => {
  assert.equal(productImageUrl("https://m.media-amazon.com/images/I/item.jpg?tag=tracking#fragment", "amazon"),
    "https://m.media-amazon.com/images/I/item.jpg");
  assert.equal(productImageUrl("https://m.media-amazon.com/images/W/MEDIAX_123/item._AC_SX80_.jpg?ref=cart", "amazon"),
    "https://m.media-amazon.com/images/W/MEDIAX_123/item._AC_SX80_.jpg");
  assert.equal(productImageUrl("https://m.media-amazon.com/images/G/01/logo.png", "amazon"), null);
  assert.equal(productImageUrl("https://m.media-amazon.com.evil.invalid/images/I/item.jpg", "amazon"), null);
  assert.equal(productImageUrl("https://assets.myntassets.com/assets/images/product.png", "nykaa"), null);
  assert.equal(productImageUrl("https://rukminim2.flixcart.com/image/128/128/product.jpeg?q=70", "flipkart"),
    "https://rukminim2.flixcart.com/image/128/128/product.jpeg");
  assert.equal(productImageUrl("https://images.meesho.com/images/products/123456789/shoes_512.webp?width=256", "meesho"),
    "https://images.meesho.com/images/products/123456789/shoes_512.webp");
  assert.equal(productImageUrl("https://images.meesho.com/images/marketing/mall-badge.png", "meesho"), null);
});

test("matches a page's date to a cart line with an option only when the link names that option", () => {
  const path = "/products/65402086-kinder-happy-hippo-hazelnut-biscuit-bars-pack-of-10-x";
  // Desertcart gives each flavor and pack size its own product number.
  for (const [store, host] of [["web:desertcart.com~ca", "canada.desertcart.com"], ["web:desertcart.com", "www.desertcart.com"],
    ["desertcart", "www.desertcart.in"], ["web:desertcart.co.uk", "www.desertcart.co.uk"]] as [CartStore, string][]) {
    const url = "https://" + host + path;
    assert.equal(deliveryProductIdentity(url, store, "Size: 5 Count Pack Of 10"), "#65402086", store);
    assert.equal(deliveryProductIdentity(url, store, "Size: 5 Count Pack Of 10"), deliveryProductIdentity(url, store), store);
  }
  // One listing covers every option here, so the page may be showing another option's date.
  assert.equal(deliveryProductIdentity("https://www.etsy.com/listing/1821827135/mug", "web:etsy.com", "Blue"), null);
  assert.equal(deliveryProductIdentity("https://notdesertcart.com" + path, "web:notdesertcart.com", "Size: 5"), null);
});
