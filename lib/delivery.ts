import type { Delivery } from "./cart";

const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const month = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const day = "(\\d{1,2})(?:st|nd|rd|th)?";
const year = "(?:[ ,]+(20\\d{2}))?";

function isoDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCMonth() === month && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
}

export function parseDelivery(value: string | null | undefined, observed = new Date()): Delivery | null {
  if (!value || value.length > 180 || /\b(?:dispatch|ships? in|pincode|pin code|postal|business days?|working days?)\b/i.test(value)) return null;
  const text = value.replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
  const local = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(observed);
  const today = new Date(local + "T00:00:00Z");
  const currentYear = today.getUTCFullYear();
  function offset(days: number) {
    const date = new Date(today);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }
  function fromParts(day: string, label: string, specifiedYear?: string, minimum?: string) {
    const monthIndex = months.indexOf(label.toLowerCase().slice(0, 3));
    const number = Number(day);
    const date = isoDate(Number(specifiedYear) || currentYear, monthIndex, number);
    return !specifiedYear && date && date < (minimum ?? local)
      ? isoDate(currentYear + 1, monthIndex, number) : date;
  }
  function checked(from: string | null, to: string | null) {
    return from && to && from >= local && to >= from && to <= offset(120) ? { from, to } : null;
  }
  const iso = text.match(/\b(20\d{2}-\d{2}-\d{2})(?:\s+(?:to|-)\s+(20\d{2}-\d{2}-\d{2}))?\b/);
  if (iso) {
    const valid = (value: string) => {
      const [year, month, day] = value.split("-").map(Number);
      return isoDate(year, month - 1, day);
    };
    return checked(valid(iso[1]), valid(iso[2] ?? iso[1]));
  }
  if (/\btoday\s*(?:-|to|or)\s*tomorrow\b/i.test(text)) return checked(local, offset(1));
  if (/\bor\b/i.test(text)) return null;
  if (/\b(?:today|tomorrow)\b/i.test(text) && !new RegExp(month, "i").test(text)) {
    const date = offset(/\btomorrow\b/i.test(text) ? 1 : 0);
    return checked(date, date);
  }
  const days = text.match(/\bin\s+(\d{1,2})(?:\s*(?:-|to)\s*(\d{1,2}))?\s+days?\b/i);
  if (days) return checked(offset(Number(days[1])), offset(Number(days[2] ?? days[1])));
  const separator = "\\s*(?:-|to)\\s*";
  const sameMonth = text.match(new RegExp("\\b" + day + separator + day + " (" + month + ")\\b" + year, "i"));
  if (sameMonth) {
    const from = fromParts(sameMonth[1], sameMonth[3], sameMonth[4]);
    return checked(from, fromParts(sameMonth[2], sameMonth[3], sameMonth[4], from ?? undefined));
  }
  const monthFirst = text.match(new RegExp("\\b(" + month + ") " + day + separator + day + "\\b" + year, "i"));
  if (monthFirst) {
    const from = fromParts(monthFirst[2], monthFirst[1], monthFirst[4]);
    return checked(from, fromParts(monthFirst[3], monthFirst[1], monthFirst[4], from ?? undefined));
  }
  const datePatterns = [
    new RegExp("\\b" + day + " (" + month + ")\\b" + year, "gi"),
    new RegExp("\\b(" + month + ") " + day + "\\b" + year, "gi")
  ];
  const dates = datePatterns.flatMap((pattern, index) => [...text.matchAll(pattern)].map(match => ({
    index: match.index!, end: match.index! + match[0].length,
    day: match[index === 0 ? 1 : 2], month: match[index === 0 ? 2 : 1], year: match[3]
  }))).sort((a, b) => a.index - b.index);
  if (!dates.length || dates.length > 2) return null;
  const [first, second] = dates;
  const from = fromParts(first.day, first.month, first.year);
  if (!second) return checked(from, from);
  const weekday = "(?:(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?),? )?";
  if (!new RegExp("^" + separator + weekday + "$", "i").test(text.slice(first.end, second.index))) return null;
  return checked(from, fromParts(second.day, second.month, second.year, from ?? undefined));
}

export function deliveryLabel(delivery: Delivery | null) {
  if (!delivery) return "Estimate unavailable";
  const format = new Intl.DateTimeFormat("en-IN", {
    day: "numeric", month: "short", timeZone: "UTC"
  });
  const start = new Date(delivery.from + "T00:00:00Z");
  const end = new Date(delivery.to + "T00:00:00Z");
  return delivery.from === delivery.to ? format.format(start) : format.formatRange(start, end);
}
