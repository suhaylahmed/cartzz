import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDelivery } from "../lib/delivery";
import { productImageUrl, productUrl } from "../lib/cart";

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
