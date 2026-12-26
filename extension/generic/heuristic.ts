import type { Item, PriceCurrency, Reading } from "../../lib/cart";
import { absoluteUrl, amounts, hash, imageSource, isAddLabel, rendered, textOf, tidy, visible } from "./dom";
import { deliveryIn, quantityIn, testIds, unitPriceFrom } from "./recipe";

/**
 * Reads a cart page Cartzz has no recipe for. A cart line is the smallest block around a product photo
 * that also holds a price, a product name and a quantity. Lines repeat with the same structure, so the
 * largest group of alike blocks wins. Recommendation strips, wishlists and saved-for-later lists are skipped.
 */
const skipped = "nav, footer, [role=banner], [role=navigation], [aria-label*=recommend i], [class*=recommend i], [id*=recommend i], " +
  "[class*=carousel i], [class*=similar i], [class*=wishlist i], [class*=saved-for-later i], [class*=savedforlater i], " +
  "[class*=recently i], [class*=upsell i], [class*=cross-sell i], [class*=crosssell i], " +
  // Promotions and payment-plan widgets carry prices and photos but are not cart lines.
  "[class*=banner i], [id*=banner i], [class*=promo i], [class*=advert i], [class*=installment i], [class*=paymentTrack i], [class*=bnpl i]";
const skippedHeading = /recommend|you may|also like|similar|saved for later|wishlist|recently viewed|frequently bought|customers also|sponsored/i;
/** The sentences stores use for an empty cart, in the languages of the countries they sell in. */
export const emptyCart = /(?:your|the) (?:shopping )?(?:cart|bag|basket|trolley) is (?:currently )?empty|no items in (?:your )?(?:shopping )?(?:cart|bag|basket)|(?:cart|bag|basket) is empty|nothing in your (?:cart|bag|basket)|looks like it['’]s empty|(?:votre|ton|le) panier est vide|aucun article dans (?:votre|ton|le) panier|warenkorb ist leer|(?:carrito|carro) est[áa] vac[íi]o|carrello è vuoto|carrinho está vazio|корзина пуста|カートは空|سلتك فارغة|(?:سلة|عربة) (?:التسوق|التسوّق)(?: الخاصة بك)? فارغة|winkel(?:wagen|mand(?:je)?) is (?:nog )?leeg|koszyk jest pusty|(?:varukorg(?:en)?|kundvagn(?:en)?) är tom|(?:indkøbs|handle)?kurv(?:en)? er tom|ostoskori(?:si)? on tyhjä|koš[íi]k je pr[áa]zdn[ýy]|kosar(?:ad|a)? (?:jelenleg )?üres|co[șş]ul(?: t[ăa]u)?(?: de cump[ăa]r[ăa]turi)? (?:este|e) gol|καλάθι (?:σας |σου |αγορών )*είναι (?:άδειο|κενό)|sepeti(?:niz|n)? (?:şu anda )?boş|장바구니가 비어|(?:העגלה|הסל)(?: שלך)? (?:ריקה|ריק)|кошик порожній|количката (?:ви |ти )?е празна|košarica je prazna|krepšelis (?:yra )?tuščias|grozs ir tukšs|ostukorv on tühi|cesto está vazio|购物车(?:是|为)?空|購物車(?:是|為)?空/i;
const actionText = /^(?:remove|delete|save for later|move to (?:wishlist|bag|cart)|edit|change|update|wishlist|share|-|\+|×|x|know more|view (?:details|offers?|more)|see (?:details|more)|details|more|offers?|apply|view|learn more|read more|t&c|terms|help|apply now|shop now|buy now|sign up|join now|subscribe|get started|explore|claim now|activate)$/i;
const cartLine = "[data-cart-item-key], [data-cart-item-id], [data-line-item-id], [data-testid='cart-item'], " +
  "[data-test='cart-item'], [data-qa='cart-item'], [data-testid^='cart-item-'][data-sku], [itemprop=itemListElement][data-cart-item]";
const cartDrawer = "cart-drawer, [data-testid*=cart-drawer i], [data-testid*=bag-drawer i], [class*=cart-drawer i], [class*=basket-drawer i], " +
  "[id*=cart-drawer i], [role=dialog][aria-label*=cart i], [role=dialog][aria-label*=basket i], [role=dialog][aria-label*=panier i]";

export function visibleCartDrawer() {
  const named = [...document.querySelectorAll(cartDrawer)].find(visible);
  if (named) return named;
  // Zepto's dialog has an empty aria-labelledby heading and puts "Cart" in its own header.
  return [...document.querySelectorAll('[role=dialog][data-vaul-drawer][data-state=open]')]
    .find(drawer => visible(drawer) && /^cart$/i.test(textOf(drawer.querySelector("header")) ?? ""));
}

export type HeuristicResult = { reading: Reading | null; rows: Element[]; region: Element | null; confident: boolean };
const cartTitle = /(?:(?:your|my|the)\s+)?(?:(?:shopping\s+)?(?:cart|bag|basket|trolley)|(?:votre\s+)?panier|carrito(?: de compras)?|warenkorb|carrello|carrinho)/i;
const countSuffix = /\(?\s*(\d{1,4})(?:\s+(?:items?|articles?|artículos?|products?|productos?|artikel|prodotti|itens))\s*\)?/i;
const headingWithCount = new RegExp("^" + cartTitle.source + "\\s*" + countSuffix.source + "$", "i");
const titleOnly = new RegExp("^" + cartTitle.source + "$", "i");
const countOnly = new RegExp("^" + countSuffix.source + "$", "i");
const cartHeading = "h1, h2, h3, [role=heading], " + testIds("cart-heading") + ", " + testIds("cart-title") + ", " + testIds("cart-header");
const emptySelectors = "h1, h2, h3, p, [role=status], [role=alert], [class*=cart-empty i], " + testIds("empty-cart") + ", " + testIds("cart-empty");

function underSkippedSection(node: Element, cartScope?: Element) {
  const header = node.closest("header");
  if (node.closest(skipped) || (header && (!cartScope || cartScope === document.body || !cartScope.contains(header)))) return true;
  for (let section = node.closest("section, [role=region], aside"); section; section = section.parentElement?.closest("section, [role=region], aside") ?? null) {
    const heading = section.querySelector("h1, h2, h3, h4");
    if (heading && skippedHeading.test(heading.textContent ?? "")) return true;
  }
  return false;
}

/** Uses the visible cart itself, including a count split between the title and an adjacent label. */
export function cartPageEvidence(drawer?: Element) {
  const scope = drawer ?? document.querySelector("main, [role=main], #main, #content") ?? document.body;
  if (!scope) return null;
  const headings = [...scope.querySelectorAll(cartHeading)];
  // Some themes render the page heading just above the main cart region.
  if (!drawer) {
    for (const node of document.querySelectorAll("h1, [role=heading][aria-level='1']")) {
      if (!scope.contains(node)) headings.push(node);
    }
  }
  const counts = new Set<number>();
  for (const heading of headings) {
    if (!visible(heading) || underSkippedSection(heading, scope)) continue;
    const title = textOf(heading) ?? "";
    let match = title.match(headingWithCount) ?? heading.getAttribute("aria-label")?.trim().match(headingWithCount) ?? null;
    const countLabel = heading.nextElementSibling;
    if (!match && titleOnly.test(title) && visible(countLabel) && !underSkippedSection(countLabel, scope)) {
      match = textOf(countLabel)?.match(countOnly) ?? null;
    }
    // The count can also be loose text beside the title, as in <div><h1>Cart</h1> (0 items)</div>.
    const wrapper = heading.parentElement;
    if (!match && titleOnly.test(title) && wrapper && wrapper !== scope && wrapper !== document.body) {
      const label = textOf(wrapper);
      if (label && label.length <= 60) match = label.match(headingWithCount);
    }
    if (match) counts.add(Number(match[1]));
  }
  const explicit = [...scope.querySelectorAll(cartLine)].filter(line =>
    visible(line) && !underSkippedSection(line) && !line.parentElement?.closest(cartLine));
  const count = counts.size === 1 ? counts.values().next().value ?? null : null;
  // Only an indeterminate progress bar means loading. A free-delivery meter states its value and stays on screen.
  const loading = "[aria-busy=true], [role=progressbar]:not([aria-valuenow]), progress:not([value])";
  const pending = counts.size > 1 || (count === 0 && explicit.length > 0) ||
    !!scope.closest("[aria-busy=true]") ||
    [...scope.querySelectorAll(loading)].some(node => visible(node) && !underSkippedSection(node));
  const empty = !pending && !explicit.length && (count === 0 || (count === null &&
    [...scope.querySelectorAll(emptySelectors)].some(node => {
      const text = textOf(node);
      return text && text.length <= 160 && visible(node) && !underSkippedSection(node) && emptyCart.test(text);
    })));
  return { scope, explicit, pending, empty, count };
}

export function matchesCartCount(reading: Reading, count: number | null) {
  return count === null || (reading.kind === "snapshot" &&
    (reading.items.length === count || reading.items.reduce((units, line) => units + line.quantity, 0) === count));
}

function signature(node: Element) {
  const classes = [...node.classList].filter(name => !/\d{3,}|active|selected|first|last|odd|even/i.test(name)).sort().slice(0, 4);
  return node.tagName + "." + classes.join(".");
}

/** Links that lead to another page. A link to "#" or one acting as a button is a control inside the row. */
function productLinks(row: Element) {
  return [...row.querySelectorAll("a[href]:not([role=button])")].filter(link => !/^\s*(?:#|javascript:)/i.test(link.getAttribute("href") ?? ""));
}

const backgroundPhoto = "[style*=background-image]";
const photos = "img, picture, [role=img], " + backgroundPhoto;

function productName(row: Element) {
  const links = productLinks(row).filter(visible)
    .map(link => textOf(link)).filter((value): value is string => !!value && value.length >= 3 && value.length <= 220 && !actionText.test(value) && !amounts(value, "INR").length);
  links.sort((a, b) => b.length - a.length);
  if (links[0]) return links[0];
  const heading = [...row.querySelectorAll("[itemprop=name], " + testIds("product-name") + ", " + testIds("productname") + ", " + testIds("title") +
    ", h2, h3, h4, h5, [class*=product-name i], [class*=productname i], [class*=title i], [class*=name i], " + testIds("name"))]
    .filter(visible).map(textOf).find(value => value && value.length >= 3 && value.length <= 220 && !amounts(value, "INR").length && !actionText.test(value));
  if (heading) return heading;
  // Last resort: the longest plain line of text that is not a price, a label or a control.
  const lines = [...row.querySelectorAll("span, div, p, a, h2, h3, h4, h5, strong")].filter(node => node.children.length <= 1 && visible(node))
    .map(textOf).filter((value): value is string => !!value && value.length >= 12 && value.length <= 220 && !actionText.test(value)
      && !amounts(value, "INR").length && !/^(?:size|colou?r|qty|quantity|delivery|deliver|get it|sold by|seller|return|\d)/i.test(value));
  lines.sort((a, b) => b.length - a.length);
  return lines[0] ?? null;
}

function variantOf(row: Element) {
  const parts = new Set<string>();
  for (const node of row.querySelectorAll("p, span, div, li, dd")) {
    if (node.children.length > 2) continue;
    const value = tidy(node.textContent);
    const match = value?.match(/^(size|colou?r|variant|pack|style|shade|storage|capacity|flavou?r|weight)\s*:?\s*(.{1,40})$/i);
    if (match && !/qty|quantity/i.test(match[2])) {
      const label = match[1][0].toUpperCase() + match[1].slice(1).toLowerCase();
      if (![...parts].some(part => part.startsWith(label + " "))) parts.add(label + " " + match[2].trim());
    }
    if (parts.size >= 3) break;
  }
  return parts.size ? [...parts].join(" · ").slice(0, 120) : null;
}

function rowKey(row: Element, url: string | null, name: string, variant: string | null) {
  for (const attribute of ["data-cart-item-key", "data-line-item-key", "data-item-key", "data-key", "data-item-id", "data-cart-item-id",
    "data-line-item-id", "data-variant-id", "data-sku", "data-product-id", "data-id"]) {
    const value = row.getAttribute(attribute);
    if (value && /^[a-z0-9._:-]{1,120}$/i.test(value)) return attribute.replace(/^data-/, "").slice(0, 12) + ":" + value;
  }
  let path = name;
  try { if (url) path = new URL(url).pathname; } catch { /* keep the name */ }
  return "h:" + hash(path + "|" + (variant ?? ""));
}

/** Whether a block shows a price. Long blocks are checked piece by piece, since `amounts` skips long text. */
function holdsPrice(node: Element, fallback: PriceCurrency) {
  return amounts(textOf(node), fallback).length > 0 || [...node.querySelectorAll("*")].some(part =>
    part.childElementCount <= 4 && !part.closest("script, style") && amounts(part.textContent, fallback).length > 0);
}

/** Finds the smallest block around a photo that holds a price, a name and ideally a quantity. */
function lineAround(image: Element, fallback: PriceCurrency): { row: Element; hasQuantity: boolean } | null {
  let loose: Element | null = null;
  let node: Element | null = image.parentElement;
  for (let depth = 0; node && depth < 8 && node !== document.body; depth++, node = node.parentElement) {
    const text = textOf(node) ?? "";
    if (text.length > 1500 || node.querySelectorAll("img").length > 4) break;
    // A line can have no quantity control (a one-of-a-kind item). Never climb into its neighbours to find one.
    const inner = loose;
    if (inner && [...node.children].some(child => !child.contains(inner) && child.querySelector(photos) && holdsPrice(child, fallback))) break;
    if (!holdsPrice(node, fallback) || !productName(node)) continue;
    if (quantityIn(node)) return { row: node, hasQuantity: true };
    loose ??= node;
  }
  return loose ? { row: loose, hasQuantity: false } : null;
}

/**
 * Whether a line without a quantity is really a suggestion: its tile offers to add the product to the cart. The
 * button can sit just outside the block that holds the photo and price, so the tile around it is checked too.
 */
function suggestsAdding(block: Element, others: Element[], scope: Element) {
  let tile: Element | null = block;
  for (let depth = 0; tile && depth < 3 && tile !== scope; depth++, tile = tile.parentElement) {
    const around = tile;
    if (others.some(other => other !== block && around.contains(other))) return false;
    if ([...around.querySelectorAll("button, a, [role=button], input[type=submit]")].some(control =>
      visible(control) && [textOf(control), control.getAttribute("aria-label")].some(label => !!label && isAddLabel(label)))) return true;
  }
  return false;
}

export function heuristicCart(fallback: PriceCurrency, { scope, explicit }: NonNullable<ReturnType<typeof cartPageEvidence>>): HeuristicResult {
  if (explicit.length) return readLines(explicit, fallback, true);
  const images = [...scope.querySelectorAll(photos)].filter(image => {
    if (!rendered(image) || underSkippedSection(image)) return false;
    const box = image.getBoundingClientRect();
    return box.width >= 32 && box.height >= 32;
  });
  const lines = new Map<Element, boolean>();
  for (const image of images.slice(0, 200)) {
    const found = lineAround(image, fallback);
    if (found) lines.set(found.row, (lines.get(found.row) ?? false) || found.hasQuantity);
  }
  // Keep the innermost blocks only.
  const innermost = [...lines.keys()].filter(block => ![...lines.keys()].some(other => other !== block && block.contains(other)));
  // Suggestions can render before the cart does, so they are dropped even when nothing else is on the page yet.
  const blocks = innermost.filter(block => lines.get(block) || !suggestsAdding(block, innermost, scope));
  const groups = new Map<string, Element[]>();
  for (const block of blocks) {
    const key = signature(block) + "|" + (block.parentElement ? signature(block.parentElement) : "");
    groups.set(key, [...groups.get(key) ?? [], block]);
  }
  // Cart lines carry a quantity control and recommendation tiles don't, so groups with quantities win before size.
  const withQuantity = (group: Element[]) => group.filter(row => lines.get(row)).length / group.length;
  const rows = [...groups.values()].sort((a, b) => withQuantity(b) - withQuantity(a) || b.length - a.length)[0] ?? [];
  if (!rows.length) {
    const empty = emptyCart.test(textOf(scope)?.slice(0, 4000) ?? "");
    return { reading: empty ? { kind: "snapshot", items: [] } : null, rows: [], region: scope, confident: empty };
  }
  // Without a visible quantity control a line counts as one unit, and the result is marked unsure so a
  // recipe can be learned for the store.
  const confident = rows.every(row => lines.get(row));
  // Lines with no quantity anywhere may be offer cards (credit cards, payment plans) rather than cart lines. They
  // count only when every one has a product photo (not an icon) and a link; otherwise a recipe is learned instead.
  const productLike = (row: Element) => {
    const photo = imageSource(row.querySelector("img, picture img") ?? row.querySelector(backgroundPhoto));
    return !!photo && !/\.svg(?:$|\?)/i.test(photo) && productLinks(row).length > 0;
  };
  if (!rows.some(row => lines.get(row)) && !rows.every(productLike)) return { reading: null, rows, region: commonAncestor(rows), confident: false };
  return readLines(rows, fallback, confident);
}

function readLines(rows: Element[], fallback: PriceCurrency, confident: boolean): HeuristicResult {
  const items: Item[] = [];
  const keys = new Set<string>();
  for (const row of rows) {
    const name = productName(row);
    const qty = quantityIn(row) ?? 1;
    const money = unitPriceFrom(row, qty, fallback);
    if (!name) continue;
    const links = productLinks(row);
    const link = links.find(anchor => textOf(anchor) === name) ?? links[0];
    const url = absoluteUrl(link?.getAttribute("href"));
    const variant = variantOf(row);
    let key = rowKey(row, url, name, variant);
    while (keys.has(key)) key += "~";
    keys.add(key);
    const image = row.querySelector("img, picture img, [role=img]") ?? row.querySelector(backgroundPhoto);
    items.push({ key, name: name.slice(0, 220), variant, quantity: qty, pricePaise: money?.minor ?? null, priceCurrency: money?.currency ?? fallback,
      url, imageUrl: imageSource(image), delivery: deliveryIn(row) });
  }
  const region = commonAncestor(rows);
  const complete = items.length === rows.length;
  return { reading: complete ? { kind: "snapshot", items } : null, rows, region, confident: confident && complete };
}

function commonAncestor(nodes: Element[]) {
  let ancestor: Element | null = nodes[0]?.parentElement ?? null;
  while (ancestor && !nodes.every(node => ancestor!.contains(node))) ancestor = ancestor.parentElement;
  return ancestor;
}
