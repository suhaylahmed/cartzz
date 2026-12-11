"use client";

import NumberFlow, { type NumberFlowProps } from "@number-flow/react";
import { majorAmount } from "@/lib/money";
import { minorDigits } from "@/lib/web-stores";

const transformTiming = { duration: 280, easing: "cubic-bezier(0.16, 1, 0.3, 1)" };
const opacityTiming = { duration: 160, easing: "ease-out" };

export function AnimatedNumber({ value, locales = "en-IN", ...props }: Pick<NumberFlowProps,
  "value" | "locales" | "format" | "prefix" | "suffix">) {
  return <NumberFlow value={value} locales={locales} trend={0} respectMotionPreference
    transformTiming={transformTiming} opacityTiming={opacityTiming} {...props} />;
}

export function AnimatedMoney({ minor, currency = "INR", minimumFractionDigits = 0,
  maximumFractionDigits = 2, currencyDisplay = currency === "INR" ? "symbol" : "code" }: {
  minor: number; currency?: string; minimumFractionDigits?: number;
  maximumFractionDigits?: number; currencyDisplay?: Intl.NumberFormatOptions["currencyDisplay"];
}) {
  const digits = minorDigits(currency);
  return <AnimatedNumber value={majorAmount(minor, currency)} locales={currency === "INR" ? "en-IN" : "en-US"}
    format={{ style: "currency", currency, currencyDisplay, minimumFractionDigits: Math.min(minimumFractionDigits, digits),
      maximumFractionDigits: Math.min(maximumFractionDigits, digits) }} />;
}
