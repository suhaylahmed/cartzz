"use client";

import { ArrowRight, Banknote, Coins, IndianRupee } from "lucide-react";

/** Opens the price agent. Rupee coins and notes drift up from the button on hover or keyboard focus. */
export function DealsButton({ onClick, label, className = "" }: { onClick: () => void; label: string; className?: string }) {
  return <button type="button" className={"deals-button " + className} onClick={onClick} aria-label={label}>
    <span className="deals-coin" aria-hidden="true"><IndianRupee size={14} strokeWidth={2.6} /></span>
    <span className="deals-label">Find better deals</span>
    <ArrowRight size={16} className="deals-go" aria-hidden="true" />
    <span className="deals-float" aria-hidden="true">
      <Banknote size={19} /><Coins size={17} /><IndianRupee size={16} /><Banknote size={17} /><Coins size={18} />
    </span>
  </button>;
}
