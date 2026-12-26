import type { Delivery } from "./cart";

const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const month = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const day = "(\\d{1,2})(?:st|nd|rd|th)?";
const year = "(?:[ ,]+(20\\d{2}))?";

function isoDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCMonth() === month && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
}

type Context = { timeZone?: string; languages?: readonly string[] };
let context: () => Context = () => ({});
/** Sets the calendar day and page language used when a caller gives none. A store page sets its own. */
export function setDeliveryContext(next: () => Context) { context = next; }

// Words Intl cannot supply. Month and weekday names come from Intl for each page's language.
const relative: Record<string, [today: string, tomorrow: string]> = {
  fr: ["aujourd['’]hui", "demain"], de: ["heute", "morgen"], es: ["hoy", "mañana"], it: ["oggi", "domani"], pt: ["hoje", "amanhã"],
  nl: ["vandaag", "morgen"], sv: ["idag|i dag", "imorgon|i morgon"], da: ["i dag", "i morgen"], nb: ["i dag", "i morgen"], no: ["i dag", "i morgen"],
  fi: ["tänään", "huomenna"], pl: ["dzisiaj|dziś", "jutro"], cs: ["dnes", "zítra"], tr: ["bugün", "yarın"], ru: ["сегодня", "завтра"],
  uk: ["сьогодні", "завтра"], ja: ["今日|本日", "明日"], ko: ["오늘", "내일"], zh: ["今天|今日", "明天|明日"], ar: ["اليوم", "غد[ًا]*"],
  he: ["היום", "מחר"], id: ["hari ini", "besok"], vi: ["hôm nay", "ngày mai"]
};
const joiners = "und|bis|et|au|à|y|e|a|al|até|en|tot|t\\/m|och|og|til|till|i|do|a|и|по|до|ile|ve|và|đến|dan|hingga|sampai|to|and|إلى|و";
const articles = "(?:(?:le|il|el|al|den|dem|o|the)\\s+)?";
const dayUnits = "jours?|tage?n?|días?|giorn[io]|dias?|dagen|dagar|dage|dager|päivä[än]*|dni|gün|дн(?:я|ей)|дні(?:в)?";
const notCalendarDays = /\b(?:dispatch|ships? in|pincode|pin code|postal|business days?|working days?)\b|jours? ouvr|werktag|días? (?:hábil|laborable)|giorni lavorativ|dias úteis|werkdag|arbetsdag|hverdag|dni robocz|iş günü|рабочи|営業日|영업일|工作日/i;
// Languages that write a numeric date as 5.1. and those that write it as 5/1.
const dotted = new Set(["de", "da", "nb", "no", "fi", "cs", "sk", "pl", "ru", "uk", "tr", "ro", "hr", "sl", "et", "lv"]);
const slashed = new Set(["fr", "es", "it", "pt", "vi", "el", "id"]);
const monthFirst = new Set(["hu", "lt"]);
const abbreviations = months.map(name => name[0].toUpperCase() + name.slice(1));
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Names = { months: Map<string, string>; monthPattern: string; weekdays: string };
const nameCache = new Map<string, Names | null>();
/** Month and weekday names in a language, both as written alone and inside a date. */
function names(language: string): Names | null {
  const cached = nameCache.get(language);
  if (cached !== undefined) return cached;
  let result: Names | null = null;
  try {
    const found = new Map<string, string>();
    const weekdays = new Set<string>();
    const clean = (text: string) => text.toLowerCase().replace(/\.$/, "");
    for (const width of ["long", "short"] as const) {
      for (let index = 0; index < 12; index++) {
        const date = new Date(Date.UTC(2026, index, 5 + index % 7));
        for (const options of [{ month: width }, { month: width, day: "numeric" }, { month: width, day: "numeric", weekday: width }] as const) {
          for (const { type, value } of new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC" }).formatToParts(date)) {
            if (type === "month" && !/\d/.test(value)) found.set(clean(value), abbreviations[index]);
          }
        }
      }
      for (let index = 0; index < 7; index++) {
        weekdays.add(clean(new Intl.DateTimeFormat(language, { weekday: width, timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 4 + index)))));
      }
    }
    const pattern = (words: Iterable<string>) => [...words].sort((a, b) => b.length - a.length).map(escaped).join("|");
    result = { months: found, monthPattern: pattern(found.keys()), weekdays: pattern(weekdays) };
  } catch { /* An invalid page language is treated as English. */ }
  nameCache.set(language, result);
  return result;
}

/** Rewrites a date in another language as English, such as "mar. 5 janv. au 8 janv." to "5 Jan - 8 Jan". */
function toEnglish(input: string, tag: string) {
  const language = tag.toLowerCase().split(/[-_]/)[0];
  let text = input;
  if (["ja", "zh", "ko"].includes(language)) {
    const weekday = "(?:\\s*[(（][^)）]{1,4}[)）])?";
    text = text.replace(new RegExp(`(\\d{1,2})\\s*[月월]\\s*(\\d{1,2})\\s*[日일]?${weekday}\\s*[-~～〜]\\s*(\\d{1,2})\\s*[日일]`, "g"),
      (match, month, from, to) => abbreviations[month - 1] ? ` ${from} - ${to} ${abbreviations[month - 1]} ` : match);
    text = text.replace(new RegExp(`(\\d{1,2})\\s*[月월]\\s*(\\d{1,2})\\s*[日일]${weekday}`, "g"),
      (match, month, day) => abbreviations[month - 1] ? ` ${day} ${abbreviations[month - 1]} ` : match).replace(/\s*[~～〜]\s*/g, " - ");
  }
  if (language === "vi") text = text.replace(/(\d{1,2})\s*(?:tháng|thg)\s*(\d{1,2})/gi, (match, day, month) => abbreviations[month - 1] ? day + " " + abbreviations[month - 1] : match);
  const words = names(tag);
  if (words && words.months.size) {
    // A weekday goes first, because "mar" is both Tuesday and March in several languages.
    text = text.replace(new RegExp(`(?<!\\p{L})(?<!\\d\\s?)(?:${words.weekdays})\\.?,?\\s+(?:den\\s+|the\\s+)?(?=\\d)`, "giu"), "");
    const canonical = (name: string) => words.months.get(name.toLowerCase().replace(/\.$/, "")) ?? name;
    text = text.replace(new RegExp(`(\\d{1,2})(?:\\.|º|°|er|ª)?\\s*(?:de\\s+|di\\s+|d['’])?(${words.monthPattern})\\.?(?!\\p{L})(?:\\s+de(?!\\p{L}))?`, "giu"),
      (_match, day, name) => day + " " + canonical(name));
    if (monthFirst.has(language)) {
      text = text.replace(new RegExp(`(?<!\\p{L})(${words.monthPattern})\\.?\\s+(\\d{1,2})\\.?`, "giu"), (_match, name, day) => day + " " + canonical(name));
    }
  }
  const numeric = (match: string, day: string, month: string, year?: string) =>
    abbreviations[+month - 1] && +day <= 31 ? `${day} ${abbreviations[+month - 1]}${year ? " " + year : ""}` : match;
  if (dotted.has(language)) text = text.replace(/(?<![\d.])(\d{1,2})\.(\d{1,2})\.(20\d{2})?(?!\d)/g, numeric);
  if (slashed.has(language)) text = text.replace(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}))?(?![\d/])/g, numeric);
  const near = relative[language];
  if (near) {
    text = text.replace(new RegExp(`(?<!\\p{L})(?:${near[0]})(?!\\p{L})`, "giu"), "today");
    text = text.replace(new RegExp(`(?<!\\p{L})(?:${near[1]})(?!\\p{L})`, "giu"), "tomorrow");
    if (["ja", "zh", "ko"].includes(language)) {
      text = text.replace(new RegExp(near[0], "g"), " today ").replace(new RegExp(near[1], "g"), " tomorrow ");
    }
  }
  text = text.replace(new RegExp(`(?<!\\p{L})(?:dans|sous|en|in|tra|fra|em|over|om|za|w|через|binnen|innerhalb von)\\s+(\\d{1,2})(?:\\s*(?:-|à|a|bis|tot|до)\\s*(\\d{1,2}))?\\s+(?:${dayUnits})(?!\\p{L})`, "giu"),
    (_match, from, to) => "in " + from + (to ? "-" + to : "") + " days");
  const date = `\\d{1,2}(?:\\s+(?:${abbreviations.join("|")})(?:\\s+20\\d{2})?)?`;
  return text.replace(new RegExp(`(?<!\\d)(${date})\\s+(?:${joiners})\\s*${articles}(?=\\d{1,2}(?!\\d))`, "giu"), "$1 - ");
}

const weekdayNames = "sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?";
/** Uses one form for ranges: "between Fri, Jan 8 and Tue, Jan 12" becomes "Jan 8 - Jan 12". */
function plainRange(text: string) {
  return text
    .replace(new RegExp(`\\b(?:${weekdayNames})\\b\\.?,?\\s+(?=\\d{1,2}\\b|${month}\\b)`, "gi"), "")
    .replace(/\bbetween\s+(.{3,40}?)\s+and\s+/i, "$1 - ")
    .replace(/(\d)\s+(?:through|thru|until)\s+/gi, "$1 - ");
}

export function parseDelivery(value: string | null | undefined, observed = new Date(), given: Context = {}): Delivery | null {
  if (!value || value.length > 180 || notCalendarDays.test(value)) return null;
  const { timeZone = "Asia/Kolkata", languages = [] } = { ...context(), ...given };
  let text = value.replace(/[–—−]/g, "-").replace(/\s+/g, " ").trim()
    .replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15)).normalize("NFKC");
  for (const language of languages) if (language && !/^en\b/i.test(language)) text = toEnglish(text, language);
  text = plainRange(text).replace(/\s+/g, " ").trim();
  const local = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit"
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
  if (!dates.length) {
    // "Arrives Friday" means the next Friday. A weekday elsewhere in the text is not a promise.
    const named = [...text.matchAll(new RegExp(`\\b(?:by|on|arrives?|delivery|delivered|deliver|get it)\\s*:?\\s+(${weekdayNames})\\b`, "gi"))];
    if (named.length !== 1) return null;
    const target = "sun mon tue wed thu fri sat".split(" ").indexOf(named[0][1].toLowerCase().slice(0, 3));
    const date = offset((target - today.getUTCDay() + 7) % 7);
    return checked(date, date);
  }
  if (dates.length > 2) return null;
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
