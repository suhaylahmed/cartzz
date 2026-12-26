"use client";

import { ArrowRight, Tag } from "lucide-react";

const compareLabel = "Find better deals";

export function DealsButton({ onClick, productName, className = "" }: { onClick: () => void; productName: string; className?: string }) {
  return <button type="button" className={"deals-button " + className} onClick={onClick} aria-label={compareLabel + " for " + productName}>
    <span className="deals-icon" aria-hidden="true"><Tag size={15} strokeWidth={2.2} /></span>
    <span className="deals-label">{compareLabel}</span>
    <ArrowRight size={16} className="deals-go" aria-hidden="true" />
  </button>;
}
