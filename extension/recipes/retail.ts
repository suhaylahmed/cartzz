import type { Recipe } from "../../lib/web-stores";

// Selectors and price rules taken from guest carts on each store's live site (December 2026).

/**
 * Adidas uses one cart in the Americas, Europe and Asia-Pacific. After an edit it shows the old quantity for some
 * seconds, so the units in its heading must agree with the lines. South Africa, Hungary, Romania, Hong Kong and the
 * Gulf run a different cart that is left to the heuristic.
 */
export const adidas: Recipe = {
  version: 1,
  owns: "[data-auto-id^='glass-cart']",
  rows: "[data-auto-id='glass-cart-line-item']",
  empty: "[data-auto-id='glass-cart-empty-title']",
  units: "[data-auto-id='glass-cart-total-quantity']",
  badge: "[data-auto-id='cart-count']",
  fields: {
    // The element's id ends in the article and size, as in B75806_610.
    key: "[data-auto-id='glass-cart-line-item-quantity'][id]", keyAttr: "id",
    name: "[data-auto-id='glass-cart-line-item-name']", link: "a[href*='.html']",
    variant: "[data-auto-id='cart-line-item-attribute-color'], [data-auto-id='glass-cart-line-item-attributes']",
    qty: "select[data-auto-id='glass-cart-line-item-quantity-dropdown']",
    price: "[data-auto-id='glass-cart-line-item-price']", salePrice: "[data-auto-id='glass-cart-line-item-price'] .gl-price-item--sale",
    priceIsTotal: true, image: "img[data-auto-id='glass-cart-line-item-image']"
  }
};

/** Best Buy US once showed "Your cart is empty" for a cart that held two items, while its header still counted them. */
export const bestBuyUs: Recipe = {
  version: 1,
  owns: "#cartApp",
  root: "#cartApp",
  rows: ".item-list section.card[data-test-lineitemid]",
  empty: ".empty-cart-redesign",
  emptyNeedsBadge: true,
  loading: ".page-spinner:not(.page-spinner--out)",
  badge: "a[data-lid='hdr_carticon']",
  fields: {
    keyAttr: "data-test-lineitemid", name: "a[id^='cart-']", link: "a[id^='cart-']",
    qty: "select[data-testid='cart-item-quantity__native-select']",
    price: "[data-testid='cart-item__price']", salePrice: "[data-testid='cart-item__price'] .price-block__primary-price", priceIsTotal: true
  }
};

export const bestBuyCanada: Recipe = {
  version: 1,
  owns: "[data-automation='x-basket']",
  rows: "[data-sku]:has([data-automation='lineitem-parentproduct'])",
  badge: "[data-automation='x-basket']",
  fields: {
    keyAttr: "data-sku", name: "[data-automation='product-name']", link: "a[href*='/product/'], a[href*='/produit/']",
    qty: "input[name='quantity']", price: "[data-automation='product-price']", image: "img[itemprop='image']"
  }
};

/** The United States and Canada share one basket page. The language menu tells which country's dollars it shows. */
export const sephoraNorthAmerica: Recipe = {
  version: 1,
  owns: "[data-at='basket_header'], [data-at='empty_basket_message'], [data-at='product_refinement']",
  // Free samples have no quantity.
  rows: "[data-at='product_refinement']:has([data-at='sku_qty'])",
  empty: "[data-at='empty_basket_message']",
  badge: "[data-at='basket_count']",
  currencies: [{ selector: "[data-at='current_country'][aria-label*='Canada']", currency: "CAD" }],
  fields: {
    key: "select[data-at='sku_qty'][id]", keyAttr: "id",
    brand: "[data-at='bsk_sku_brand']", name: "[data-at='bsk_sku_name']", link: "a[href*='/product/']",
    variant: "[data-at='item_variation_type']", qty: "select[data-at='sku_qty']", price: "[data-at='bsk_sku_price']", priceIsTotal: true
  }
};

/** A price per 100 g comes before the line's price. */
export const sephoraEurope: Recipe = {
  version: 1,
  owns: ".pt_cart",
  rows: ".cart-items .grid-item[data-productid]",
  empty: ".cart-empty-msg",
  badge: "[data-testid='header__btn__cart']",
  fields: {
    keyAttr: "data-productid", brand: ".product-item-title .brand", name: ".product-item-title .name", link: ".product-item-title .name a",
    variant: ".details .value", qty: "select.qty-selector, input.js-qt-input-ply", price: ".product-sales-price", priceIsTotal: true
  }
};

export const sephoraUk: Recipe = {
  version: 1,
  owns: ".bagItem, #emptybasket",
  rows: ".bagItem",
  empty: "#emptybasket",
  badge: ".count-badge",
  fields: {
    // The name holds the store's own line number, as in basketqty[12345].
    key: "select.qty", keyAttr: "name", name: "a.product-title", link: "a.product-title",
    qty: "select.qty", price: ".total-price", priceIsTotal: true
  }
};

export const sephoraAsiaPacific: Recipe = {
  version: 1,
  owns: ".cart-line-item, .cart-empty-line-items",
  rows: ".cart-line-item",
  empty: ".cart-empty-line-items",
  badge: ".cart-link .count",
  fields: {
    brand: ".brand-name", name: "a.product-name", link: "a.product-name", variant: ".variant-container select",
    qty: ".qty-container select", price: ".price-container.variant-price"
  }
};

export const sephoraLatinAmerica: Recipe = {
  version: 1,
  owns: ".grid-item[data-uuid], .cart-empty",
  rows: ".grid-item[data-uuid]",
  empty: ".cart-empty",
  fields: {
    key: ".remove-item-btn[data-sku]", keyAttr: "data-sku",
    brand: "[data-auto-id='link-product-title']", name: "[data-auto-id='link-product-name']", link: "[data-auto-id='link-product-name'] a",
    variant: ".details .value", qty: "input[data-auto-id='input-amount-product']", price: "[data-auto-id='span-unit-price']"
  }
};
