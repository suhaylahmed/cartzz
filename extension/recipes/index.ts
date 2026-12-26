import { webDomain, type Recipe, type WebStoreId } from "../../lib/web-stores";
import { adidas, bestBuyCanada, bestBuyUs, sephoraAsiaPacific, sephoraEurope, sephoraLatinAmerica, sephoraNorthAmerica, sephoraUk } from "./retail";

// Selectors taken from the stores' live guest carts (December 2026). AliExpress draws product photos as CSS
// backgrounds and loads long carts as the shopper scrolls, so its "Cart (3)" title must agree with the rows read.
const aliexpress: Recipe = {
  version: 1,
  root: ".cart-list",
  rows: ".cart-product",
  empty: ".cart-empty-wrap",
  count: ".cart-header-title",
  fields: {
    name: ".cart-product-name-title", link: ".cart-product-name-title", variant: ".cart-product-sku .skuStr",
    qty: ".comet-v2-input-number-input", price: ".cart-product-block-price-wrapper", image: ".cart-product-img"
  }
};

/** Recipes shipped with the extension, keyed by registrable domain and shared by all of a store's countries. */
const recipes: Record<string, Recipe> = {
  "bestbuy.com": bestBuyUs,
  "bestbuy.ca": bestBuyCanada,
  "sephora.com": sephoraNorthAmerica,
  "sephora.co.uk": sephoraUk,
  "sephora.com.br": sephoraLatinAmerica,
  "sephora.com.mx": sephoraLatinAmerica,
  "aliexpress.com": aliexpress,
  "aliexpress.us": aliexpress,
  "etsy.com": {
    version: 1,
    // Lines are grouped by shop. Suggestions sit outside this element.
    root: "[data-multi-shop-cart]",
    rows: "div:has(> div > a > img[data-selector='listing-thumbnail'])",
    fields: {
      name: "a[data-listing-title]", link: "a[data-listing-title]", variant: "[data-cart-list-variations] .wt-badge",
      qty: "select[name='listing-quantity']", qtyDefault: 1, image: "img[data-selector='listing-thumbnail']"
    }
  },
  "ikea.com": {
    version: 1,
    root: "main",
    rows: "[itemtype$='schema.org/Product']",
    empty: "[class*='emptyCartContainer']",
    badge: "[class*='shopping-cart-badge']",
    // Recommendations use the same tiles but have no remove button beside the add button.
    saved: {
      rows: "main [class*='_gridItem_']:has([class*='buttonContainer'] button + button)",
      fields: { name: "h2", link: "h2 a[href]", qty: "p", image: "img[itemprop=image]" }
    },
    fields: {
      // The article number is the same in every language. The heading holds the range name and the description.
      key: "[class*='product-identifier__value']", name: "h2", link: "h2 a[href]",
      qty: "input[class*='quantity-stepper__input']", image: "img[itemprop=image]"
    }
  }
};

/** Recipes shared by the many national domains of one retailer. */
const families: [RegExp, Recipe][] = [
  [/^adidas\./, adidas],
  [/^sephora\.(?:com\.au|nz|sg|my|co\.th|co\.id|ph|hk)$/, sephoraAsiaPacific],
  [/^sephora\.(?:[a-z]{2}|com\.tr)$/, sephoraEurope]
];

export function bundledRecipe(store: WebStoreId): Recipe | null {
  const domain = webDomain(store);
  return recipes[domain] ?? families.find(([pattern]) => pattern.test(domain))?.[1] ?? null;
}
