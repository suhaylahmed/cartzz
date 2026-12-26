import type { CartStore, Item } from "./cart";
import type { ComparisonMode } from "./comparison";

type TryProduct = {
  store: CartStore;
  retailer: string;
  item: Item & { url: string; imageUrl: string };
  suggested: ComparisonMode;
};

const products = [
  {
    id: "sony-wh-1000xm5", store: "web:bestbuy.ca", retailer: "Best Buy", suggested: "exact",
    name: "Sony WH-1000XM5 Wireless Headphones", variant: "Black",
    url: "https://www.bestbuy.ca/en-ca/product/sony-wh-1000xm5-over-ear-noise-cancelling-bluetooth-headphones-black/16162187",
  },
  {
    id: "logitech-m185", store: "web:walmart.ca", retailer: "Walmart", suggested: "exact",
    name: "Logitech M185 Wireless Mouse", variant: "Grey",
    url: "https://www.walmart.ca/en/ip/Logitech-M185-Wireless-Mouse/6000195939151",
  },
  {
    id: "echo-dot-5", store: "amazon-ca", retailer: "Amazon", suggested: "similar",
    name: "Amazon Echo Dot 5th Gen Smart Speaker", variant: "Charcoal",
    url: "https://www.amazon.ca/dp/B09B8V1LZ3",
  },
  {
    id: "ikea-barlast", store: "web:ikea.com~ca", retailer: "IKEA", suggested: "similar",
    name: "IKEA BARLAST Floor Lamp", variant: "Black and white · 150 cm",
    url: "https://www.ikea.com/ca/en/p/barlast-floor-lamp-black-white-70437814/",
  },
] as const;

export const tryProducts: readonly TryProduct[] = products.map(({ id, store, retailer, suggested, name, variant, url }) => ({
  store, retailer, suggested,
  item: { key: id, name, variant, url, imageUrl: `/try-products/${id}.webp`, pricePaise: null, priceCurrency: "CAD", quantity: 1, delivery: null },
}));
