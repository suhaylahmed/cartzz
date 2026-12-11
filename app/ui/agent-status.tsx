"use client";

import { memo, useEffect, useRef, useState, type CSSProperties, type ElementType, type ReactNode } from "react";
import { ArrowUpRight, Check, ChevronDown, Globe, Minus, Search, ShieldAlert, ShoppingBag, X } from "lucide-react";
import { storeLogoForUrl } from "@/lib/cart";
import type { AgentStep } from "@/lib/comparison";

/** Shimmering status text, adapted from 21st.dev Agent Elements “Text Shimmer”. */
export const TextShimmer = memo(function TextShimmer({ children, as: Tag = "span", active = true, duration = 1.6, className }: {
  children: ReactNode; as?: ElementType; active?: boolean; duration?: number; className?: string;
}) {
  return <Tag className={"text-shimmer" + (active ? " is-active" : "") + (className ? " " + className : "")}
    style={{ "--shimmer-duration": duration + "s" } as CSSProperties}>{children}</Tag>;
});

function hostOf(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

function pathOf(url: string) {
  try {
    const { pathname } = new URL(url);
    if (pathname === "/") return "";
    return pathname.length > 32 ? pathname.slice(0, 31) + "…" : pathname;
  } catch { return ""; }
}

/** Prefer bundled artwork when the page belongs to one of Cartfolio's stores. */
function SiteIcon({ url, size = 14 }: { url: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const logo = storeLogoForUrl(url);
  if (logo) return <img className="retailer-inline-logo" src={logo} width={size} height={size} alt="" />;
  let origin = "";
  try { origin = new URL(url).origin; } catch { /* keep the globe */ }
  if (!origin || failed) return <Globe size={size} aria-hidden="true" />;
  return <img src={origin + "/favicon.ico"} alt="" width={size} height={size} referrerPolicy="no-referrer"
    onError={() => setFailed(true)}
    onLoad={event => { if (event.currentTarget.naturalWidth < 4) setFailed(true); }} />;
}

function StepIcon({ step }: { step: AgentStep }) {
  if (step.status === "running") return <span className="trace-spinner" aria-label="In progress" />;
  if (step.status === "failed") return <X size={12} strokeWidth={2.5} aria-label="Failed" />;
  if (step.status === "blocked") return <ShieldAlert size={12} aria-label="Blocked" />;
  if (step.status === "skipped") return <Minus size={12} strokeWidth={2.5} aria-label="Skipped" />;
  if (step.kind === "query") return <Search size={12} strokeWidth={2.5} aria-label="Searched" />;
  return <Check size={12} strokeWidth={2.75} aria-label="Done" />;
}

function stepText(step: AgentStep) {
  return step.kind === "query" ? <>Searched <q>{step.label}</q></> : step.label;
}

export type AgentPhase = "running" | "done" | "failed";

/**
 * One shimmering line while the agent works — what it’s doing and the page it’s on — with the
 * full trace one click away. Layout follows 21st.dev “Thinking”.
 */
export function AgentStatus({ steps, phase, headline, seconds, expanded, onToggle, live, id, children }: {
  steps: AgentStep[]; phase: AgentPhase; headline: string; seconds: number; expanded: boolean;
  onToggle: () => void; live: boolean; id: string; children?: ReactNode;
}) {
  const running = steps.filter(step => step.status === "running");
  const current = running.at(-1);
  // The page the agent is on now, or the last one it opened.
  const page = phase === "running"
    ? [...running].reverse().find(step => step.url) ?? [...steps].reverse().find(step => step.url)
    : undefined;
  const parallel = running.filter(step => step.kind === "page").length - (page?.status === "running" ? 1 : 0);
  const label = phase === "running" ? (current ? current.label : "Cartfolio is starting the price check") : headline;
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (list.current && phase === "running") list.current.scrollTop = list.current.scrollHeight;
  }, [steps, phase, expanded]);

  return <section className={"agent-status " + phase} aria-label="Cartfolio activity">
    <button type="button" className="agent-head" aria-expanded={expanded} aria-controls={id} onClick={onToggle}
      title={expanded ? "Hide steps" : "Show steps"}>
      <ShoppingBag size={15} strokeWidth={1.75} className="agent-logo" aria-hidden="true" />
      <TextShimmer className="agent-label" active={phase === "running"}>
        <span aria-live={live ? "polite" : "off"}>{label}</span>
      </TextShimmer>
      <ChevronDown size={15} className="agent-chevron" aria-hidden="true" />
      <span className="agent-time">{seconds}s</span>
    </button>
    {page?.url && <div className="agent-where">
      <a key={page.url} className="agent-link" href={page.url} target="_blank" rel="noreferrer" title={page.url}>
        <SiteIcon url={page.url} size={12} />
        <span className="agent-link-host">{hostOf(page.url)}</span>
        <span className="agent-link-path">{pathOf(page.url)}</span>
        <ArrowUpRight size={12} aria-hidden="true" />
      </a>
      {parallel > 0 && <span className="agent-more">+{parallel} more {parallel === 1 ? "page" : "pages"}</span>}
    </div>}

    <div className="agent-trace" data-open={expanded} id={id}>
      <div className="agent-trace-inner">
        <ol className="agent-steps" ref={list}>
          {steps.map(step => <li key={step.id} className={"agent-step " + step.status + " kind-" + step.kind}>
            <span className="agent-step-icon"><StepIcon step={step} /></span>
            <span className="agent-step-copy">
              {step.status === "running"
                ? <TextShimmer className="agent-step-label">{stepText(step)}</TextShimmer>
                : <span className="agent-step-label">{stepText(step)}</span>}
              {step.url && <a href={step.url} target="_blank" rel="noreferrer" className="agent-step-url" title={step.url}>
                <SiteIcon url={step.url} size={12} />{hostOf(step.url) + pathOf(step.url)}</a>}
              {step.detail && <span className="agent-step-detail">{step.detail}</span>}
            </span>
          </li>)}
          {!steps.length && <li className="agent-step running">
            <span className="agent-step-icon"><span className="trace-spinner" /></span>
            <span className="agent-step-copy"><TextShimmer className="agent-step-label">Connecting to Cartfolio</TextShimmer></span>
          </li>}
        </ol>
      </div>
    </div>
    {children}
  </section>;
}
