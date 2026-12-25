"use client";

import { ArrowRight, Banknote, Coins, IndianRupee } from "lucide-react";

const compareLabel = "Find better deals";

/** Opens the price agent. Rupee coins and notes drift up from the button on hover or keyboard focus. */
export function DealsButton({ onClick, productName, className = "" }: { onClick: () => void; productName: string; className?: string }) {
  return <button type="button" className={"deals-button " + className} onClick={onClick} aria-label={compareLabel + " for " + productName}>
    <span className="deals-coin" aria-hidden="true"><IndianRupee size={14} strokeWidth={2.6} /></span>
    <span className="deals-label">{compareLabel}</span>
    <ArrowRight size={16} className="deals-go" aria-hidden="true" />
    <span className="deals-float" aria-hidden="true">
      <Banknote size={19} /><Coins size={17} /><IndianRupee size={16} /><Banknote size={17} /><Coins size={18} />
    </span>
  </button>;
}
