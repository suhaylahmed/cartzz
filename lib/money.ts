import { storeCurrency, type Cart, type PriceCurrency } from "./cart";
import { minorDigits } from "./web-stores.ts";

/** Amounts are stored in the currency's minor unit: paise, cents, or whole yen. */
export function majorAmount(minor: number, currency: string = "INR") {
  return minor / 10 ** minorDigits(currency);
}

export function formatMoney(minor: number, currency: PriceCurrency = "INR", minimumFractionDigits = 0) {
  const digits = minorDigits(currency);
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency", currency, currencyDisplay: currency === "INR" ? "symbol" : "code",
    minimumFractionDigits: Math.min(minimumFractionDigits, digits), maximumFractionDigits: digits
  }).format(majorAmount(minor, currency));
}

export function cartTotals(carts: readonly Pick<Cart, "store" | "items">[]) {
  const amounts = new Map<PriceCurrency, number>();
  let units = 0;
  let unpricedUnits = 0;
  for (const cart of carts) {
    for (const item of cart.items) {
      units += item.quantity;
      if (item.pricePaise === null) { unpricedUnits += item.quantity; continue; }
      const currency = item.priceCurrency ?? storeCurrency(cart.store);
      amounts.set(currency, (amounts.get(currency) ?? 0) + item.pricePaise * item.quantity);
    }
  }
  return { units, unpricedUnits, subtotal: [...amounts].map(([currency, amount]) => ({ currency, amount })) };
}
