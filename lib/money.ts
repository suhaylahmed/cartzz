import type { PriceCurrency } from "./cart";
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
