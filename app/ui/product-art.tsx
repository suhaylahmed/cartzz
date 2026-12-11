// Decorative product illustrations for the landing page and mockups.
import { useId } from "react";

export type ArtKind = "sneaker" | "shirt" | "headphones" | "mug" | "lipstick" | "lamp" | "tote" | "watch";

export function ProductArt({ kind, className }: { kind: ArtKind; className?: string }) {
  // Each instance needs its own gradient ids: a hidden copy would otherwise break the others.
  const id = "art-" + kind + "-" + useId().replace(/[^a-zA-Z0-9]/g, "");
  return <svg className={className} viewBox="0 0 120 120" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={id + "-a"} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor={palette[kind][0]} /><stop offset="1" stopColor={palette[kind][1]} />
      </linearGradient>
      <linearGradient id={id + "-b"} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fff" stopOpacity=".55" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
      </linearGradient>
    </defs>
    <ellipse cx="60" cy="104" rx="34" ry="5" fill="#0f1a2a" opacity=".08" />
    {shapes(kind, id)}
  </svg>;
}

const palette: Record<ArtKind, [string, string]> = {
  sneaker: ["#ff8a4c", "#ff4f6d"],
  shirt: ["#8fd3a8", "#3fa877"],
  headphones: ["#6aa8ff", "#3b5bdb"],
  mug: ["#ffd36b", "#f59f00"],
  lipstick: ["#ff8fb8", "#d6336c"],
  lamp: ["#b197fc", "#7048e8"],
  tote: ["#f4d9b4", "#d9a066"],
  watch: ["#63e6be", "#0ca678"]
};

function shapes(kind: ArtKind, id: string) {
  const a = `url(#${id}-a)`, b = `url(#${id}-b)`;
  switch (kind) {
    case "sneaker": return <>
      <path d="M18 78c0-8 6-12 12-14l18-6c6-2 9-10 14-14 4 6 12 10 22 12l14 3c6 1 10 6 10 12v7H18z" fill={a} />
      <path d="M18 82h90v6c0 3-2 5-5 5H23c-3 0-5-2-5-5z" fill="#fff" />
      <path d="M18 82h90v3H18z" fill="#0f1a2a" opacity=".08" />
      <path d="M50 58l6 8M58 54l6 8M66 50l6 8" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      <path d="M30 64c10-4 24-8 36-18" stroke={b} strokeWidth="6" strokeLinecap="round" fill="none" />
    </>;
    case "shirt": return <>
      <path d="M42 22l-24 12 8 20 10-4v50h48V50l10 4 8-20-24-12c-2 7-9 11-18 11s-16-4-18-11z" fill={a} />
      <path d="M42 22c2 7 9 11 18 11s16-4 18-11" stroke="#fff" strokeOpacity=".7" strokeWidth="3" fill="none" />
      <path d="M36 50v50h10V48z" fill={b} />
      <circle cx="60" cy="48" r="2" fill="#fff" opacity=".8" /><circle cx="60" cy="60" r="2" fill="#fff" opacity=".8" />
    </>;
    case "headphones": return <>
      <path d="M26 66V58c0-19 15-34 34-34s34 15 34 34v8" stroke={a} strokeWidth="9" fill="none" strokeLinecap="round" />
      <rect x="18" y="58" width="22" height="36" rx="10" fill={a} />
      <rect x="80" y="58" width="22" height="36" rx="10" fill={a} />
      <rect x="22" y="62" width="8" height="26" rx="4" fill={b} />
      <rect x="84" y="62" width="8" height="26" rx="4" fill={b} />
    </>;
    case "mug": return <>
      <path d="M86 50h6c8 0 12 6 12 13s-4 13-12 13h-6" stroke={a} strokeWidth="8" fill="none" />
      <rect x="22" y="34" width="66" height="64" rx="12" fill={a} />
      <rect x="28" y="40" width="14" height="50" rx="7" fill={b} />
      <path d="M44 18c0 6 6 6 6 12M58 16c0 6 6 6 6 12" stroke="#c9d3e0" strokeWidth="3" strokeLinecap="round" fill="none" />
    </>;
    case "lipstick": return <>
      <path d="M50 22c0-4 4-6 8-4l12 7v25H50z" fill={a} />
      <rect x="46" y="48" width="28" height="14" rx="3" fill="#e9c46a" />
      <rect x="42" y="60" width="36" height="40" rx="6" fill="#1f2937" />
      <rect x="46" y="64" width="8" height="32" rx="4" fill="#fff" opacity=".18" />
      <rect x="52" y="26" width="6" height="22" rx="3" fill={b} />
    </>;
    case "lamp": return <>
      <path d="M38 20h44l12 34H26z" fill={a} />
      <path d="M44 24h12l-6 26H34z" fill={b} />
      <rect x="57" y="54" width="6" height="38" rx="3" fill="#94a3b8" />
      <rect x="36" y="90" width="48" height="8" rx="4" fill="#475569" />
      <ellipse cx="60" cy="60" rx="30" ry="6" fill="#ffe066" opacity=".35" />
    </>;
    case "tote": return <>
      <path d="M44 42c0-12 7-20 16-20s16 8 16 20" stroke="#8a5a2b" strokeWidth="5" fill="none" strokeLinecap="round" />
      <path d="M24 42h72l-6 56H30z" fill={a} />
      <path d="M30 46h12l-4 48h-6z" fill={b} />
      <rect x="48" y="58" width="24" height="14" rx="3" fill="#fff" opacity=".7" />
    </>;
    case "watch": return <>
      <rect x="46" y="12" width="28" height="26" rx="6" fill="#334155" />
      <rect x="46" y="82" width="28" height="26" rx="6" fill="#334155" />
      <circle cx="60" cy="60" r="28" fill={a} />
      <circle cx="60" cy="60" r="21" fill="#fff" />
      <path d="M60 46v14l9 6" stroke="#0f1a2a" strokeWidth="3.5" strokeLinecap="round" fill="none" />
      <path d="M40 48a24 24 0 0 1 14-14" stroke="#fff" strokeOpacity=".6" strokeWidth="4" strokeLinecap="round" fill="none" />
    </>;
  }
}
