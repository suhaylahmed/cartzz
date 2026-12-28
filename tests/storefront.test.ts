import assert from "node:assert/strict";
import { test } from "node:test";
import { describesProduct, isAddLabel, isCartLabel, isCartLinkPath, isGoodsLinkPath, isGoodsPrice, isProductLinkPath, sameSite } from "../extension/generic/storefront";

test("a shop's own cart address is told apart from pages that are only named after one", () => {
  for (const path of ["/cart", "/cart/", "/en-us/cart", "/ca/en/cart", "/uae-en/cart/", "/shop/bag", "/basket", "/checkout/cart/", "/shopping_cart",
    "/p/shoppingcart/index.html", "/in/en/shoppingcart/", "/warenkorb", "/cart.html", "/CheckoutCartDisplayView"]) assert.ok(isCartLinkPath(path), path);
  for (const path of ["/carthistory.html", "/wiki/Cart", "/bags", "/bagels", "/collections/bag", "/collections/bags", "/docs/api/cart", "/acme/cart",
    "/acme/shop/tree/main/cart", "/blog/abandoned-cart", "/pages/cart-support", "/product-category/cart-and-checkout", "/"]) assert.ok(!isCartLinkPath(path), path);
});

test("cart controls are told apart from words about carts", () => {
  for (const label of ["Cart", "View cart", "Open cart", "Shopping Bag", "Cart (0 items)", "Cart 0", "Shopping cart, 0items.", "Bag (0) Toggle Bag",
    "0 items in your shopping bag", "undefined items in cart", "Warenkorb", "Panier (2)", "Корзина", "Your basket is empty"]) assert.ok(isCartLabel(label), label);
  for (const label of ["Cart abandonment", "Cartoons", "Bag policy", "Shopping", "Basketball", "Bag charms", "Recover carts", ""]) assert.ok(!isCartLabel(label), label);
  assert.ok(isAddLabel("Add to basket"));
  assert.ok(!isAddLabel("Add to Chrome"));
});

test("product links need a product after the section name", () => {
  for (const path of ["/en-ca/collections/bags", "/p/blue-mug", "/dp/B0TEST"]) assert.ok(isGoodsLinkPath(path), path);
  for (const path of ["/products/steel-kettle", "/product/6558"]) assert.ok(isProductLinkPath(path) && !isGoodsLinkPath(path), path);
  for (const path of ["/products", "/product/", "/productivity/tips", "/pricing", "/shipping/rates"]) {
    assert.ok(!isProductLinkPath(path) && !isGoodsLinkPath(path), path);
  }
});

test("a product's price is told apart from a subscription's", () => {
  for (const text of ["Steel Kettle ₹1,899", "$24.99", "12,99 €", "149 kr", "CHF 20.00", "Was $30 Now $20 Free returns"]) assert.ok(isGoodsPrice(text), text);
  for (const text of ["$12 per user", "Pro $13.33/month", "€8 / seat", "$99 billed annually", "£5 a month", "Team chat", "Version 5", "TOP 10", "RTX 4090"]) assert.ok(!isGoodsPrice(text), text);
});

test("only product data counts as goods, not an offer inside something else", () => {
  const offers = { "@type": "Offer", price: "10", priceCurrency: "USD" };
  assert.ok(describesProduct({ "@type": "Product", name: "Mug", offers }));
  assert.ok(describesProduct({ "@graph": [{ "@type": "WebPage" }, { "@type": ["Product"], offers }] }));
  assert.ok(describesProduct([{ "@type": "http://schema.org/ProductGroup" }]));
  assert.ok(describesProduct({ "@type": "ItemList", itemListElement: [{ "@type": "ListItem", item: { "@type": "Product" } }] }));
  for (const type of ["SoftwareApplication", "WebApplication", "Service", "Organization", "Course", "Event", "Store"]) {
    assert.ok(!describesProduct({ "@type": type, offers }), type);
  }
  assert.ok(!describesProduct({ "@type": ["SoftwareApplication", "Product"], offers }));
  assert.ok(!describesProduct(null));
});

test("links count only on the shop's own site", () => {
  assert.ok(sameSite("www.shop.com", "shop.com"));
  assert.ok(sameSite("checkout.shop.com", "www.shop.com"));
  assert.ok(!sameSite("www.unarco.com", "en.wikipedia.org"));
  assert.ok(!sameSite("notshop.com", "shop.com"));
});
