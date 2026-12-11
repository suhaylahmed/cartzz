import { amounts } from "./dom";

/**
 * A text-free outline of a cart region for learning a recipe. Tags, ids, classes and attribute names keep the
 * structure; every text, URL, image and attribute value that could hold shopper data becomes a type token,
 * so no product names, prices, addresses or identifiers leave the browser.
 */
const keptValues = new Set(["role", "type", "itemprop", "itemtype"]);
const dropped = new Set(["script", "style", "noscript", "template", "svg", "iframe", "canvas", "video", "audio", "link", "meta"]);
const maxLength = 60_000;

function token(text: string) {
  const value = text.replace(/\s+/g, " ").trim();
  if (!value) return "";
  if (amounts(value, "INR").length) return "[PRICE]";
  if (/^\d{1,3}$/.test(value)) return "[QTY]";
  if (/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b\d{1,2}[/-]\d{1,2}\b|tomorrow|today/i.test(value)) return "[DATE]";
  return "[TEXT]";
}

// Long digit or hex runs can be product or line identifiers; shorter ones (CSS-module hashes, "w-50") are kept
// so learned selectors still match.
const genericId = (value: string) => value.replace(/\d{5,}/g, "0").replace(/\b[a-f0-9]{16,}\b/gi, "h").slice(0, 60);

export function maskedSkeleton(root: Element) {
  let length = 0;
  const visit = (node: Node, depth: number): string => {
    if (length > maxLength || depth > 30) return "";
    if (node.nodeType === Node.TEXT_NODE) {
      const value = token(node.textContent ?? "");
      length += value.length;
      return value;
    }
    if (!(node instanceof Element) || dropped.has(node.tagName.toLowerCase())) return "";
    const tag = node.tagName.toLowerCase();
    const attributes: string[] = [];
    if (node.id) attributes.push(`id="${genericId(node.id)}"`);
    const classes = [...node.classList].slice(0, 6).map(genericId).join(" ");
    if (classes) attributes.push(`class="${classes}"`);
    for (const attribute of node.attributes) {
      const name = attribute.name.toLowerCase();
      if (name === "id" || name === "class") continue;
      if (keptValues.has(name)) attributes.push(`${name}="${attribute.value.slice(0, 40).replace(/"/g, "")}"`);
      else if (name.startsWith("data-") || name.startsWith("aria-")) attributes.push(`${name.slice(0, 40)}="[V]"`);
      else if (name === "href") attributes.push('href="[URL]"');
      else if (name === "src" || name === "srcset") attributes.push('src="[IMG]"');
      else if (name === "value" || name === "name" || name === "for") attributes.push(`${name}="[V]"`);
    }
    // Long runs of alike siblings (cart lines) are shortened after six.
    const children: string[] = [];
    let previous = "", repeats = 0;
    for (const child of node.childNodes) {
      const shape = child instanceof Element ? child.tagName + child.className : child.nodeType === Node.TEXT_NODE ? "#text" : "";
      repeats = shape && shape === previous ? repeats + 1 : 0;
      previous = shape;
      if (repeats >= 6) continue;
      const part = visit(child, depth + 1);
      if (part) children.push(part);
    }
    const open = "<" + tag + (attributes.length ? " " + attributes.join(" ") : "") + ">";
    length += open.length + tag.length + 3;
    if (tag === "img" || tag === "input" || tag === "br" || tag === "hr") return open;
    return open + children.join("") + "</" + tag + ">";
  };
  return visit(root, 0).slice(0, maxLength);
}
