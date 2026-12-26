import { genericAdapter } from "./generic";
import { currencyOf, isAddLabel, localizedDigits, moneyIn, parseMoney } from "./generic/dom";
import { emptyCart } from "./generic/heuristic";
import { isAddControl } from "./generic/product";
import { type AmazonStore, type PriceCurrency, priceCurrency, storeCurrency, type AthleticStore, type CartStore, isWebStore, isAmazonStore, isAthleticStore, isMarketplaceStore, type MarketplaceStore, type Item, myntraBagKey, productImageUrl, productUrl, type Reading, type StoreId } from "../lib/cart";
import { catalogEntry, marketCurrency, toMinor, type WebStoreId } from "../lib/web-stores";
import { parseDelivery } from "../lib/delivery";
import { cartReaderStore, storeFor } from "./config";
import { estimateText } from "./estimates";

type Selector = {
  cartPath: RegExp; root: string; lines: string; empty: string; loading: string;
  key: (line: Element) => string | null;
  title: string; link: string; variant: string; qty: string; price: string; eta: string; added: string;
};

const selectors: Record<Exclude<StoreId, "nykaa" | "culture-circle" | AthleticStore | MarketplaceStore>, Selector> = {
  myntra: {
    cartPath: /^\/checkout\/cart\/?$/,
    root: ".desktop-base-cartLayout, .desktop-base-emptyCart, [data-testid='shopping-bag'], .cartLayout-base-mainContainer, .cartLayout-base-left",
    lines: "[class~='itemContainer-base-item'], [data-testid='bag-item']",
    empty: "[class*='emptyCart-base-'], [data-testid='bag-empty']",
    loading: "[aria-busy=true], [class*='skeleton'], [data-testid='shimmer-productCard']",
    key: line => line.getAttribute("data-sku"), title: "[class~='itemContainer-base-itemLink'], [class~='itemContainer-base-itemName'], [data-testid='bag-title']",
    link: "a[href*='/buy']", variant: "[class*='itemComponents-base-size'], [class*='itemContainer-base-size'], [data-testid='bag-size']",
    qty: "[class*='itemComponents-base-quantity'], [class*='itemContainer-base-quantity'], [data-testid='bag-quantity'], button[aria-label^='Qty' i]",
    price: "[data-testid='bag-unit-price']",
    eta: ".itemComponents-base-deliveryDateContainer, .itemComponentsRevamp-base-deliveryDateContainer, .mnowRevamp-base-deliveryDateContainer, " +
      "[class*='itemContainer-base-delivery'], .itemComponents-base-deliveryDate, [data-testid='delivery-estimate']",
    added: "[role=status], [role=alert], [class*='notify-base-notify']"
  },
  flipkart: {
    cartPath: /^\/viewcart\/?$/, root: "[data-testid='cart'], main[aria-label='Shopping cart']",
    lines: "[data-testid='cart-item'], [data-cart-item-id], [role=listitem][data-pid]",
    empty: "[data-testid='empty-cart'], [aria-label='Your cart is empty']",
    loading: "[aria-busy=true], [data-testid='cart-skeleton']",
    key: line => line.getAttribute("data-sku") ?? line.getAttribute("data-cart-item-id"),
    title: "[data-testid='item-title'], [itemprop=name]", link: "a[href*='/p/']",
    variant: "[data-testid='item-variant']", qty: "[data-testid='item-quantity'], input[aria-label='Quantity'], select[aria-label='Quantity']",
    price: "[data-testid='item-unit-price']", eta: "[data-testid='item-delivery'], [data-testid='delivery-estimate']",
    added: "[data-testid='add-to-cart-success'], [role=status], [role=alert]"
  },
  amazon: {
    cartPath: /^\/(?:gp\/cart\/view\.html|cart)\/?$/,
    root: "#sc-active-cart, #sc-active-items, [data-name='Active Items']",
    lines: ".sc-list-item[data-asin], [data-itemid][data-asin], [id^='sc-active-'][role=listitem], li[id^='sc-active-']",
    empty: "#sc-empty-cart, .sc-your-amazon-cart-is-empty, [data-testid='empty-cart']",
    loading: "[aria-busy=true]",
    key: line => line.getAttribute("data-asin"),
    title: ".sc-product-title, .sc-product-link, .sc-grid-item-product-title", link: "a.sc-product-link, a[href*='/gp/product/'], a[href*='/dp/']",
    variant: ".sc-product-variation, #sc-product-variation-list, [data-testid='item-variant']",
    qty: "select[name=quantity], .sc-quantity-textfield, [data-a-selector='inner-value'], .sc-quantity-dropdown .a-dropdown-prompt",
    price: ".sc-product-price, [data-testid='item-unit-price']",
    eta: ".sc-delivery-guarantee, .sc-delivery-message, [data-testid='delivery-estimate'], [data-cy='delivery-recipe']",
    added: "#NATC_SMART_WAGON_CONF_MSG_SUCCESS, #attachDisplayAddBaseAlert, #huc-v2-order-row-confirm-text, [role=status]"
  }
};

/** What the shopper clicked, for the dashboard to show until the cart read finishes. */
export type Preview = Pick<Item, "key" | "name" | "pricePaise" | "priceCurrency" | "url" | "imageUrl">;
export type Adapter = {
  read(): Reading | null;
  currentPath(): boolean;
  cartCount?(): number | null;
  cartConfirmed?(): false | { cartKey: string | null };
  watchClick?(target: Element): boolean | { cartKey: string | null; preview?: Preview };
  accepted?(reading: Reading): void;
  openCart?(): boolean;
  /** The adapter fetches the full cart itself (a platform cart API), so no background tab is needed. */
  selfReads?(): boolean;
  cartPage?(): boolean;
  /** What a side cart next to the page lists, to notice edits made there. Null when there is none or it is changing. */
  sideCart?(): string | null;
  inSideCart?(target: Element): boolean;
  cartLink?(): string | null;
  dispose?(): void;
  /** Start time of the fetch, used to order snapshots across tabs. */
  readingStartedAt?(): number | undefined;
  /** Called when the adapter has a new reading without a page change. */
  subscribe?(listener: () => void): void;
};

function preview(key: string | null, name: string | null, pricePaise: number | null, url: string | null,
  imageUrl: string | null): Preview | undefined {
  const title = name?.slice(0, 220).trim();
  return key && /^[a-z0-9._:-]{1,180}$/i.test(key) && title ? { key, name: title, pricePaise, url, imageUrl } : undefined;
}

function visible(node: Element | null): node is HTMLElement {
  if (!(node instanceof HTMLElement) || !node.getClientRects().length) return false;
  const style = getComputedStyle(node);
  return style.visibility === "visible" && style.display !== "none" && !node.closest("[hidden], [aria-hidden=true]");
}

function select(root: ParentNode, css: string) {
  return [...root.querySelectorAll(css)].find(visible) ?? null;
}

function tidy(text: string | null | undefined) {
  return text?.replace(/\s+/g, " ").trim() || null;
}

function value(el: Element | null) {
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) return tidy(el.value);
  return tidy(el?.textContent);
}

function quantity(text: string | null) {
  const match = text?.match(/^(?:(?:qty|quantity)\s*:?\s*)?(\d{1,3})$/i);
  return match && +match[1] > 0 ? +match[1] : null;
}

function price(text: string | null) {
  const match = text?.match(/^(?:₹|INR|Rs\.?)[\s]*([\d,]+(?:\.\d{1,2})?)$/i);
  return match ? Math.round(Number(match[1].replaceAll(",", "")) * 100) : null;
}

function safeItem(key: string | null, name: string | null, qty: number | null,
  variant: string | null, pricePaise: number | null, url: string | null, estimate: string | null, imageUrl?: string | null): Item | null {
  if (!key || !/^[a-z0-9._:-]{1,180}$/i.test(key) || !name || !qty) return null;
  return { key, name: name.slice(0, 220).trim(), variant: variant?.slice(0, 120) ?? null, quantity: qty, pricePaise, url, delivery: parseDelivery(estimate), imageUrl };
}

function imageUrlFrom(image: HTMLImageElement, store: CartStore) {
  const candidates = [
    image.currentSrc, image.getAttribute("data-old-hires"), image.getAttribute("data-a-hires"), image.getAttribute("data-src"),
    image.getAttribute("data-image-lazy"), image.getAttribute("data-original"), image.src,
    ...(image.getAttribute("srcset") ?? "").split(",").map(part => part.trim().split(/\s+/)[0])
  ];
  for (const source of candidates) {
    const url = productImageUrl(source, store);
    if (url) return url;
  }
  const dynamic = image.getAttribute("data-a-dynamic-image");
  if (dynamic) {
    try {
      for (const source of Object.keys(JSON.parse(dynamic))) {
        const url = productImageUrl(source, store);
        if (url) return url;
      }
    } catch { /* A lazy image can briefly have incomplete attributes. */ }
  }
  return null;
}

function imageFrom(row: Element, store: CartStore, selector = "a img, img[itemprop=image], img[data-src], img") {
  for (const image of row.querySelectorAll<HTMLImageElement>(selector)) {
    const url = imageUrlFrom(image, store);
    if (url) return url;
  }
  if (store === "amazon" || store === "flipkart" || store === "myntra") {
    for (const element of row.querySelectorAll("[data-image-url], [style*='background-image']")) {
      const background = element instanceof HTMLElement ? element.style.backgroundImage.match(/^url\(["']?([^"')]+)/)?.[1] : null;
      const url = productImageUrl(element.getAttribute("data-image-url"), store) ?? productImageUrl(background, store);
      if (url) return url;
    }
  }
  return null;
}
function shippingEstimate(row: Element, css: string) {
  const candidates = [...row.querySelectorAll(css)].filter(visible)
    .map(node => value(node)).filter((text): text is string => !!text);
  return candidates.length === 1 ? candidates[0] : null;
}

const amazonCart = "[data-component-type='s-search-result'][data-asin], .s-result-item[data-asin]";
const amazonDrawer = "#nav-flyout-ewc, #ewc-content";
const amazonQtyLabel = "[aria-label*='Quantity is' i], [aria-label*='quantité' i], [aria-label*='anzahl' i], [aria-label*='cantidad' i], [aria-label*='quantità' i], [aria-label*='数量']";
const amazonEmpty = /^(?:Your (?:Amazon )?Cart is empty|Votre panier Amazon est vide|Votre panier est vide|Ihr Amazon-Einkaufswagen ist leer|Tu carrito de Amazon está vacío|Il tuo carrello Amazon è vuoto|Seu carrinho da Amazon está vazio|ショッピングカートに商品が入っていません)[.!。]?$/i;
const amazonAdd = /^(?:add to (?:your )?cart\b|ajouter au panier|in den einkaufswagen|(?:agregar|añadir) al carrito|aggiungi al carrello|adicionar ao carrinho|カートに入れる|أضف إلى العربة)/i;
const amazonAdded = /\badded to (?:your )?(?:cart|basket)\b|ajouté au panier|(?:zum|in den) einkaufswagen (?:hinzugefügt|gelegt)|(?:añadido|agregado) (?:al|a tu) carrito|aggiunto al carrello|adicionado ao carrinho|カートに(?:入れました|追加)|toegevoegd aan|lagts? till i|dodano do koszyka|sepete eklendi|تمت الإضافة/i;
const amazonTitle = "h2, [data-cy='title-recipe'] h2";
const amazonDelivery = "[data-cy='delivery-recipe'], [data-testid='delivery-estimate'], #mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE, #deliveryBlockMessage";
const amazonPrice = ".a-price:not([data-a-strike=true]) .a-offscreen, .sc-product-price, .ewc-unit-price";
const activeAmazonRow = "[id^='sc-active-'][role=listitem], li[id^='sc-active-']";

function amazonAsin(value: string | null | undefined) {
  return value && /^[A-Z0-9]{10}$/i.test(value) ? value.toUpperCase() : null;
}

function amazonName(node: Element | null) {
  const title = (value(node?.querySelector(".a-truncate-full") ?? null) ?? value(node))
    ?.replace(/\s+Opens in a new tab\s*$/i, "");
  if (!title) return null;
  // Amazon can render the full product name alongside its shortened display copy.
  const prefix = title.slice(0, 36);
  const repeatedAt = title.indexOf(prefix, prefix.length);
  return repeatedAt < 0 ? title : title.slice(0, repeatedAt).trim();
}

function amazonUnits(line: Element) {
  for (const node of line.querySelectorAll(amazonQtyLabel)) {
    if (!visible(node)) continue;
    const count = quantity(node.getAttribute("aria-label")?.match(/(?:quantity is|quantité|anzahl|cantidad|quantità|数量)\s*(?:est|ist|es|:|：)?\s*(\d+)\s*$/i)?.[1] ?? null);
    if (count) return count;
  }
  return quantity(value(select(line, selectors.amazon.qty))) ?? quantity(line.getAttribute("data-quantity"));
}

function amazonEta(container: Element) {
  const primary = select(container, amazonDelivery);
  const specific = primary ?? select(container, ".sc-delivery-guarantee, .sc-delivery-message, [data-delivery-time]");
  const read = (raw: string | null | undefined) => {
    const text = tidy(raw)?.split(/\b(?:or fastest delivery|order within)\b/i)[0]?.trim();
    return text && /\b(?:deliver(?:y|ed)?|arrival|arrives?)\b/i.test(text) && parseDelivery(text) ? text : null;
  };
  const explicit = read(specific?.innerText);
  if (explicit) return explicit;
  const candidates = new Map<string, string>();
  for (const node of container.querySelectorAll("span, div")) {
    const raw = tidy(node.textContent);
    if (!raw || raw.length > 160 || !/^(?:free |standard |expected )?delivery\b/i.test(raw) || !visible(node)) continue;
    // The cart often renders “FREE delivery” and its date in adjacent spans.
    const next = node.nextElementSibling;
    const adjacent = /^(?:free |standard |expected )?delivery$/i.test(raw) && visible(next)
      ? read(node.innerText + " " + next.innerText) : null;
    const message = read(node.innerText) ?? adjacent ?? read(node.parentElement?.innerText);
    const parsed = parseDelivery(message);
    if (message && parsed) candidates.set(parsed.from + ":" + parsed.to, message);
  }
  // Amazon's other languages and layouts.
  return candidates.size === 1 ? candidates.values().next().value ?? null : candidates.size ? null : estimateText(container);
}

function amazonDrawerLine(asin: string, store: AmazonStore | WebStoreId) {
  const drawer = select(document, amazonDrawer);
  if (!drawer) return null;
  for (const candidate of drawer.querySelectorAll<HTMLAnchorElement>("a[href*='/gp/product/'], a[href*='/dp/']")) {
    if (!visible(candidate) || productUrl(candidate.href, store)?.slice(-10) !== asin) continue;
    const row = candidate.closest("li, [role=listitem], [data-asin]");
    if (row && drawer.contains(row)) return { row, title: candidate.querySelector("img")?.alt || candidate.getAttribute("aria-label") };
  }
  return null;
}

function amazonLinkedImage(row: Element, asin: string | null, store: AmazonStore | WebStoreId) {
  if (!asin) return null;
  const container = row.closest(activeAmazonRow) ?? row.parentElement;
  for (const link of container?.querySelectorAll<HTMLAnchorElement>("a[href]") ?? []) {
    if (productUrl(link.href, store)?.slice(-10) !== asin) continue;
    const image = imageFrom(link, store, "img");
    if (image) return image;
  }
  return null;
}

function amazonCount() {
  const cart = document.querySelector("#nav-cart");
  const label = cart?.getAttribute("aria-label")?.match(/^\s*(\d+)\s+items? in cart/i)?.[1];
  const count = label ?? tidy(document.querySelector("#nav-cart-count")?.textContent);
  return count && /^\d+$/.test(count) ? Number(count) : null;
}

function usdPrice(text: string | null) {
  const match = text?.match(/^(?:US\s*\$|USD\s*\$?)\s*([\d,]+(?:\.\d{1,2})?)$/i);
  return match ? Math.round(Number(match[1].replaceAll(",", "")) * 100) : null;
}

function amazonUsdRow(row: Element) {
  // Amazon can display a shopper's chosen currency on amazon.com.
  try {
    const amount = row.getAttribute("data-displayprice");
    const currency = JSON.parse(row.getAttribute("data-subtotal") ?? "null")?.subtotal?.code;
    if (currency === "USD" && amount && /^\d+(?:\.\d{1,2})?$/.test(amount)) return Math.round(Number(amount) * 100);
  } catch { /* The cart can render before its price metadata is ready. */ }
  return usdPrice(value(select(row, amazonPrice)));
}

/** A price on a regional Amazon store, accepted only in that store's own currency. */
function regionalPrice(text: string | null, currency: Item["priceCurrency"] & string) {
  if (!text || text.length > 40) return null;
  const money = parseMoney(text, currency);
  return money?.currency === currency ? money.minor : null;
}

function amazonRegionalRow(row: Element, currency: Item["priceCurrency"] & string) {
  try {
    const amount = row.getAttribute("data-displayprice");
    const code = JSON.parse(row.getAttribute("data-subtotal") ?? "null")?.subtotal?.code;
    if (code === currency && amount && /^\d+(?:\.\d{1,3})?$/.test(amount)) return toMinor(Number(amount), currency);
  } catch { /* The cart can render before its price metadata is ready. */ }
  return regionalPrice(value(select(row, amazonPrice)), currency);
}

function amazonAdapter(store: AmazonStore | WebStoreId): Adapter {
  const config = selectors.amazon;
  const us = store === "amazon-us";
  const regional = store !== "amazon" && !us;
  const home = storeCurrency(store);
  // Amazon's overseas stores show the shopper's own currency when browsed from abroad (INR on Amazon UK from India).
  const local = (): Item["priceCurrency"] & string => {
    if (!regional) return home;
    try {
      const code = JSON.parse(document.querySelector("[data-subtotal]")?.getAttribute("data-subtotal") ?? "null")?.subtotal?.code;
      const parsed = priceCurrency.safeParse(code);
      if (parsed.success) return parsed.data;
    } catch { /* Fall back to the shown price text. */ }
    const shown = parseMoney(value(select(document, amazonPrice)) ?? "", home)?.currency;
    return shown ?? home;
  };
  const parsedPrice = us ? usdPrice : regional ? (text: string | null) => regionalPrice(text, local()) : price;
  const rowPrice = (row: Element) => us ? amazonUsdRow(row) : regional ? amazonRegionalRow(row, local())
    : price(value(select(row, config.price))) ?? price(value(select(row, amazonPrice)));
  const currency = (item: Item): Item => store !== "amazon" ? { ...item, priceCurrency: local() } : item;
  const eligible = () => !/(?:^|\/)(?:login|signin|sign-in|ap|address|payment|order|orders|captcha|checkout)(?:\/|$)/i.test(location.pathname)
    && !/^\/gp\/(?:buy|css)(?:\/|$)/i.test(location.pathname);
  const pending = new Map<string, {
    name: string; price: number | null; eta: string | null; card: Element | null;
    units: number | null; total: number | null; at: number; clicks: number; image: string | null;
    signals: Map<HTMLElement, string>; path: string;
  }>();
  const signals = () => [...document.querySelectorAll(config.added)].filter(visible);
  const signalText = (node: HTMLElement) => tidy(node.innerText || node.getAttribute("aria-label")) ?? "";
  const added = (text: string) => amazonAdded.test(text) &&
    !/\b(?:could not|not added|couldn.t|unable|failed|error)\b|n.a pas|konnte nicht|no se ha|impossibile|não foi/i.test(text);
  let acknowledged: { key: string; reading: Reading; units: number; total: number | null; changes: number } | null = null;
  let landingConfirmed = false;
  const canonical = (asin: string) => location.origin + "/dp/" + asin;
  return {
    currentPath: eligible,
    cartCount: amazonCount,
    // An add from a product page can open Amazon's post-add page in the same tab. Its confirmation
    // shows the cart already has the item, so the cart can be read at once.
    cartConfirmed() {
      if (landingConfirmed || !/^\/(?:cart\/smart-wagon|gp\/huc\/view\.html)\/?$/i.test(location.pathname)) return false;
      if (!signals().some(node => added(signalText(node)))) return false;
      landingConfirmed = true;
      return { cartKey: null };
    },
    watchClick(target) {
      if (!eligible()) return false;
      const control = target.closest("button, input[type=submit], input[type=button], [role=button], a[aria-label]");
      if (!control || control.matches("[disabled], [aria-disabled=true]")) return false;
      const label = control.getAttribute("aria-label") || value(control) || "";
      if (config.cartPath.test(location.pathname)) {
        return !!control.closest(config.lines) && /^(?:increase quantity|decrease quantity|delete|remove|save for later)/i.test(label);
      }
      if (control.id !== "add-to-cart-button" && !amazonAdd.test(label.trim())) return false;
      const card = control.closest(amazonCart);
      const detail = !card && productUrl(location.href, store);
      const asin = amazonAsin(card?.getAttribute("data-asin") ?? (detail ? detail.slice(-10) : null));
      const section = card ?? document.querySelector("#dp, #ppd");
      const name = section && amazonName(select(section, card ? amazonTitle : "#productTitle"));
      if (!asin || !section || !name) return { cartKey: asin };
      const alreadyPending = pending.get(asin);
      if (alreadyPending && Date.now() - alreadyPending.at <= 11000) {
        alreadyPending.clicks++;
        alreadyPending.at = Date.now();
        return { cartKey: asin, preview: preview(asin, alreadyPending.name, alreadyPending.price, canonical(asin), alreadyPending.image) };
      }
      const prior = amazonDrawerLine(asin, store);
      const units = prior ? amazonUnits(prior.row) : card ? amazonUnits(card) : null;
      const intent = {
        name, price: parsedPrice(value(select(section, amazonPrice))), eta: amazonEta(section),
        card, units, total: amazonCount(), at: Date.now(), clicks: 1,
        signals: new Map(signals().map(node => [node, signalText(node)])), path: location.pathname,
        image: imageFrom(section, store, card ? "img.s-image, a img" : "#landingImage, #imgTagWrapperId img")
      };
      pending.set(asin, intent);
      return { cartKey: asin, preview: preview(asin, name, intent.price, canonical(asin), intent.image) };
    },
    accepted(reading) {
      if (acknowledged?.reading === reading) {
        const intent = pending.get(acknowledged.key);
        if (intent && intent.clicks > acknowledged.changes) {
          intent.clicks -= acknowledged.changes;
          intent.units = acknowledged.units;
          intent.total = acknowledged.total;
        } else pending.delete(acknowledged.key);
        acknowledged = null;
      }
    },
    read() {
      if (!eligible()) return null;
      if (config.cartPath.test(location.pathname)) {
        const root = select(document, config.root);
        if (root && (root.getAttribute("aria-busy") === "true" || select(root, config.loading))) return { kind: "attention" };
        const rows = [...(root ?? document).querySelectorAll(root ? config.lines : activeAmazonRow)].filter(node =>
          visible(node) && !node.parentElement?.closest(config.lines)
          && !node.closest(".sc-list-item-removed, [data-removed='true'], #sc-saved-cart"));
        if (!rows.length) {
          const empty = select(document, config.empty) || [...document.querySelectorAll("h1, h2, h3")].find(node =>
            visible(node) && amazonEmpty.test(value(node) ?? ""));
          return empty ? { kind: "snapshot", items: [] } : { kind: "attention" };
        }
        const items: Item[] = [];
        for (const row of rows) {
          const link = select(row, config.link);
          const url = link instanceof HTMLAnchorElement ? productUrl(link.href, store) : null;
          const asin = amazonAsin(config.key(row) ?? url?.slice(-10));
          const title = amazonName(select(row, config.title)) ?? amazonName(select(row, "h2, h3, h4"))
            ?? amazonName(link) ?? tidy(row.getAttribute("data-producttitle")) ?? link?.querySelector("img")?.alt ?? null;
          const image = imageFrom(row, store, ".sc-product-image img, img.sc-product-image, a img, img")
            ?? amazonLinkedImage(row, asin, store);
          const item = safeItem(asin, title, amazonUnits(row),
            value(select(row, config.variant)), rowPrice(row),
            asin ? canonical(asin) : null, amazonEta(row), image);
          if (!item || items.some(previous => previous.key === item.key)) return { kind: "attention" };
          items.push(currency(item));
        }
        return items.length <= 150 ? { kind: "snapshot", items } : { kind: "attention" };
      }
      if (acknowledged) return acknowledged.reading;
      for (const [asin, intent] of pending) {
        if (location.pathname !== intent.path || Date.now() - intent.at > 11000) {
          pending.delete(asin);
          continue;
        }
        const matched = amazonDrawerLine(asin, store);
        const row = matched?.row ?? (intent.card?.isConnected ? intent.card : null);
        const units = row ? amazonUnits(row) : null;
        const total = amazonCount();
        const countGrew = intent.total !== null && total !== null && total > intent.total;
        const before = intent.units ?? 0;
        if (row && units && units > before && (countGrew || intent.units !== null || (!matched && !!intent.card))) {
          const item = safeItem(asin, matched?.title || intent.name, units, null,
            parsedPrice(value(select(row, amazonPrice))) ?? intent.price,
            canonical(asin), amazonEta(row) ?? intent.eta, imageFrom(row, store) ?? intent.image);
          if (item) {
            const changes = intent.units !== null ? units - intent.units
              : countGrew && intent.total !== null && total !== null ? total - intent.total : 1;
            acknowledged = { key: asin, reading: { kind: "add", item: currency(item) }, units, total, changes: Math.max(1, changes) };
            return acknowledged.reading;
          }
        }
        const confirmed = signals().some(node => {
          const text = signalText(node);
          if (text === intent.signals.get(node) || !added(text)) return false;
          const owner = amazonAsin(node.closest("[data-asin]")?.getAttribute("data-asin"));
          if (owner) return owner === asin;
          const ids = new Set([...node.querySelectorAll<HTMLAnchorElement>("a[href]")]
            .map(link => productUrl(link.href, store)?.slice(-10)).filter(Boolean));
          if (ids.size) return ids.size === 1 && ids.has(asin);
          return intent.card ? intent.card.contains(node) : productUrl(location.href, store)?.slice(-10) === asin;
        });
        if (confirmed) {
          const item = safeItem(asin, intent.name, 1, null, intent.price, canonical(asin), intent.eta, intent.image);
          if (item) {
            acknowledged = { key: asin, reading: { kind: "amazon-presence", item: currency(item) }, units: before, total, changes: intent.clicks };
            return acknowledged.reading;
          }
        }
      }
      return null;
    }
  };
}

const flipkartConfig = selectors.flipkart;
const flipkartProduct = "[data-testid='product-card'], [data-pid], [data-sku]";
const flipkartSaved = "[data-testid='saved-for-later'], [aria-label='Saved for later']";
const flipkartControls = "button, [role=button], input[type=button], input[type=submit]";
const flipkartCartAdd = /^add(?: .{1,180})? to (?:your )?cart$/i;
const flipkartShortAdd = /^add(?: item)?$/i;
const flipkartAddIcon = "svg:has(clipPath[id^='AddToCart_'], use[href^='#AddToCart'])";

function flipkartCartCount() {
  let hasCart = false;
  for (const link of document.querySelectorAll<HTMLAnchorElement>("a[href*='/viewcart']")) {
    if (link.origin !== location.origin || !flipkartConfig.cartPath.test(link.pathname) || !visible(link)) continue;
    for (const label of [tidy(link.innerText), tidy(link.getAttribute("aria-label"))]) {
      const count = label?.match(/^(?:(\d{1,3})\s*cart|cart\s*[:,(]?\s*(\d{1,3})(?:\s+items?)?\)?)$/i);
      if (count) return Number(count[1] ?? count[2]);
      if (/^cart$/i.test(label ?? "")) hasCart = true;
    }
  }
  return hasCart ? 0 : null;
}

function flipkartText(node: HTMLElement) {
  return tidy(node.getAttribute("aria-label")) ?? tidy(node.innerText) ?? value(node) ?? "";
}

function flipkartLabels(root: ParentNode, label: RegExp) {
  return [...root.querySelectorAll("button, [role=button], h1, h2, h3, p, span, div")]
    .filter(visible).filter(node => !node.childElementCount && label.test(flipkartText(node)));
}

function titleKey(title: string, variant: string | null) {
  let hash = 2166136261;
  for (const character of (title + "\n" + (variant ?? "")).normalize("NFKC").toLowerCase()) {
    hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
  }
  return "title:" + (hash >>> 0).toString(16);
}

// Stock and urgency notes that Flipkart renders inside a cart row, sometimes above the product name.
const flipkartStockLabel = /^(?:only (?:\d+|a few|few) (?:items? )?left|(?:hurry|selling fast|few left|almost gone|limited stock|in stock|out of stock|sold out|currently unavailable|not deliverable|price (?:dropped|increased))\b)/i;

function flipkartCartTitle(row: Element) {
  const labels = flipkartLabels(row, /\S/);
  const quantityIndex = labels.findIndex(label => /^(?:qty|quantity)\s*:?\s*\d{1,3}$/i.test(flipkartText(label)));
  const end = labels.findIndex((label, index) => index > quantityIndex && /^₹\s*\d/i.test(flipkartText(label)));
  if (quantityIndex < 0 || end <= quantityIndex) return null;
  const names = labels.slice(quantityIndex + 1, end).map(flipkartText).filter(text =>
    text.length >= 5 && /\p{L}/u.test(text) && !/^(?:zoom|remove|save for later|buy this now|\w+\s*:|[\d.]+(?:\s|%|$))/i.test(text)
    && !flipkartStockLabel.test(text));
  const first = names[0];
  if (!first) return null;
  return names.find(name => name.startsWith(first + ",")) ?? first;
}

function flipkartKey(row: Element | null, url?: string) {
  const canonical = url && productUrl(url, "flipkart");
  const product = canonical ? new URL(canonical) : null;
  const pid = row?.getAttribute("data-pid") ?? product?.searchParams.get("pid");
  if (pid && /^[a-z0-9]{5,40}$/i.test(pid)) return pid.toUpperCase();
  return row && flipkartConfig.key(row);
}

function flipkartLink(row: Element) {
  const links = [...row.querySelectorAll<HTMLAnchorElement>(flipkartConfig.link)]
    .filter(link => visible(link) && productUrl(link.href, "flipkart"));
  return links.find(link => tidy(link.innerText) && !/^₹/.test(link.innerText.trim()))
    ?? links.find(link => link.querySelector("img"));
}

function flipkartQuickAddLink(control: Element) {
  for (let row = control.parentElement, depth = 0; row && depth < 6; row = row.parentElement, depth++) {
    const urls = new Set([...row.querySelectorAll<HTMLAnchorElement>(flipkartConfig.link)]
      .filter(visible).map(link => productUrl(link.href, "flipkart")).filter(Boolean));
    if (urls.size > 1) return null;
    if (urls.size === 1) return urls.values().next().value ?? null;
  }
  return null;
}

function flipkartPurchaseBarIcon(control: HTMLElement) {
  const { width, height } = control.getBoundingClientRect();
  if (!width || !height || width > 76 || height > 76) return false;
  if (!control.querySelector("svg, img")) return false;
  for (let bar = control.parentElement, depth = 0; bar && depth < 3; bar = bar.parentElement, depth++) {
    if (bar.getBoundingClientRect().height > 120) break;
    const buyNow = flipkartLabels(bar, /^buy now\b/i).length > 0;
    const buyWithEmi = flipkartLabels(bar, /^buy with emi\b/i).length > 0;
    if (buyNow || buyWithEmi) return buyNow && buyWithEmi;
  }
  return false;
}

const flipkartPriceAmount = /^(?:(?:₹|INR|Rs\.?)\s*)?[\d,]+(?:\.\d{1,2})?$/i;
const flipkartOfferLabel = /^(?:buy at|offer price|effective price|(?:with|after) (?:an? )?(?:offer|coupon)|(?:bank|card|exchange) offer|apply (?:an? )?coupon|cashback|emi|buy with emi|you save|save|savings|discount|extra|subtotal|total)\b/i;
const flipkartFeeLabel = /^(?:\+\s*(?:₹|INR|Rs\.?)|(?:protect promise|platform|handling|shipping|delivery|packaging) (?:fee|charge)\b)/i;
const flipkartQualifiedAmount = /(?:₹|INR|Rs\.?)\s*[\d,.]+\s*(?:\/\s*(?:mo|month)|per month|off|cashback|(?:with|after) (?:an? )?(?:offer|coupon)|(?:protect promise|platform|handling|shipping|delivery|packaging) (?:fee|charge))\b/i;

function flipkartListedPrice(scope: Element) {
  const candidates = new Map<HTMLElement, number>();
  const crossedPrices: HTMLElement[] = [];
  for (const node of scope.querySelectorAll("span, div, p, strong, b, s, del, strike")) {
    if (!visible(node) || node.childElementCount) continue;
    const text = flipkartText(node);
    if (!flipkartPriceAmount.test(text)) continue;
    let crossed = false;
    let offerOrFee = false;
    for (let part: HTMLElement | null = node; part && part !== scope; part = part.parentElement) {
      const label = flipkartText(part);
      if ((flipkartOfferLabel.test(label) || flipkartFeeLabel.test(label) || flipkartQualifiedAmount.test(label))
          && (label.match(/₹|\bINR\b|\bRs\./gi)?.length ?? 0) <= 1) {
        offerOrFee = true;
        break;
      }
      if (part.matches("del, s, strike") || getComputedStyle(part).textDecorationLine.includes("line-through")) crossed = true;
    }
    if (offerOrFee) continue;
    if (crossed) crossedPrices.push(node);
    else {
      const amount = price(text);
      if (amount !== null) candidates.set(node, amount);
    }
  }

  const amounts = new Set(candidates.values());
  if (amounts.size <= 1) return amounts.values().next().value ?? null;

  // A sale price can share a group with a struck-through MRP, even when the MRP has no ₹ sign.
  // Use the closest such group only when it identifies a single amount.
  const sellingPrices = new Set<number>();
  for (const crossed of crossedPrices) {
    for (let group = crossed.parentElement; group && group !== scope; group = group.parentElement) {
      const container = group;
      const local = new Set([...candidates].filter(([node]) => container.contains(node)).map(([, amount]) => amount));
      if (!local.size) continue;
      if (local.size === 1) sellingPrices.add(local.values().next().value!);
      break;
    }
  }
  return sellingPrices.size === 1 ? sellingPrices.values().next().value ?? null : null;
}

/** The product the shopper is adding, from its listing card or from the product page's own metadata. */
function flipkartPreview(card: Element | null, url: string | null | undefined, key: string | null) {
  const link = productUrl(url ?? null, "flipkart");
  if (card) {
    const anchor = flipkartLink(card);
    const name = value(select(card, flipkartConfig.title)) ?? tidy(anchor?.title) ?? tidy(anchor?.innerText)
      ?? tidy(anchor?.querySelector("img")?.alt);
    return preview(key, name, flipkartListedPrice(card), link, imageFrom(card, "flipkart"));
  }
  if (!productUrl(location.href, "flipkart")) return undefined;
  const meta = (property: string) => document.querySelector<HTMLMetaElement>(`meta[property='${property}'], meta[name='${property}']`)?.content;
  const name = value(select(document, "h1")) ?? tidy(meta("og:title"));
  const image = productImageUrl(meta("og:image"), "flipkart") ?? imageFrom(document.body, "flipkart", "img");
  return preview(key, name, null, link, image);
}

function flipkartAddAction(target: Element) {
  if (target.closest("[disabled], [aria-disabled=true]")) return null;
  const currentProduct = productUrl(location.href, "flipkart");
  for (let node: Element | null = target, depth = 0; node && depth < 8; node = node.parentElement, depth++) {
    if (!visible(node)) continue;
    const text = tidy(node.innerText);
    // Flipkart can render the add action as an unlabeled icon beside the two purchase buttons.
    if (!text && (node.querySelector(flipkartAddIcon)?.getClientRects().length ||
        (currentProduct && flipkartPurchaseBarIcon(node)))) {
      const card = node.closest(flipkartProduct);
      const url = (card && flipkartLink(card)?.href) ?? currentProduct ?? flipkartQuickAddLink(node);
      const cartKey = flipkartKey(card, url ?? undefined);
      return { cartKey, preview: flipkartPreview(card, url, cartKey) };
    }
    const labels = [text, tidy(node.getAttribute("aria-label")), tidy(node.getAttribute("title")), value(node)];
    const labeledControl = node.matches(flipkartControls + ", [tabindex], [aria-label], [title]");
    const explicitAdd = labeledControl
      ? labels.some(label => label && flipkartCartAdd.test(label))
      : /^add to (?:your )?cart$/i.test(text ?? "");
    const shortAdd = labeledControl && labels.some(label => label && flipkartShortAdd.test(label));
    if (!explicitAdd && !shortAdd) continue;

    const card = node.closest(flipkartProduct);
    const url = (card && flipkartLink(card)?.href) ?? currentProduct ?? flipkartQuickAddLink(node);
    const key = flipkartKey(card, url ?? undefined);
    // An explicit cart action can trigger a full cart read even when the listing has no product link.
    if (explicitAdd || key || url || card?.matches("[data-testid='product-card']")) {
      return { cartKey: key, preview: flipkartPreview(card, url, key) };
    }
  }
  return null;
}

function flipkartQuantity(row: Element) {
  const field = select(row, flipkartConfig.qty);
  const explicit = quantity(value(field)) ?? quantity(row.getAttribute("data-quantity"));
  if (explicit) return explicit;
  const label = flipkartLabels(row, /^(?:qty|quantity)\s*:?\s*\d{1,3}$/i);
  if (label.length === 1) return quantity(value(label[0]));
  for (const field of row.querySelectorAll<HTMLInputElement>("input")) {
    const group = field.parentElement?.parentElement;
    if (!visible(field) || !group || !flipkartLabels(group, /^(?:\+|increase quantity)$/i).length
      || !flipkartLabels(group, /^(?:-|−|decrease quantity)$/i).length) continue;
    const units = quantity(value(field));
    if (units) return units;
  }
  return null;
}

function flipkartDelivery(row: Element) {
  const explicit = shippingEstimate(row, flipkartConfig.eta);
  if (explicit) return explicit;
  const estimates = new Map<string, { estimate: string; express: boolean }>();
  for (const label of flipkartLabels(row, /^(?:(?:free |expected )?delivery|delivered|arrives?|get it)\b/i)) {
    const text = flipkartText(label);
    const next = label.nextElementSibling;
    const adjacent = visible(next) && !next.childElementCount ? flipkartText(next) : "";
    const express = [label.previousElementSibling, label.parentElement?.previousElementSibling]
      .filter(node => node !== undefined).filter(visible).some(node => /^express$/i.test(flipkartText(node)));
    for (const phrase of [text, text + " " + adjacent]) {
      const estimate = phrase.split(/[|•]/)[0].trim();
      const dates = parseDelivery(estimate);
      if (dates) estimates.set(dates.from + ":" + dates.to, { estimate, express });
    }
  }
  const choices = [...estimates.values()];
  if (choices.length === 1) return choices[0].estimate;
  const standard = choices.filter(choice => !choice.express);
  return standard.length === 1 ? standard[0].estimate : null;
}

function flipkartLine(row: Element, inferred = false) {
  const link = flipkartLink(row);
  const url = link instanceof HTMLAnchorElement ? link.href : undefined;
  const title = value(select(row, flipkartConfig.title)) ?? tidy(link?.title) ?? value(link ?? null)
    ?? tidy(link?.querySelector("img")?.alt) ?? (inferred ? flipkartCartTitle(row) : null);
  const units = flipkartQuantity(row);
  const variant = value(select(row, flipkartConfig.variant)) ?? (inferred && row instanceof HTMLElement
    ? row.innerText.split("\n").map(tidy).filter((text): text is string => !!text
      && /^(?:size|colou?r|material|pack of|capacity|storage|cable length)\s*:\s*[^\s]/i.test(text)).join(" · ") || null : null);
  const unitPrice = price(value(select(row, flipkartConfig.price)))
    ?? (units === 1 && (inferred || row.matches(flipkartConfig.lines)) ? flipkartListedPrice(row) : null);
  const key = flipkartKey(row, url) ?? (inferred && title ? titleKey(title, variant) : null);
  return safeItem(key, title, units, variant, unitPrice,
    productUrl(url ?? null, "flipkart"), flipkartDelivery(row), imageFrom(row, "flipkart"));
}

function flipkartVisibleCart(root: HTMLElement): Reading {
  // The signed-in desktop web cart uses text controls without stable per-item test IDs.
  const removals = flipkartLabels(root, /^remove$/i).filter(node => !node.closest(flipkartSaved));
  if (!removals.length) {
    return flipkartLabels(root, /^your cart is empty[.!]?$/i).length
      && !flipkartLabels(root, /^missing cart items\?/i).length
      ? { kind: "snapshot", items: [] } : { kind: "attention" };
  }
  if (!flipkartLabels(root, /^place order$/i).length || removals.length > 150) return { kind: "attention" };
  const items: Item[] = [];
  for (const action of removals) {
    let confirmed = false;
    for (let row = action.parentElement; row && row !== root && !row.closest(flipkartSaved); row = row.parentElement) {
      if (flipkartLabels(row, /^remove$/i).length > 1) break;
      const addBack = flipkartLabels(row, /^(?:move (?:back )?to cart|add to cart)$/i).length;
      const link = flipkartLink(row);
      if (link && addBack) { confirmed = true; break; }
      if (!link && !flipkartLabels(row, /^(?:save for later|buy this now)$/i).length) continue;
      const keys = new Set([...row.querySelectorAll<HTMLAnchorElement>(flipkartConfig.link)]
        .filter(visible).map(link => flipkartKey(null, link.href)).filter(Boolean));
      if (keys.size > 1) break;
      const item = flipkartLine(row, true);
      if (!item) continue;
      if (items.some(previous => previous.key === item.key)) return { kind: "attention" };
      items.push(item);
      confirmed = true;
      break;
    }
    if (!confirmed) return { kind: "attention" };
  }
  if (!items.length) return { kind: "attention" };
  // The price summary counts the whole cart. Rows can render after it, so a cart that does not match
  // it yet is incomplete. Reading it anyway would record its missing items as removed.
  const summary = flipkartLabels(root, /^price\s*\(\s*\d{1,3}\s+items?\s*\)$/i)
    .map(label => Number(flipkartText(label).match(/\d+/)?.[0]));
  const units = items.reduce((total, item) => total + item.quantity, 0);
  if (summary.length && !summary.some(count => count === items.length || count === units)) return { kind: "attention" };
  return { kind: "snapshot", items };
}

function flipkartCart(): Reading {
  const root = select(document, flipkartConfig.root);
  if (!root) {
    const desktop = select(document, "#container");
    return desktop && !desktop.matches("[aria-busy=true]") ? flipkartVisibleCart(desktop) : { kind: "attention" };
  }
  if (root.matches(flipkartConfig.loading) || select(root, flipkartConfig.loading)) return { kind: "attention" };
  const rows = [...root.querySelectorAll(flipkartConfig.lines)].filter(row =>
    visible(row) && !row.closest(flipkartSaved) && !row.parentElement?.closest(flipkartConfig.lines));
  const count = root.getAttribute("data-cart-line-count");
  if (rows.length > 150 || (count !== null && (!/^\d+$/.test(count) || Number(count) !== rows.length))) return { kind: "attention" };
  if (!rows.length) return select(root, flipkartConfig.empty) ? { kind: "snapshot", items: [] } : { kind: "attention" };
  const items = rows.map(row => flipkartLine(row)).filter((item): item is Item => item !== null);
  return items.length === rows.length && new Set(items.map(item => item.key)).size === items.length
    ? { kind: "snapshot", items } : { kind: "attention" };
}

function flipkartAdapter(): Adapter {
  const onCart = () => flipkartConfig.cartPath.test(location.pathname);
  const eligible = () => !/(?:^|\/)(?:login|sign-in|signin|account|address|checkout|payment|order|orders|captcha)(?:\/|$)/i.test(location.pathname);
  const messages = () => [...document.querySelectorAll(flipkartConfig.added)].filter(visible);
  const signature = (node: HTMLElement) => JSON.stringify([node.innerText, node.getAttribute("data-pid"),
    node.getAttribute("data-sku"), value(select(node, flipkartConfig.qty))]);
  const pending = new Map<string | null, { before: Map<Element, string>; expires: number }>();
  let confirmation: { key: string | null; reading: Reading } | undefined;

  return {
    currentPath: eligible,
    cartCount: flipkartCartCount,
    watchClick(target) {
      if (!eligible()) return false;
      if (!onCart()) {
        const action = flipkartAddAction(target);
        if (!action) return false;
        pending.set(action.cartKey, { before: new Map(messages().map(node => [node, signature(node)])), expires: Date.now() + 11000 });
        return action;
      }
      let control = target.closest(flipkartControls);
      if (!visible(control) || !/^(?:increase|decrease|remove|save for later|[+−-])/i.test(flipkartText(control))) {
        for (let candidate: Element | null = target, depth = 0; candidate && depth < 5; candidate = candidate.parentElement, depth++) {
          if (visible(candidate) && /^(?:remove|save for later|[+−-])$/i.test(flipkartText(candidate))) {
            control = candidate;
            break;
          }
        }
      }
      if (!visible(control) || control.closest("[disabled], [aria-disabled=true]")) return false;
      return /^(?:(?:increase|decrease|remove|save for later)\b|[+−-]$)/i.test(flipkartText(control));
    },
    accepted(reading) {
      if (confirmation?.reading !== reading) return;
      pending.delete(confirmation.key);
      confirmation = undefined;
    },
    read() {
      if (!eligible()) return null;
      if (onCart()) {
        pending.clear();
        confirmation = undefined;
        return flipkartCart();
      }
      if (confirmation) return confirmation.reading;
      for (const [key, intent] of pending) {
        if (intent.expires < Date.now()) { pending.delete(key); continue; }
        const fresh = messages().filter(node => {
          const text = tidy(node.innerText) ?? "";
          return intent.before.get(node) !== signature(node) && /\b(?:added to (?:your )?cart|successfully added)\b/i.test(text)
            && !/\b(?:could not|couldn.t|not added|unable|failed|error)\b/i.test(text);
        });
        // A confirmation’s product identity and absolute cart quantity must match the observed click.
        const item = key && fresh.map(row => flipkartLine(row)).find(item => item?.key === key);
        const unnamed = fresh.some(node => {
          const link = select(node, flipkartConfig.link);
          const confirmedKey = flipkartKey(node, link instanceof HTMLAnchorElement ? link.href : undefined);
          return !key || !confirmedKey || confirmedKey === key;
        });
        if (item || unnamed) {
          confirmation = { key, reading: item ? { kind: "add", item } : { kind: "attention" } };
          return confirmation.reading;
        }
      }
      return null;
    }
  };
}

const myntraSavedItems = "[data-testid='saved-for-later'], [data-testid='wishlist'], [class~='itemBlock-base-wishlistSection']";
const myntraOutOfStock = ".itemComponents-base-oosMessage, .itemComponentsRevamp-base-oosMessage";
const myntraAction = /^(?:add(?: .{1,180})? to (?:your )?bag|move to bag)$/i;
const myntraSizePicker = "[data-testid='add-to-bag-size-picker'], [role=dialog][aria-label*='add to bag' i], [class*='product-sizeModal']";
const myntraWishlistControl = ".pdp-add-to-wishlist, .pdp-wishlist, .product-wishlist, [data-testid='wishlist-toggle']";
const myntraProductCard = ".product-base, [data-testid='product-card']";
const addWishlist = /^(?:wishlist|add to (?:your )?wishlist)$/i;
const removeWishlist = /^(?:wishlisted|remove from (?:your )?wishlist|added to (?:your )?wishlist)$/i;

function myntraWishlistState(control: HTMLElement) {
  const label = tidy(control.getAttribute("aria-label")) ?? tidy(control.innerText) ?? "";
  if (control.getAttribute("aria-pressed") === "true" || removeWishlist.test(label)) return true;
  if (control.getAttribute("aria-pressed") === "false" || addWishlist.test(label)) return false;
  return null;
}

function myntraProductItem(scope: HTMLElement, url: string) {
  const id = url.match(/\/(\d+)\/buy\/?$/)?.[1];
  if (!id) return null;
  const brand = value(select(scope, ".pdp-title, .product-brand, [data-testid='product-brand']"));
  const name = value(select(scope, ".pdp-name, .product-product, [data-testid='product-name']") ?? select(scope, "h1"));
  const title = brand && name && !name.toLowerCase().startsWith(brand.toLowerCase()) ? brand + " " + name : name ?? brand;
  const currentPrice = value(select(scope, ".pdp-price strong, .product-discountedPrice, [data-testid='product-price']"));
  const gallery = scope === document.body ? select(scope, ".image-grid-container, [data-testid='product-gallery']") : scope;
  const image = gallery ? imageFrom(gallery, "myntra") : null;
  return safeItem("style:" + id, title, 1, null, price(currentPrice), url, null, image);
}

const myntraSizeLabel = /^(?:[a-z]{1,5}|(?:(?:uk|us|eu|in)\s*)?\d{1,3}(?:\.\d)?|one\s*size)$/i;

function myntraProductSize(chosen: HTMLElement | null) {
  const selected = chosen ?? select(document, ".size-buttons-size-button-selected, [data-testid='size-option'][aria-pressed=true]");
  const label = select(selected ?? document, ".size-buttons-unified-size, [data-testid='size-label']");
  if (!selected) {
    const options = [...document.querySelectorAll(".size-buttons-size-button")].filter(visible);
    if (options.length !== 1) return null;
    const only = tidy(select(options[0], ".size-buttons-unified-size")?.innerText ?? options[0].innerText);
    return /^one\s*size$/i.test(only ?? "") ? "Onesize" : null;
  }
  const size = (tidy(selected.getAttribute("data-size")) ?? tidy(label?.innerText) ?? tidy(selected.innerText))
    ?.replace(/^size\s*:\s*|^size\s+/i, "");
  return size && myntraSizeLabel.test(size) ? size : null;
}

function myntraLine(row: Element): Item | null {
  const config = selectors.myntra;
  const title = select(row, config.title);
  const link = [...row.querySelectorAll<HTMLAnchorElement>(config.link)]
    .map(anchor => productUrl(anchor.href, "myntra")).find(Boolean) ?? null;
  const sizeField = select(row, "[data-testid='cart-item-size-value']") ?? select(row, config.variant);
  const size = tidy(sizeField?.getAttribute("data-size") ?? value(sizeField))
    ?.replace(/^size\s*:\s*/i, "").trim();
  const style = link?.match(/\/(\d+)\/buy\/?$/)?.[1]
    ?? row.getAttribute("data-style-id") ?? row.getAttribute("data-product-id");
  // Sizes of one listing are distinct cart lines. Do not guess a size or merge variants.
  const key = myntraBagKey(style, size) ?? row.getAttribute("data-sku");
  const quantityField = select(row, "[data-testid='cart-item-qty-value']") ?? select(row, config.qty);
  const units = quantity(row.getAttribute("data-quantity") ?? value(quantityField))
    ?? quantity(tidy(quantityField?.getAttribute("aria-label")));
  const brand = value(select(row, "[class~='itemContainer-base-brand'], [data-testid='bag-brand']"));
  const name = value(title);
  const fullName = brand && name && !name.toLowerCase().startsWith(brand.toLowerCase()) ? brand + " " + name : name;
  const explicitPrice = price(value(select(row, config.price)));
  const priceGroup = select(row, ".itemContainer-base-price");
  const linePrice = price(value(priceGroup && select(priceGroup,
    ":scope > .itemComponents-base-price, :scope > .itemComponentsRevamp-base-price")));
  // The desktop price group shows the line total. The struck-through MRP is in a separate child.
  const unitPrice = linePrice !== null && units && linePrice % units === 0 ? linePrice / units : null;
  const legacyPrice = units === 1 && !priceGroup ? price(value(select(row, ".itemComponents-base-price:not(.itemComponents-base-strike)"))) : null;
  return safeItem(key, fullName, units, size ? "Size " + size : null, explicitPrice ?? unitPrice ?? legacyPrice,
    link, shippingEstimate(row, config.eta), imageFrom(row, "myntra"));
}

function myntraAdapter(): Adapter {
  const config = selectors.myntra;
  const onCart = () => config.cartPath.test(location.pathname);
  const eligible = () => onCart() || !/(?:^|\/)(?:login|signin|sign-in|account|checkout|payment|address|orders?|captcha)(?:\/|$)/i.test(location.pathname);
  const wishes = new Map<string, { item: Item; before: boolean; control: HTMLElement; scope: HTMLElement; page: string; expires: number }>();
  let wishlistReading: Extract<Reading, { kind: "wishlist" }> | undefined;
  const bagSignal = () => !!select(document, ".pdp-goToCart, [data-testid='go-to-bag']") ||
    [...document.querySelectorAll(config.added + ", .pdp-add-to-bag")].filter(visible)
      .some(node => /^(?:(?:item )?(?:successfully )?added to (?:your )?bag|go to bag)[.!]?$/i.test(tidy(node.innerText) ?? ""));
  let bagIntent: { page: string; expires: number; item: Item | null } | undefined;
  let confirmedBag: Extract<Reading, { kind: "bag-presence" }> | undefined;

  return {
    currentPath: eligible,
    cartCount() {
      const count = tidy(select(document, ".desktop-cart .desktop-badge")?.textContent);
      return count && /^\d{1,3}$/.test(count) ? Number(count) : null;
    },
    cartConfirmed() {
      if (!bagIntent) return false;
      if (bagIntent.page !== location.pathname || bagIntent.expires < Date.now()) bagIntent = undefined;
      if (!bagIntent || !bagSignal()) return false;
      const item = bagIntent.item;
      if (item) confirmedBag = { kind: "bag-presence", item };
      bagIntent = undefined;
      return { cartKey: item?.key ?? null };
    },
    watchClick(target) {
      if (!eligible() || onCart() || target.closest("[disabled], [aria-disabled=true]")) return false;
      for (let node: Element | null = target, depth = 0; node && depth < 6; node = node.parentElement, depth++) {
        if (!visible(node)) continue;
        const label = tidy(node.getAttribute("aria-label")) ?? tidy(node.innerText) ?? value(node) ?? "";
        const wishlistState = myntraWishlistState(node);
        const product = node.closest<HTMLElement>(myntraProductCard);
        const detail = productUrl(location.href, "myntra");
        const scope = product ?? (detail && node.matches(myntraWishlistControl) ? document.body : null);
        if (scope && wishlistState !== null && (node.matches(myntraWishlistControl) || addWishlist.test(label) || removeWishlist.test(label))) {
          const link = product && select(product, "a[href*='/buy']");
          const url = product ? productUrl(link instanceof HTMLAnchorElement ? link.href : null, "myntra") : detail;
          const item = url && myntraProductItem(scope, url);
          if (item) {
            wishes.set(item.key, { item, before: wishlistState, control: node, scope, page: location.href, expires: Date.now() + 12000 });
            return true;
          }
        }
        const sizeChoice = node.matches("button, [role=button]") && !!node.closest(myntraSizePicker)
          && /^(?:size\s+)?(?:[a-z]{1,5}|(?:(?:uk|us|eu|in)\s*)?\d{1,3}(?:\.\d)?|one size)$/i.test(label)
          && !/^(?:close|back|apply|view|done)$/i.test(label);
        if (myntraAction.test(label) || myntraAction.test(tidy(node.innerText) ?? "") || sizeChoice) {
          if (!bagSignal()) {
            const link = product && select(product, "a[href*='/buy']");
            const url = detail ?? productUrl(link instanceof HTMLAnchorElement ? link.href : null, "myntra");
            const item = url && myntraProductItem(product ?? document.body, url);
            const size = detail || sizeChoice ? myntraProductSize(sizeChoice ? node : null) : null;
            const key = item && myntraBagKey(item.key.slice("style:".length), size);
            bagIntent = { page: location.pathname, expires: Date.now() + 12000,
              item: item && size && key ? { ...item, key, variant: "Size " + size } : null };
          }
          return { cartKey: null };
        }
      }
      return false;
    },
    accepted(reading) {
      if (reading === confirmedBag) confirmedBag = undefined;
      if (reading !== wishlistReading || !wishlistReading) return;
      wishes.delete(wishlistReading.item.key);
      wishlistReading = undefined;
    },
    read() {
      if (!onCart()) {
        if (confirmedBag) return confirmedBag;
        if (wishlistReading) return wishlistReading;
        for (const [key, wish] of wishes) {
          if (wish.page !== location.href || wish.expires < Date.now() || !wish.scope.isConnected) {
            wishes.delete(key);
            continue;
          }
          const control = wish.control.isConnected ? wish.control : select(wish.scope, myntraWishlistControl);
          const saved = control && visible(control) ? myntraWishlistState(control) : null;
          if (saved !== null && saved !== wish.before) {
            wishlistReading = { kind: "wishlist", item: wish.item, saved };
            return wishlistReading;
          }
        }
        return null;
      }
      const root = select(document, config.root);
      if (!root || root.matches(config.loading) || select(root, config.loading)) return { kind: "attention" };
      const rows = [...root.querySelectorAll(config.lines)].filter(row =>
        visible(row) && !row.closest(myntraSavedItems) && !row.parentElement?.closest(config.lines));
      const count = root.getAttribute("data-cart-line-count");
      if (rows.length > 150 || (count !== null && Number(count) !== rows.length)) return { kind: "attention" };
      if (!rows.length) {
        const empty = select(root, config.empty);
        return empty && (empty.matches("[data-testid='bag-empty']")
          || /\b(?:bag is empty|nothing in your bag)\b/i.test(value(empty) ?? ""))
          ? { kind: "snapshot", items: [] } : { kind: "attention" };
      }
      const items: Item[] = [];
      for (const row of rows) {
        const item = myntraLine(row);
        if (item) items.push(item);
        // Myntra omits size and quantity for sold-out rows. Other incomplete rows still block a snapshot.
        else if (!/^(?:item )?out of stock[.!]?$/i.test(value(select(row, myntraOutOfStock)) ?? "")) {
          return { kind: "attention" };
        }
      }
      return new Set(items.map(item => item.key)).size === items.length
        ? { kind: "snapshot", items } : { kind: "attention" };
    }
  };
}

const nykaaBag = "[role=dialog][aria-label='Shopping Bag' i]";
const nykaaCartPath = /^\/shoppingBag\/?$/;
const nykaaHeaderBag = "#header-bag-icon";
const nykaaAction = /^(?:add to bag(?: .{1,220})?|move to bag)$/i;
const nykaaAdded = /^(?:(?:item )?(?:successfully )?added to (?:your )?bag|product added to cart)(?:[.!]|\s+[›❯])?$/i;
const nykaaStatus = "[role=status], [role=alert], [data-test-id='add-to-bag-success']";

function nykaaProductKey(url: string | null) {
  return url?.match(/[?]skuId=(\d{1,20})$/)?.[1] ?? url?.match(/\/p\/(\d{1,20})\/?$/)?.[1] ?? null;
}

function nykaaLine(row: HTMLElement) {
  const name = value(select(row, "[data-test-id='product-name']"));
  const units = quantity(value(select(row, "[data-test-id='product-quantity-text'], [data-test-id='product-qty']")));
  const variant = [value(select(row, "[data-test-id='product-shade-text']")),
    value(select(row, "[data-test-id='product-size']"))].filter(Boolean).join(" · ") || null;
  const key = /^\d{1,20}$/.test(row.id) ? row.id : null;
  const link = [...row.querySelectorAll<HTMLAnchorElement>("a[href*='/p/']")]
    .map(anchor => productUrl(anchor.href, "nykaa")).find(url => nykaaProductKey(url) === key)
    ?? (key ? "https://www.nykaa.com/product/p/" + key : null);
  // Nykaa marks its visible line total aria-hidden because it also provides a screen-reader label.
  const total = [...row.querySelectorAll("[data-test-id='final-price']")].find(node =>
    visible(node.parentElement) && node.getClientRects().length && getComputedStyle(node).visibility === "visible");
  const linePrice = price(value(total ?? null));
  return safeItem(key, name, units, variant, units && linePrice !== null ? Math.round(linePrice / units) : null,
    link, shippingEstimate(row, "[data-test-id='product-edd-layout']"), imageFrom(row, "nykaa", "[data-test-id='product-image'] img"));
}

function nykaaPreview(control: HTMLElement) {
  const detail = productUrl(location.href, "nykaa");
  if (detail) {
    const url = new URL(detail);
    const selected = select(document, "button[id^='variant_'][aria-label$=', selected' i]");
    const sku = selected?.id.match(/^variant_(\d{1,20})$/)?.[1];
    if (sku) url.searchParams.set("skuId", sku);
    return preview(nykaaProductKey(url.href), value(select(document, "h1")), null, url.href,
      imageFrom(document.body, "nykaa", "img[alt='product image1' i], img[alt='Product' i]"));
  }
  for (let scope: HTMLElement | null = control, depth = 0; scope && depth < 7; scope = scope.parentElement, depth++) {
    const anchors = [...scope.querySelectorAll<HTMLAnchorElement>("a[href*='/p/']")];
    if (scope instanceof HTMLAnchorElement) anchors.unshift(scope);
    const links = new Set(anchors.map(anchor => productUrl(anchor.href, "nykaa")).filter(Boolean));
    if (links.size > 1) break;
    if (links.size === 1) {
      const url = [...links][0] ?? null;
      const name = value(select(scope, "[data-test-id='productName']")) ??
        tidy(control.getAttribute("aria-label")?.replace(/^add to bag\s+/i, ""));
      return preview(nykaaProductKey(url), name, price(value(select(scope, "[data-test-id='productPrice']"))),
        url, imageFrom(scope, "nykaa"));
    }
  }
  return undefined;
}

function nykaaAdapter(): Adapter {
  const eligible = () => !/^\/(?:login|sign-?in|account|myprofile|checkout|payment|address|orders?)(?:\/|$)/i.test(location.pathname);
  const confirmations = () => [...document.querySelectorAll(nykaaStatus)].filter(node =>
    visible(node) && nykaaAdded.test(tidy(node.innerText) ?? ""));
  let pending: { control: HTMLElement; statuses: Element[]; key: string | null; page: string; expires: number } | undefined;
  return {
    currentPath: eligible,
    cartCount() {
      if (select(document, nykaaBag)) return null;
      const icon = select(document, nykaaHeaderBag);
      if (!icon) return null;
      const label = icon.getAttribute("aria-label") ?? "";
      const count = quantity(value(select(icon, ".cart-count"))) ??
        quantity(label.match(/^Shopping Bag, (\d{1,3}) items?$/i)?.[1] ?? null);
      return count ?? (/^Shopping Bag$/i.test(label) ? 0 : null);
    },
    cartConfirmed() {
      if (!pending) return false;
      if (pending.page !== location.pathname || pending.expires < Date.now()) {
        pending = undefined;
        return false;
      }
      if (!nykaaAdded.test(tidy(pending.control.innerText) ?? "") &&
          !confirmations().some(node => !pending?.statuses.includes(node))) return false;
      const cartKey = pending.key;
      pending = undefined;
      return { cartKey };
    },
    watchClick(target) {
      if (target.closest(nykaaBag)) return true;
      const control = target.closest("button, [role=button], a");
      if (!visible(control) || control.closest("[disabled], [aria-disabled=true]")) return false;
      if (control.matches(nykaaHeaderBag)) return true;
      if (nykaaCartPath.test(location.pathname) ||
          ![tidy(control.getAttribute("aria-label")), tidy(control.innerText)].some(label => label && nykaaAction.test(label))) return false;
      const product = nykaaPreview(control);
      const cartKey = product?.key ?? null;
      pending = { control, statuses: confirmations(), key: cartKey, page: location.pathname, expires: Date.now() + 12000 };
      return { cartKey, preview: product };
    },
    read() {
      if (!eligible()) return null;
      const root = select(document, nykaaBag);
      if (!root) return nykaaCartPath.test(location.pathname) ? { kind: "attention" } : null;
      const loading = "[aria-busy=true], [role=progressbar], [data-test-id='error-screen']";
      if (root.matches(loading) || select(root, loading)) return { kind: "attention" };
      const rows = [...root.querySelectorAll("[data-test-id='cart_item']")].filter(visible);
      if (!rows.length) {
        return select(root, "[data-test-id='empty_bag']") ? { kind: "snapshot", items: [] } : { kind: "attention" };
      }
      if (rows.length > 150) return { kind: "attention" };
      const items: Item[] = [];
      for (const row of rows) {
        const item = nykaaLine(row);
        if (item) items.push(item);
        else if (!/^out of stock[.!]?$/i.test(value(select(row, "[data-test-id='product-warning']")) ?? "")) {
          return { kind: "attention" };
        }
      }
      return new Set(items.map(item => item.key)).size === items.length
        ? { kind: "snapshot", items } : { kind: "attention" };
    }
  };
}

const reebokCartSection = "[class*='ProductDetail_prodDetails__']";
const reebokEmptySection = "[class*='EmptyCart_emptyCartContainer_topContent__']";
const reebokCartRow = "[class*='ProductDetail_prodDetails_prodList_item__']";
const adidasCartRow = "[data-auto-id='glass-cart-line-item']";
const pumaCartRow = "[data-test-id='shopping-cart-item']";
const nikeCartImage = "img[data-at='cart-product-img']";
const athleticAdd = /^(?:add to (?:your )?(?:bag|cart)(?:\s+add to bag)?|move to bag(?: .{1,220})?)$/i;
const emptyAthleticBag = /^(?:(?:your|my) (?:shopping )?(?:bag|cart) is empty|there are no items in your (?:bag|cart)|you have no items in your (?:shopping )?(?:bag|cart)|no items in (?:your )?(?:bag|cart)|empty (?:bag|cart))[.!]?$/i;

function athleticProductId(url: string, store: AthleticStore) {
  const path = new URL(url).pathname;
  if (store === "adidas") return path.match(/\/([a-z0-9]+)\.html$/i)?.[1].toUpperCase() ?? null;
  if (store === "reebok") return path.match(/-(\d+)\.html$/)?.[1] ?? null;
  return path.match(/\/(\d+)\/?$/)?.[1] ?? null;
}

function athleticKey(id: string | null, size: string | null) {
  if (!id) return null;
  const normalized = size?.normalize("NFKC").toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^[-]+|[-]+$/g, "");
  return normalized ? id + ":" + normalized : id;
}

function lineUnitPrice(text: string | null, units: number | null) {
  const total = price(text?.replace(/(\d)\s+(?=\d)/g, "$1") ?? null);
  return units && total !== null ? Math.round(total / units) : null;
}

function athleticLine(row: HTMLElement, store: AthleticStore) {
  const link = [...row.querySelectorAll<HTMLAnchorElement>("a[href]")]
    .map(anchor => productUrl(anchor.href, store)).find(Boolean) ?? null;
  const id = link ? athleticProductId(link, store) : null;
  if (store === "puma") {
    const qty = quantity(value(select(row, "input[aria-label='Quantity']")));
    const variant = [value(select(row, "[data-test-id='color']")), value(select(row, "[data-test-id='size']"))];
    const selection = link ? new URL(link).searchParams : null;
    const key = athleticKey(id, [selection?.get("swatch") ?? variant[0], selection?.get("size") ?? variant[1]].filter(Boolean).join(":"));
    return safeItem(key, value(select(row, "[data-test-id='cart-product-title']")), qty, variant.filter(Boolean).join(" · ") || null,
      lineUnitPrice(value(select(row, "[data-test-id='item-price']")), qty), link, estimateText(row), imageFrom(row, store));
  }
  if (store === "adidas") {
    const qty = quantity(value(row.querySelector("select[data-auto-id='glass-cart-line-item-quantity-dropdown']")));
    const size = value(select(row, "[data-auto-id='cart-line-item-attribute-size']"));
    const variant = [value(select(row, "[data-auto-id='cart-line-item-attribute-color']")), size && "Size " + size];
    const priceRoot = select(row, "[data-auto-id='glass-cart-line-item-price']");
    const sale = priceRoot && select(priceRoot, ".gl-price-item--sale");
    const total = sale ? value(sale) : value(priceRoot);
    return safeItem(athleticKey(id, size), value(select(row, "[data-auto-id='glass-cart-line-item-name']")), qty,
      variant.filter(Boolean).join(" · ") || null, lineUnitPrice(total, qty), link, estimateText(row), imageFrom(row, store));
  }
  if (store === "nike") {
    const increment = row.querySelector("button[aria-label='Increment Quantity' i]");
    const qty = quantity(value(increment?.previousElementSibling ?? null));
    const heading = select(row, "[data-at='brand-name']");
    const detail = select(row, "[data-at='product-name']");
    const sizeLabel = [...row.querySelectorAll("span")].filter(visible).map(value).find(text => /^Size\s+/i.test(text ?? ""));
    const size = sizeLabel?.replace(/^Size\s+/i, "") ?? null;
    const name = [value(heading), value(detail)?.replace(/\s*\((?:UK|US|EU)\s+[\d.]+\)$/i, "")].filter(Boolean).join(" ");
    const totals = [...heading?.parentElement?.querySelectorAll("span") ?? []].filter(visible)
      .filter(node => !node.closest("s, del") && !getComputedStyle(node).textDecorationLine.includes("line-through"))
      .map(node => lineUnitPrice(value(node), qty)).filter(amount => amount !== null);
    const variant = [value(detail?.nextElementSibling?.matches("span") ? detail.nextElementSibling : null), size];
    return safeItem(athleticKey(id, size), name, qty, variant.filter(Boolean).join(" · ") || null,
      totals.length === 1 ? totals[0] : null, link, estimateText(row), imageFrom(row, store, nikeCartImage));
  }
  const image = imageFrom(row, store, "img[src*='/img/app/product/']");
  const product = id ?? image?.match(/\/(\d+)-\d+\.(?:jpg|jpeg|png|webp)$/i)?.[1] ?? null;
  const fields = [...row.querySelectorAll("[class*='ProductDetail_prodDetails_prodList_item_dropdownWrap_label__']")].filter(visible);
  const selected = (label: string) => {
    const field = fields.find(node => value(node)?.toLowerCase() === label);
    return value(field?.parentElement?.querySelector("[class*='CustomDropdown_selectedText__']") ?? null);
  };
  const size = selected("size");
  const qty = quantity(selected("quantity"));
  const name = value(select(row, "[class*='ProductDetail_prodDetails_prodList_item_name__']"));
  const total = value(select(row, "[class*='ProductDetail_prodDetails_prodList_item_price_detail_sellingPrice__']"))
    ?? value(select(row, "[class*='price_detail_price__']:not([class*='priceCut'])"));
  return safeItem(athleticKey(product, size), name && (/\breebok\b/i.test(name) ? name : "Reebok " + name),
    qty, size && "Size " + size, lineUnitPrice(total, qty), link, null, image);
}

function containingNikeRow(image: HTMLElement) {
  for (let node = image.parentElement; node && node.tagName !== "MAIN"; node = node.parentElement) {
    if (node.querySelector("[data-at='brand-name']") && node.querySelector("button[aria-label='Increment Quantity' i]")) return node;
  }
  return null;
}

function athleticAdapter(store: AthleticStore): Adapter {
  const onCart = () => cartReaderStore(location.href) === store;
  const allowedPage = () => onCart() || (storeFor(location.href) === store &&
    !/(?:^|\/)(?:checkout|auth|login|account|payment|address|orders?)(?:\/|$)/i.test(location.pathname));
  let sawReebokLine = false;
  let clickPage = "";
  let clickExpires = 0;
  let previousStatus: HTMLElement | null = null;
  const status = () => [...document.querySelectorAll("[role=alert], [role=status], [role=dialog][aria-label], h5, p")]
    .filter(visible).find(node => /^(?:successfully added to bag!?|added (?:in your|to (?:your )?) (?:cart|bag))[.!]?$/i
      .test(tidy(node.getAttribute("aria-label")) ?? value(node) ?? "")) ?? null;
  return {
    currentPath: allowedPage,
    cartCount() {
      const control = store === "adidas" ? select(document, "[data-auto-id='cart-button']")
        : store === "puma" ? select(document, "[data-test-id='nav-cart-link']") : null;
      if (!control) return null;
      const badge = control.querySelector("[data-auto-id='cart-count'], [data-test-id='nav-cart-tally-badge']");
      return quantity(value(badge)) ?? 0;
    },
    cartConfirmed() {
      if (clickExpires <= Date.now() || clickPage !== location.pathname) return false;
      const current = status();
      if (!current || current === previousStatus) return false;
      clickExpires = 0;
      return { cartKey: null };
    },
    watchClick(target) {
      if (onCart() && target.closest("main, " + reebokCartSection)) return true;
      const control = target.closest("button, [role=button]");
      if (!visible(control) || control.closest("[disabled], [aria-disabled=true]")) return false;
      if (![tidy(control.innerText), tidy(control.getAttribute("aria-label"))].some(label => label && athleticAdd.test(label))) return false;
      clickPage = location.pathname;
      clickExpires = Date.now() + 12000;
      previousStatus = status();
      const url = productUrl(location.href, store);
      const id = url && athleticProductId(url, store);
      const name = value(select(document, "main h1, h1"));
      return { cartKey: null, preview: preview(id, name, null, url, imageFrom(document.body, store)) };
    },
    read() {
      if (!onCart()) return null;
      const root = store === "puma" ? select(document, "[data-test-id='cart-section']")
        : store === "reebok" ? select(document, reebokCartSection + ", " + reebokEmptySection) : document;
      // ABFRL uses a shared bag. A page-level empty bag applies to Reebok too, while a bag
      // containing another brand's rows provides no evidence about the shopper's Reebok items.
      if (store === "reebok" && ![...document.querySelectorAll(reebokCartRow)].some(visible) &&
          [...document.querySelectorAll("h1, h2, h3, [role=heading]")].filter(visible)
            .some(heading => emptyAthleticBag.test(value(heading) ?? ""))) return { kind: "snapshot", items: [] };
      if (!root) return { kind: "attention" };
      if (store === "nike" && ![...root.querySelectorAll("h2")].filter(visible).some(node => /^Bag$/i.test(value(node) ?? ""))) {
        const empty = [...root.querySelectorAll("main h1, main h2, main p")].filter(visible)
          .some(node => emptyAthleticBag.test(value(node) ?? ""));
        return empty ? { kind: "snapshot", items: [] } : { kind: "attention" };
      }
      const rows = store === "nike"
        ? [...root.querySelectorAll(nikeCartImage)].filter(visible).map(containingNikeRow)
        : [...root.querySelectorAll(store === "adidas" ? adidasCartRow : store === "puma" ? pumaCartRow : reebokCartRow)].filter(visible);
      let lines = rows;
      if (store === "reebok") {
        lines = rows.filter(row => row && /^reebok$/i.test(value(select(row, "[class*='ProductDetail_prodDetails_prodList_item_brand__']")) ?? ""));
        sawReebokLine ||= lines.length > 0;
        if (!sawReebokLine && !lines.length && !document.referrer.startsWith("https://reebok.abfrl.in/")) return null;
      }
      if (!lines.length) {
        const empty = [...root.querySelectorAll("h1, h2, h3, h4, h5, p, [data-test-id='shopping-cart-empty']")].filter(visible)
          .some(node => emptyAthleticBag.test(value(node) ?? ""));
        return empty || (store === "reebok" && sawReebokLine && rows.length > 0)
          ? { kind: "snapshot", items: [] } : { kind: "attention" };
      }
      if (lines.length > 150) return { kind: "attention" };
      const items = lines.map(row => row && athleticLine(row, store));
      if (!items.every((item): item is Item => !!item) || new Set(items.map(item => item.key)).size !== items.length) {
        return { kind: "attention" };
      }
      const count = store === "puma" ? select(root, "[data-test-id='shopping-cart-item-count']")
        : store === "adidas" ? select(root, "[data-auto-id='glass-cart-total-quantity']") : null;
      const expected = value(count)?.match(/^\((\d+)(?: items?)?\)$/i)?.[1];
      return expected && items.reduce((sum, item) => sum + item.quantity, 0) !== Number(expected)
        ? { kind: "attention" } : { kind: "snapshot", items };
    },
  };
}

const cultureCircleBag = 'button[aria-label="Shopping bag"], #navbar-desktop-cart';
const cultureCircleRemove = 'button[aria-label="Remove item"]';
const cultureCircleClose = 'button[aria-label="Close cart"]';

function cultureCircleDrawer() {
  return select(document, '[role="dialog"][data-state="open"]:has(' + cultureCircleClose + ')');
}

function cultureCircleImageId(url: string | null) {
  return url?.match(/\/productsimages\/(?:image-hygiene\/p|product\/)(\d+)\//)?.[1] ?? null;
}

function cultureCircleProductLinks() {
  const links = new Map<string, string>();
  for (const anchor of document.querySelectorAll<HTMLAnchorElement>('a[href*="/products/all/"]:has(img)')) {
    const url = productUrl(anchor.href, "culture-circle");
    const image = imageFrom(anchor, "culture-circle", "img");
    const id = cultureCircleImageId(image);
    if (url && id) links.set(id, url);
  }
  const current = productUrl(location.href, "culture-circle");
  if (!current) return links;
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const product = JSON.parse(script.textContent ?? "");
      if (product?.["@type"] !== "Product") continue;
      for (const image of Array.isArray(product.image) ? product.image : [product.image]) {
        if (typeof image !== "string") continue;
        const id = cultureCircleImageId(productImageUrl(image, "culture-circle"));
        if (id) links.set(id, current);
      }
    } catch { /* Cart rows can still be read while product metadata loads. */ }
  }
  return links;
}

function cultureCircleCartLine(control: HTMLElement, drawer: HTMLElement, links: Map<string, string>) {
  let row = control.parentElement;
  while (row && row !== drawer && !row.querySelector('img[alt]:not([alt=""])')) row = row.parentElement;
  if (!row || row === drawer || row.querySelectorAll(cultureCircleRemove).length !== 1) return null;
  const image = row.querySelector<HTMLImageElement>('img[alt]:not([alt=""])');
  const name = tidy(image?.alt);
  const imageUrl = imageFrom(row, "culture-circle", "img[alt]:not([alt=''])");
  const id = cultureCircleImageId(imageUrl);
  const labels = row.innerText.split(/\r?\n/).map(tidy);
  const size = labels.find(label => /^size\s*:/i.test(label ?? ""))?.replace(/^size\s*:\s*/i, "") || null;
  const units = quantity(labels.find(label => /^(?:qty|quantity)\s*:/i.test(label ?? "")) ?? null);
  const amount = price(value(select(row, '[dir="ltr"]')));
  if (!name || amount === null) return null;
  const anchor = row.querySelector<HTMLAnchorElement>('a[href*="/products/all/"]');
  const url = productUrl(anchor?.href ?? (id ? links.get(id) : null) ?? null, "culture-circle");
  const selected = url && new URL(url);
  if (selected) {
    selected.searchParams.delete("size");
    if (size) selected.searchParams.set("size", size);
  }
  const key = titleKey(id ? "product:" + id : name, size);
  return safeItem(key, name, units, size, amount, productUrl(selected ? selected.href : null, "culture-circle"), null, imageUrl);
}

function cultureCircleAdapter(): Adapter {
  return {
    currentPath: () => !/^\/(?:checkout|payment|account|login)(?:\/|$)/i.test(location.pathname),
    openCart() {
      if (cultureCircleDrawer()) return true;
      select(document, cultureCircleBag)?.click();
      return false;
    },
    watchClick(target) {
      const control = target.closest('button, [role="menuitem"]');
      if (!control) return false;
      const label = tidy(control.getAttribute("aria-label")) ?? value(control) ?? "";
      return control.matches(cultureCircleBag) || /^add to (?:cart|bag)$/i.test(label)
        || /^add .{2,220}$/i.test(control.getAttribute("aria-label") ?? "")
        || (!!cultureCircleDrawer() && /^(?:remove(?: item)?|view product details|(?:increase|decrease|change) (?:item )?quantity|upgrade for .+)$/i.test(label));
    },
    read() {
      const drawer = cultureCircleDrawer();
      if (!drawer || select(drawer, '[aria-busy="true"], [role="progressbar"]')) return null;
      const count = [...drawer.querySelectorAll("h2")].find(heading => visible(heading) && /^your cart\s*\(\d+\)$/i.test(value(heading) ?? ""));
      const units = Number(value(count ?? null)?.match(/\((\d+)\)$/)?.[1]);
      if (!Number.isInteger(units)) return null;
      const controls = [...drawer.querySelectorAll(cultureCircleRemove)].filter(visible);
      if (!units) return controls.length === 0 && select(drawer, 'img[alt="Empty cart"]') ? { kind: "snapshot", items: [] } : null;
      if (!controls.length || controls.length > 150) return null;
      const links = cultureCircleProductLinks();
      const items = controls.map(control => cultureCircleCartLine(control, drawer, links));
      if (!items.every((item): item is Item => item !== null)) return null;
      if (units !== items.length && units !== items.reduce((total, item) => total + item.quantity, 0)) return null;
      if (new Set(items.map(item => item.key)).size !== items.length) return null;
      return { kind: "snapshot", items };
    }
  };
}

function visibleLabel(root: ParentNode, pattern: RegExp) {
  return [...root.querySelectorAll("h1, h2, h3, p, div, span")].find(node =>
    visible(node) && pattern.test(value(node) ?? ""));
}

function controlLabel(node: Element) {
  const labelled = node.getAttribute("aria-labelledby")?.split(/\s+/).map(id => document.getElementById(id)?.textContent).join(" ");
  return tidy(node.getAttribute("aria-label")) ?? tidy(labelled) ?? tidy(node.getAttribute("title")) ?? value(node) ?? "";
}

function completeMarketplaceCart(items: (Item | null)[], expected?: number): Reading {
  if (!items.length || items.length > 150 || items.some(item => !item)) return { kind: "attention" };
  const lines = items as Item[];
  if (new Set(lines.map(line => line.key)).size !== lines.length) return { kind: "attention" };
  if (expected !== undefined && expected !== lines.length && expected !== lines.reduce((total, line) => total + line.quantity, 0)) {
    return { kind: "attention" };
  }
  return { kind: "snapshot", items: lines };
}

function ebayCart(store: "ebay" | WebStoreId = "ebay"): Reading {
  const root = select(document, "#mainContent");
  if (!root || select(root, '[aria-busy="true"], [role="progressbar"]')) return { kind: "attention" };
  const rows = [...root.querySelectorAll(".line-item-ctr .listsummary-container")].filter(visible);
  const active = rows.filter(row => row.querySelector('[aria-label^="Save for later -" i], .grid-item-quantity'));
  if (!active.length && visibleLabel(root, /^(?:you don.t have any items in your cart|votre panier est vide|vous n.avez aucun objet dans votre panier)\.?$/i)) return { kind: "snapshot", items: [] };
  const badge = document.querySelector('a[aria-label^="Your shopping cart contains"]');
  const count = badge?.getAttribute("aria-label")?.match(/contains\s+(\d+)\s+items?/i)?.[1];
  return completeMarketplaceCart(active.map(row => {
    const link = select(row, 'h3 a[href*="/itm/"], a[href*="/itm/"]');
    const anchor = link instanceof HTMLAnchorElement ? productUrl(link.href, store) : null;
    const url = anchor && new URL(anchor);
    const token = url && (url.pathname.split("/").at(-1) + (url.searchParams.has("var") ? ":" + url.searchParams.get("var") : ""));
    const option = value(select(row, ".item-variation, .variation-details, [data-testid='item-variation']"));
    const variant = [option, value(select(row, ".item-condition, [data-testid='item-condition']"))].filter(Boolean).join(" · ") || null;
    const units = quantity(value(select(row, 'input[aria-label="Quantity" i], input[aria-label="Quantité" i], .grid-item-quantity input')));
    const shown = value(select(row, ".grid-item-price .item-price"));
    // eBay shows the shopper's own currency on some sites, so the printed currency decides.
    const money = parseMoney(shown ?? "", storeCurrency(store));
    const total = money?.minor ?? null;
    const item = safeItem(token || null, value(link), units, variant, total === null || !units ? null : Math.round(total / units),
      anchor, estimateText(row), imageFrom(row, store, "img"));
    return item && { ...item, priceCurrency: money?.currency ?? storeCurrency(store) };
  }), count === undefined ? undefined : Number(count));
}

function ozonCart(): Reading {
  const roots = [...document.querySelectorAll('[data-widget="cartSplit"]')].filter(visible);
  if (!roots.length && visibleLabel(document, /^Корзина пуста[.!]?$/i)) return { kind: "snapshot", items: [] };
  const rows = roots.flatMap(root => [...root.querySelectorAll(".checkout_u4")].filter(visible));
  return completeMarketplaceCart(rows.map(row => {
    const name = value(select(row, ".checkout_r1"));
    const units = quantity(value(select(row, 'input[type="text"]')));
    const img = imageFrom(row, "ozon", "img");
    const code = img?.match(/\/(\d+)\.(?:jpe?g|png|webp|avif)$/i)?.[1];
    const anchor = row.querySelector<HTMLAnchorElement>('a[href^="/product/"]');
    const url = productUrl(anchor?.href ?? null, "ozon");
    // The second amount, when shown, is the total without the bank payment discount.
    const priceText = [...row.querySelectorAll("span")].filter(node => !node.childElementCount && visible(node) &&
      /^\d[\d\s]*(?:,\d{1,2})?\s*₽$/.test(value(node) ?? "") && !node.closest("s, del")).map(value).at(-1);
    const total = priceText ? Number(priceText.replace(/[\s₽]/g, "").replace(",", ".")) * 100 : null;
    const item = safeItem(name ? titleKey(code ?? name, null) : null, name, units, null,
      total !== null && units ? Math.round(total / units) : null, url, null, img);
    return item && { ...item, priceCurrency: "RUB" };
  }));
}

function shopsyCart(removed: boolean): Reading {
  const labels = [...document.querySelectorAll("div, span")].filter(node => !node.childElementCount &&
    /^qty\s*:\s*\d{1,3}$/i.test(value(node) ?? "") && visible(node));
  if (!labels.length && (visibleLabel(document, /^Your cart is empty[.!]?$/i)
      || (removed && visibleLabel(document, /^Missing Cart items\?$/i)))) return { kind: "snapshot", items: [] };
  return completeMarketplaceCart(labels.map(label => {
    let row = label.parentElement;
    while (row && row !== document.body && !(row.querySelector("img") && /\bSave for later\b/i.test(row.innerText))) row = row.parentElement;
    if (!row || row === document.body || labels.filter(other => row!.contains(other)).length !== 1) return null;
    const text = row.innerText.split(/\r?\n/).map(tidy).filter((line): line is string => !!line);
    const name = text[0] ?? null;
    const variant = text[1] && !/₹|%|^qty\b/i.test(text[1]) ? text[1] : null;
    const units = quantity(value(label));
    const qtyIndex = text.findIndex(line => /^qty\s*:/i.test(line));
    const amount = units === 1 ? text.slice(0, qtyIndex).map(price).filter(value => value !== null).at(-1) ?? null : null;
    const anchor = row.querySelector<HTMLAnchorElement>('a[href*="/p/"]');
    const url = productUrl(anchor?.href ?? null, "shopsy");
    const estimate = text.find(line => /^(?:free )?delivery\b/i.test(line)) ?? null;
    return safeItem(name ? titleKey(name, variant) : null, name, units, variant, amount, url, estimate, imageFrom(row, "shopsy", "img"));
  }));
}

function desertcartAdapter(store: "desertcart" | WebStoreId = "desertcart"): Adapter {
  const cartButton = 'a[aria-label="Cart" i]';
  const drawer = () => select(document, '[data-open="true"][class*="CartHolder_cartDrawer"] :is([data-sentry-component="CartContainer"], [class*="CartContainer_cartContainer"])');
  const lines = '[data-sentry-component="CartItemSection"], [class*="CartItemSection_container"]';
  return {
    currentPath: () => !/^\/(?:checkout|account(?:-v2)?|login|auth)(?:\/|$)/i.test(location.pathname),
    openCart() {
      if (drawer()) return true;
      select(document, cartButton)?.click();
      return false;
    },
    watchClick(target) {
      return !!target.closest(cartButton + ", " + lines) || !!isAddControl(target);
    },
    read() {
      const root = drawer();
      if (!root || select(root, '[aria-busy="true"], [role="progressbar"]')) return null;
      const rows = [...root.querySelectorAll(lines)].filter(visible);
      if (!rows.length) return visibleLabel(root, /^Shopping cart is empty[.!]?$/i) ? { kind: "snapshot", items: [] } : null;
      const count = quantity(value(select(root, '[class*="CartHeaderSection_cartIconContainer"] > span')));
      if (count === null) return null;
      return completeMarketplaceCart(rows.map(row => {
        const heading = select(row, '[class*="CartProductDetailsContainer_title"]');
        const anchor = heading?.closest<HTMLAnchorElement>("a[href]");
        const url = productUrl(anchor?.href ?? null, store);
        const id = url && /\/products\/(\d+)-/.exec(url)?.[1];
        const details = select(row, '[class*="CartProductDetailsContainer_details"]');
        const variant = details?.innerText.split(/\r?\n/).map(tidy).find(label => /^(?:colou?r|size|style|pack)\s*:/i.test(label ?? "")) ?? null;
        const units = quantity(value(select(row, '[class*="SelectDropdown_selectedContainer"]')));
        const amount = parseMoney(value(select(row, '[class*="CartProductPriceAndActionsContainer_price__"]')) ?? "", storeCurrency(store));
        const item = safeItem(id || null, value(heading), units, variant, amount?.minor ?? null, url, estimateText(row), imageFrom(row, store, "img"));
        return item && { ...item, ...(amount ? { priceCurrency: amount.currency } : {}) };
      }), count);
    }
  };
}

const meeshoBadge = /^(?:brand|mall(?: badge)?)$/i;

function meeshoTitle(text: string | null | undefined) {
  const title = tidy(text);
  if (!title || !/\p{L}/u.test(title) || meeshoBadge.test(title) ||
      /^(?:image|thumbnail|product(?: image| details)?|edit|remove|all issue easy returns)$/i.test(title) ||
      /^(?:sold by\s*:|size\s*:|(?:qty|quantity)\s*:|\d+\s*%)|₹/i.test(title)) return null;
  return title;
}

function meeshoCartLine(row: HTMLElement, photo: HTMLImageElement, imageUrl: string, units: number) {
  const labels = row.innerText.split(/\r?\n/).map(tidy).filter((line): line is string => !!line);
  const details = labels.findIndex(line => /^(?:₹|INR\s*\d|Rs\.?\s*\d|size\s*:|(?:qty|quantity)\s*:)/i.test(line));
  const anchor = row.querySelector<HTMLAnchorElement>('a[href*="/p/"]');
  const url = productUrl(anchor?.href ?? null, "meesho");
  const nameElement = select(row, '[itemprop="name"], [data-testid="product-name"]');
  const title = meeshoTitle(nameElement?.getAttribute("title")) ?? meeshoTitle(value(nameElement)) ??
    (url ? meeshoTitle(anchor?.getAttribute("title")) ?? meeshoTitle(value(anchor)) : null) ??
    labels.slice(0, details === -1 ? labels.length : details).map(meeshoTitle).find(Boolean);
  const alt = meeshoTitle(photo.alt);
  const prefix = title?.match(/^(.+?)(?:\.{3}|…)$/)?.[1]?.trimEnd();
  const name = prefix && alt?.toLowerCase().startsWith(prefix.toLowerCase()) ? alt : title ?? alt;
  const size = row.innerText.match(/\bsize\s*:\s*([^\n]+?)(?=\s*(?:qty|quantity)\s*:|\n|$)/i)?.[1];
  const variant = tidy(size?.replace(/[\s·•|]+$/, ""));
  const amount = units === 1 ? [...row.querySelectorAll("span, p, div, strong, b")]
    .filter(node => visible(node) && !node.closest("s, del, strike"))
    .map(node => price(value(node))).find(candidate => candidate !== null) ?? null : null;
  return safeItem(name ? titleKey(name, variant) : null, name, units, variant, amount, url, null, imageUrl);
}

function meeshoCart(): Reading {
  const root = select(document, "#root");
  if (!root || select(root, '[aria-busy="true"], [role="progressbar"]')) return { kind: "attention" };
  const empty = visibleLabel(root, /^your cart is empty[.!]?$/i);
  const controls = [...root.querySelectorAll('button, [role="button"]')].filter(node =>
    visible(node) && /^(?:[×✕]\s*)?remove$/i.test(controlLabel(node)));
  if (!controls.length && empty) return { kind: "snapshot", items: [] };
  const countLabel = visibleLabel(root, /^\(\d+\s+items?\)$/i);
  const count = value(countLabel ?? null)?.match(/^\((\d+)/)?.[1];
  return completeMarketplaceCart(controls.map(control => {
    for (let row = control.parentElement; row && row !== root; row = row.parentElement) {
      if (controls.some(other => other !== control && row!.contains(other))) return null;
      const units = quantity(row.innerText.match(/\b(?:qty|quantity)\s*:\s*(\d{1,3})\b/i)?.[1] ?? null);
      if (!units) continue;
      // Mall badges are inside the details block. The product photo can be in a sibling column.
      for (const photo of row.querySelectorAll("img")) {
        if (meeshoBadge.test(photo.alt.trim())) continue;
        const imageUrl = visible(photo) && imageUrlFrom(photo, "meesho");
        if (imageUrl) return meeshoCartLine(row, photo, imageUrl, units);
      }
    }
    return null;
  }), count === undefined ? undefined : Number(count));
}

const temuLine = 'a[href*="/goods.html"], a[href*="-g-"][href*="sku_id="]';
let temuPageCurrency: PriceCurrency | undefined;
/** The currency of the shopper's Temu region. The cart's address is the same in every country, so the page has to say. */
function temuCurrency(): PriceCurrency {
  if (temuPageCurrency) return temuPageCurrency;
  const stated = new Set([...document.scripts].flatMap(script =>
    [...(script.textContent ?? "").matchAll(/"currency"\s*:\s*"([A-Z]{3})"/g)].map(match => match[1])));
  const known = stated.size === 1 ? currencyOf([...stated][0]) : null;
  if (known) return temuPageCurrency = known;
  // Suggestions below the cart link to the region's own pages, as in /ca/lamp-g-601099512345678.html.
  const paths = [location.pathname, ...[...document.querySelectorAll<HTMLAnchorElement>('a[href*="-g-"]')].map(link => link.pathname)];
  const markets = new Set(paths.map(path => path.match(/^\/([a-z]{2})(?:-[a-z]{2,3})?\//i)?.[1].toLowerCase()).filter(Boolean));
  return (markets.size === 1 ? marketCurrency([...markets][0]) : undefined) ?? "USD";
}

/**
 * The price a Temu line shows. Temu labels it for screen readers without its country ("$2.66" for CA$2.66), so the
 * label only finds the price and the visible text is read. The struck-through price is worded, or has no symbol.
 */
function temuPrice(row: Element, currency: PriceCurrency) {
  const digits = (text: string) => localizedDigits(text).replace(/\D/g, "");
  const symbol = (text: string) => localizedDigits(text).replace(/[\d\s.,']/g, "");
  // Links and buttons hold the title, option and quantity, and an option such as "2XL" would otherwise look like a price.
  const labelled = [...row.querySelectorAll("[aria-label], [aria-labelledby]")].filter(node => visible(node) && !node.closest('a, button, [role="button"]'));
  const shown = labelled.flatMap(node => {
    const text = value(node) ?? "", label = controlLabel(node);
    const mark = symbol(text);
    return digits(text) && digits(text) === digits(label) && mark && mark.length <= 5 && !/[%-]/.test(text) &&
      (mark.includes(symbol(label)) || /^[A-Z]{2,3}\$?$/.test(symbol(label))) ? [text] : [];
  });
  if (new Set(shown.map(digits)).size !== 1) return null;
  // A symbol that several countries share follows the region. One that names another currency means the page is changing.
  const written = parseMoney(shown[0], currency)?.currency;
  if (written && written !== currency && !/¥|kr|Rs|﷼/i.test(shown[0])) return null;
  return moneyIn(shown[0], currency);
}

/** Reads the cart by its structure, because Temu shows it in the shopper's own language. */
function temuCart(): Reading {
  const root = select(document, 'main, [role="main"]');
  if (!root || select(root, '[aria-busy="true"], [role="progressbar"]')) return { kind: "attention" };
  const buttons = [...root.querySelectorAll('button, [role="button"], [aria-label^="Quantity:" i]')].filter(visible);
  const unitsOf = (node: Element) => quantity(controlLabel(node).match(/^quantity\s*:\s*(\d{1,3})\b/i)?.[1] ??
    localizedDigits(node.querySelector("input")?.value ?? ""));
  const lines = new Map<Element, Element>();
  for (const control of buttons.filter(node => unitsOf(node))) {
    let row = control.parentElement;
    while (row && row !== root && !(row.querySelector(temuLine) && row.querySelector('img[alt]:not([alt=""])'))) row = row.parentElement;
    // Suggestions link to product pages without an option, so a quantity box there is not a cart line.
    if (row && row !== root) lines.set(control, row);
  }
  if (!lines.size && !root.querySelector(temuLine) && [...root.querySelectorAll("h1, h2, h3, p, div, span")].some(node => {
    const text = value(node);
    return text && text.length <= 160 && emptyCart.test(text) && visible(node);
  })) return { kind: "snapshot", items: [] };
  const filterCount = (pattern: RegExp) => buttons.map(controlLabel).find(label => pattern.test(label))?.match(/\((\d+)\)\s*$/)?.[1];
  const all = filterCount(/\bfilter options:\s*all\s*\(\d+\)$/i);
  const selected = filterCount(/\bselected filter options:\s*selected\s*\(\d+\)$/i);
  if (all !== undefined && selected !== undefined && all !== selected) return { kind: "attention" };
  // "Select all (3)" sits beside the one checkbox that belongs to no line.
  const listCount = (node: Element | null | undefined) =>
    localizedDigits(value(node ?? null) ?? "").match(/^[^()\d]{1,60}\(\s*(\d{1,3})\s*\)$/)?.[1];
  let header = [...root.querySelectorAll('[role="radio"], [role="checkbox"]')].find(node =>
    visible(node) && ![...lines.values()].some(row => row.contains(node)))?.parentElement;
  while (header && header !== root && !value(header)) header = header.parentElement;
  const count = all ?? listCount(header) ?? listCount(visibleLabel(root, /^select all\s*\(\s*\d+\s*\)$/i));
  if (count === undefined) return { kind: "attention" };
  const currency = temuCurrency();
  return completeMarketplaceCart([...lines].map(([control, row]) => {
    if ([...lines.values()].filter(other => other === row).length !== 1) return null;
    const anchor = row.querySelector<HTMLAnchorElement>(temuLine);
    const url = productUrl(anchor?.href ?? null, "temu");
    if (!url) return null;
    const params = new URL(url).searchParams;
    const name = tidy(row.querySelector<HTMLImageElement>('img[alt]:not([alt=""])')?.alt) ?? value(anchor);
    const units = unitsOf(control);
    const options = [...row.querySelectorAll('button, [role="button"]')].filter(node => visible(node) && node !== control);
    // The chosen option is the first worded button after the title. Image and remove buttons hold no text.
    const option = options.find(node => /\b(?:label size|size|color|style)\s*:/i.test(node.getAttribute("aria-label") ?? value(node) ?? ""))
      ?? options.find(node => value(node) && node.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING &&
        !!anchor && anchor.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
    const variant = option ? tidy(controlLabel(option)) : null;
    const amount = units === 1 ? temuPrice(row, currency)?.minor ?? null : null;
    const key = params.get("goods_id") + ":" + (params.get("sku_id") ?? titleKey(name ?? "", variant));
    const item = safeItem(key, name, units, variant, amount, url, estimateText(row), imageFrom(row, "temu", "img"));
    return item && { ...item, priceCurrency: currency };
  }), Number(count));
}

function marketplaceAdapter(store: Exclude<MarketplaceStore, AmazonStore | "desertcart">): Adapter {
  const cartPage = () => cartReaderStore(location.href) === store;
  const eligible = () => cartPage() || (!/^\/(?:auth|login|signin|payment|checkout|mcheckout|account|my)(?:\/|$)/i.test(location.pathname)
    && !/^\/bgn_verification\.html$/i.test(location.pathname));
  let shopsyRemovedAt = 0;
  const readCart = { ebay: ebayCart, ozon: ozonCart, shopsy: () => shopsyCart(Date.now() - shopsyRemovedAt < 15000),
    meesho: meeshoCart, temu: temuCart }[store];
  return {
    currentPath: eligible,
    watchClick(target) {
      if (cartPage()) {
        if (store === "ebay") return !!target.closest(".line-item-ctr");
        if (store === "ozon") return !!target.closest('[data-widget="cartSplit"], [role="dialog"]')
          || /^Удалить$/i.test(value(target.closest("button")) ?? "");
        const label = value(target.closest("button, [role=button]") ?? target) ?? "";
        if (store === "shopsy" && /^(?:remove\b|save for later\b)/i.test(label)) shopsyRemovedAt = Date.now();
        return !!target.closest("div");
      }
      const control = target.closest("button, [role=button]");
      const label = tidy(control?.getAttribute("aria-label")) ?? value(control) ?? value(target) ?? "";
      if (!(store === "temu" ? isAddLabel(label) : (store === "ozon" ? /^В корзину(?:\s|$)/i : /^add to cart$/i).test(label))) return false;
      const url = productUrl(location.href, store);
      if (!url) return { cartKey: null };
      const title = value(select(document, "h1"));
      const key = store === "ebay" ? new URL(url).pathname.split("/").at(-1) ?? null : title ? titleKey(title, null) : null;
      const image = imageFrom(document.body, store, 'main img[itemprop="image"], img[data-testid="product-image"]');
      return { cartKey: store === "ebay" ? key : null, preview: preview(key, title, null, url, image) };
    },
    read: () => cartPage() ? readCart() : null
  };
}

export function retailerAdapter(store: CartStore): Adapter {
  if (isWebStore(store)) {
    const logo = catalogEntry(store)?.logo;
    if (logo === "amazon") return amazonAdapter(store);
    if (logo === "desertcart") return desertcartAdapter(store);
    const generic = genericAdapter(store);
    return logo === "ebay" ? { ...generic, read() {
      const dedicated = cartReaderStore(location.href) === store ? ebayCart(store) : null;
      return dedicated?.kind === "snapshot" ? dedicated : generic.read();
    } } : generic;
  }
  if (store === "culture-circle") return cultureCircleAdapter();
  if (store === "desertcart") return desertcartAdapter();
  if (isAthleticStore(store)) return athleticAdapter(store);
  if (isAmazonStore(store)) return amazonAdapter(store);
  if (isMarketplaceStore(store)) return marketplaceAdapter(store);
  if (store === "flipkart") return flipkartAdapter();
  if (store === "myntra") return myntraAdapter();
  return nykaaAdapter();
}

export function demoAdapter(store: StoreId, origin: string): Adapter {
  const base = "/demo/" + store;
  function line(node: HTMLElement) {
    const { key, name, quantity: units, variant, price: pricePaise, productPath, expectedDelivery } = node.dataset;
    const link = productPath ? productUrl(new URL(productPath, origin).href, store, origin) : null;
    return safeItem(key ?? null, name ?? null, quantity(units ?? null), variant ?? null,
      pricePaise && /^\d+$/.test(pricePaise) ? Number(pricePaise) : null,
      link, expectedDelivery ?? null);
  }
  return {
    currentPath: () => location.pathname === base || location.pathname.startsWith(base + "/"),
    read() {
      if (location.pathname === base) {
        const root = select(document, "[data-cf-cart=ready]");
        if (!root) return { kind: "attention" };
        const rows = [...root.querySelectorAll("[data-cf-line]")].filter(visible).map(line);
        if (rows.length > 0 && rows.every((row): row is Item => row !== null)) return { kind: "snapshot", items: rows };
        return select(root, "[data-cf-empty]") ? { kind: "snapshot", items: [] } : { kind: "attention" };
      }
      const confirmation = select(document, "[data-cf-confirmed]");
      if (!confirmation) return null;
      const item = line(confirmation);
      return item ? { kind: "add", item } : { kind: "attention" };
    }
  };
}
