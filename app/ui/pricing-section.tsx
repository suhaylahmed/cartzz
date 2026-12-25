"use client";

import { ArrowRight, Bell, CalendarDays, Check, History, LayoutGrid, ListFilter, Search, ShoppingBag, Sparkles } from "lucide-react";
import { useState } from "react";
import { AnimatedNumber } from "@/components/ui/number-flow";

const plans = [
  {
    id: "free",
    name: "Free",
    description: "Keep all your carts and delivery dates together.",
    prices: { monthly: 0, yearly: 0 },
    highlights: [
      { icon: ShoppingBag, label: "Sync carts from four retailers" },
      { icon: CalendarDays, label: "See expected delivery dates" },
      { icon: History, label: "Review cart changes by day" }
    ],
    includes: ["Search and sort your carts", "View carts on your phone", "Pause sync for any store"],
    includesLabel: "Also included"
  },
  {
    id: "plus",
    name: "Plus",
    description: "Track the products you’re waiting to buy.",
    prices: { monthly: 149, yearly: 1490 },
    featured: true,
    highlights: [
      { icon: Bell, label: "Price-drop alerts" },
      { icon: History, label: "Product price history" },
      { icon: ListFilter, label: "Custom watchlists" }
    ],
    includes: ["Set a target price", "Choose which alerts you receive", "Organize items into lists"],
    includesLabel: "Everything in Free, plus"
  },
  {
    id: "pro",
    name: "Pro",
    description: "Compare more options before a big purchase.",
    prices: { monthly: 299, yearly: 2990 },
    highlights: [
      { icon: Search, label: "Advanced price comparisons" },
      { icon: LayoutGrid, label: "Side-by-side shortlists" },
      { icon: Sparkles, label: "Saved product research" }
    ],
    includes: ["Track more products", "Compare across retailers", "Revisit past comparisons"],
    includesLabel: "Everything in Plus, plus"
  }
];

const periods = [{ id: "monthly", label: "Monthly" }, { id: "yearly", label: "Yearly" }] as const;
const priceFormat = {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0
} as const;

type PricingProps = { demo: boolean; admin: boolean; busy: boolean; problem: string; onStart: () => void };

export function PricingSection({ demo, admin, busy, problem, onStart }: PricingProps) {
  const [period, setPeriod] = useState<"monthly" | "yearly">("monthly");

  return (
    <section className="lp-section lp-pricing" id="pricing" aria-labelledby="pricing-title">
      <div className="lp-pricing-backdrop">
        <header className="lp-head">
          <span className="lp-eyebrow">Pricing</span>
          <h2 id="pricing-title">A plan for <strong>how you shop.</strong></h2>
          <p>Start with all your carts in one place. Preview plans for tracking prices and comparing products.</p>
        </header>

        <div className="lp-pricing-period" role="group" aria-label="Billing period">
          {periods.map(({ id, label }) => (
            <button key={id} type="button" className={`button ${period === id ? "primary" : "ghost"}`}
              aria-pressed={period === id} onClick={() => setPeriod(id)}>
              {label}
              {id === "yearly" && <span className="lp-pricing-saving">Save 17%</span>}
            </button>
          ))}
        </div>

        <div className="lp-pricing-grid">
          {plans.map(plan => {
            const available = plan.id === "free";
            return (
              <article key={plan.id} className={`lp-price-card${plan.featured ? " is-featured" : ""}`}
                aria-labelledby={`price-${plan.id}`}>
                <div className="lp-price-name">
                  <h3 id={`price-${plan.id}`}>{plan.name}</h3>
                  {plan.featured && <span>Paid preview</span>}
                </div>
                <p className="lp-price-description">{plan.description}</p>
                <p className="lp-price-amount" aria-live={available ? undefined : "polite"} aria-atomic="true">
                  <strong><AnimatedNumber value={plan.prices[period]} format={priceFormat} /></strong>
                  <span>{available ? "No subscription" : period === "yearly" ? "/ year" : "/ month"}</span>
                </p>
                <div className="lp-price-action">
                  {available ? (
                    <>
                      <button type="button" className="button primary lp-shine" disabled={busy} onClick={onStart}>
                        {busy ? "Opening…" : admin ? "Admin sign in" : demo ? "Open dashboard" : "Get started"} <ArrowRight size={16} aria-hidden="true" />
                      </button>
                      {problem && <p className="notice error lp-pricing-error" role="alert">{problem}</p>}
                    </>
                  ) : (
                    <button type="button" className="button outline" disabled>Preview only</button>
                  )}
                </div>
                <ul className="lp-price-highlights">
                  {plan.highlights.map(({ icon: Icon, label }) => (
                    <li key={label}><Icon size={17} aria-hidden="true" />{label}</li>
                  ))}
                </ul>
                <div className="lp-price-includes">
                  <h4>{plan.includesLabel}</h4>
                  <ul>
                    {plan.includes.map(feature => (
                      <li key={feature}>
                        <span className="lp-price-check"><Check size={12} strokeWidth={2.5} aria-hidden="true" /></span>
                        {feature}
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            );
          })}
        </div>

        <p className="lp-pricing-note">Plus and Pro are previews. Prices and features are subject to change.</p>
      </div>
    </section>
  );
}

