// Sample carts for the landing page: stores people know worldwide, real product photos, and prices in the visitor's currency.
import type { CartStore } from "@/lib/cart";

/** Best-known first. Short names, without the market that the catalog adds. */
export const worldStores = [
  { id: "amazon-us", name: "Amazon" }, { id: "ebay", name: "eBay" }, { id: "walmart", name: "Walmart" }, { id: "nike", name: "Nike" },
  { id: "ikea", name: "IKEA" }, { id: "target", name: "Target" }, { id: "etsy", name: "Etsy" }, { id: "aliexpress", name: "AliExpress" }
].map(({ id, name }) => ({ name, id: (["amazon-us", "ebay", "nike"].includes(id) ? id : `web:${id}.com`) as CartStore }));

export type Photo = "sneaker" | "headphones" | "lamp" | "lipstick" | "shirt" | "watch" | "mug" | "tote";
export type SampleItem = { photo: Photo; name: string; store: string; usd: number; when: string; soon?: boolean };
export const sampleItems: SampleItem[] = [
  { photo: "sneaker", name: "Retro Running Shoes", store: "Nike", usd: 129, when: "Tomorrow", soon: true },
  { photo: "headphones", name: "Wireless ANC Headphones", store: "Amazon", usd: 179, when: "Sat, 23 Nov", soon: true },
  { photo: "lamp", name: "Studio Desk Lamp", store: "IKEA", usd: 39, when: "25–27 Nov" },
  { photo: "lipstick", name: "Matte Lip Colour", store: "Target", usd: 14, when: "26 Nov" },
  { photo: "shirt", name: "Linen Relaxed Shirt", store: "Walmart", usd: 32, when: "Tomorrow", soon: true },
  { photo: "watch", name: "Chronograph Watch", store: "eBay", usd: 148, when: "24–26 Nov" },
  { photo: "mug", name: "Enamel Coffee Mug", store: "Amazon", usd: 18, when: "Sat, 23 Nov", soon: true },
  { photo: "tote", name: "Linen Tote Bag", store: "Walmart", usd: 15, when: "26 Nov" }
];
export const sample = (photo: Photo) => sampleItems.find(item => item.photo === photo)!;
export const worldStore = (name: string) => worldStores.find(store => store.name === name)!;

// Rough multiples of the dollar price. These are illustrations, so they don't follow live exchange rates.
const multiples = { USD: 1, INR: 85, GBP: .8, EUR: .95, CHF: .9, CAD: 1.4, AUD: 1.5, NZD: 1.7, SGD: 1.35, AED: 3.7, SAR: 3.75, JPY: 150 };
export type SampleCurrency = keyof typeof multiples;

const zones: Partial<Record<SampleCurrency, RegExp>> = {
  INR: /^Asia\/(Kolkata|Calcutta)$/,
  GBP: /^Europe\/(London|Belfast|Jersey|Guernsey|Isle_of_Man)$/,
  EUR: /^Europe\/(Amsterdam|Athens|Berlin|Bratislava|Brussels|Busingen|Dublin|Helsinki|Lisbon|Ljubljana|Luxembourg|Madrid|Malta|Paris|Riga|Rome|Tallinn|Vienna|Vilnius|Zagreb)$|^Asia\/Nicosia$|^Atlantic\/(Canary|Madeira|Azores)$/,
  CHF: /^Europe\/Zurich$/,
  CAD: /^America\/(Toronto|Montreal|Vancouver|Edmonton|Calgary|Winnipeg|Regina|Halifax|Moncton|St_Johns|Whitehorse|Yellowknife|Iqaluit)$|^Canada\//,
  AUD: /^Australia\//,
  NZD: /^Pacific\/Auckland$/,
  SGD: /^Asia\/Singapore$/,
  AED: /^Asia\/Dubai$/,
  SAR: /^Asia\/Riyadh$/,
  JPY: /^Asia\/Tokyo$/
};

/** Reads the device's time zone, which needs no permission or lookup. Anywhere not listed sees dollars. */
export function regionCurrency(timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone): SampleCurrency {
  return (Object.keys(zones) as SampleCurrency[]).find(currency => zones[currency]!.test(timeZone ?? "")) ?? "USD";
}

/** A believable shelf price: 10,999 rather than 10,965. Dollar prices stay as written. */
export function samplePrice(usd: number, currency: SampleCurrency) {
  const value = usd * multiples[currency];
  if (currency === "USD" || value < 100) return Math.round(value);
  const step = value < 1000 ? 10 : 100;
  return Math.ceil(value / step) * step - (currency === "JPY" ? 0 : 1);
}

export function sampleTotal(items: readonly SampleItem[], currency: SampleCurrency) {
  return items.reduce((sum, item) => sum + samplePrice(item.usd, currency), 0);
}

export function formatSample(amount: number, currency: SampleCurrency) {
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en", { style: "currency", currency, currencyDisplay: "narrowSymbol",
    maximumFractionDigits: 0 }).format(amount);
}
