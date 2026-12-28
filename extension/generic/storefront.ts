/**
 * Decides whether a page belongs to a shop, for the "Track this store" prompt. It runs on every HTTPS page while
 * new-store prompts are on, so it imports nothing and takes the cheap checks first.
 *
 * A shop shows two separate things: somewhere to put an order and goods to put in it.
 * Neither is enough alone. Software sites describe their plans as products with offers, reviews describe products they
 * do not sell, and component docs have "Add to cart" buttons.
 */

const cartNames = "cart|carts|bag|basket|trolley|viewcart|shoppingcart|shopping[-_]cart|shopping-bag|shoppingbag|my-cart|mycart|panier|warenkorb|carrito|carrello|carrinho|cesta|winkelwagen|winkelmand|koszyk|korzina|kosik|varekurv|varukorg|handlekurv|sepetim|cos-de-cumparaturi|kalathi-agoron";
// Paths that are a cart on most shops. A recipe or catalog entry can name a store's own path.
export const genericCartPath = new RegExp(`(?:^|\\/)(?:${cartNames})(?:\\/|\\.html?|\\.php|\\.aspx|$)|\\/checkout\\/cart|CheckoutCartDisplayView`, "i");

const locale = "(?:\\/(?:[a-z]{2}|[a-z]{2,3}[-_][a-z]{2,4}))";
/**
 * A link to the shop's own cart: the cart name comes last, after at most a locale and a shop section. An article,
 * repository or category that happens to be called "cart" or "bag" sits below other names.
 */
const cartLinkPath = new RegExp(`^${locale}{0,2}(?:\\/(?:shop|store|checkout|commerce|customer|account|my|order|gp|p))?\\/(?:${cartNames})(?:\\.html?|\\.php|\\.aspx|\\.jsp|\\/(?:index|view)\\.html?)?\\/?$|\\/CheckoutCartDisplayView$`, "i");
export const isCartLinkPath = (path: string) => cartLinkPath.test(path);

const goodsLinkPath = /\/(?:collections|p|dp|ip|pd|prod|item|itm)\/[^/]+|\/productpage\.|\/product\.do$/i;
/** A link to something for sale, by its address alone. */
export const isGoodsLinkPath = (path: string) => goodsLinkPath.test(path);
const productLinkPath = /\/products?\/[^/]+/i;
/** Shops use `/products/…` for goods, but software sites use it for their feature pages, so this needs a price too. */
export const isProductLinkPath = (path: string) => productLinkPath.test(path);

const codes = "USD|CAD|AUD|NZD|SGD|HKD|INR|EUR|GBP|AED|SAR|QAR|JPY|CNY|KRW|MYR|IDR|THB|PHP|VND|MXN|BRL|CHF|SEK|NOK|DKK|PLN|CZK|HUF|RON|TRY|ILS|EGP|ZAR|NGN|PKR";
const price = new RegExp(`(?:[$£€₹¥₩₽₺₫฿₱₪]|\\b(?:${codes}|kr|Rs|RM|Rp)\\b\\.?)\\s?\\d|\\d\\s?(?:[£€₹₩₽₺₫฿₱₪]|(?:${codes}|kr|zł|Kč|lei|TL|Ft)(?!\\p{L}))`, "u");
const recurring = /(?:\/|\bper\b|\ban?\b|\beach\b)\s*(?:mo|mth|month|yr|year|user|seat|member|agent|licen[cs]e|host)\b|\b(?:monthly|annually|billed)\b/i;
/** A one-off price, as on a product card. A subscription's "$12 per user" is not one. */
export const isGoodsPrice = (text: string) => price.test(text) && !recurring.test(text);

const addLabel = /^(?:\+\s*)?(?:add\s+(?:item|(?:\d{1,3}\s+(?:items?\s+)?|["“«][^"”»]{1,200}["”»]\s+)?to\s+(?:my\s+|your\s+|the\s+)?(?:shopping\s+)?(?:cart|bag|basket|trolley))|move to (?:cart|bag|basket)|in den warenkorb|ajouter (?:(?:\d{1,3} articles?|["“«][^"”»]{1,200}["”»]) )?(?:au|dans le) panier|(?:añadir|agregar) al carrito|aggiungi al carrello|adicionar (?:ao carrinho|à sacola)|в корзину|أضف إلى (?:السلة|سلة التسوق|عربة التسوق)|カートに(?:入れる|追加(?:する)?)|(?:toevoegen aan|in) (?:de )?winkel(?:wagen|mand(?:je)?)|dodaj do koszyka|lägg (?:till )?i (?:varukorg(?:en)?|kundvagn(?:en)?)|(?:tilføj til|læg i) (?:indkøbs)?kurv(?:en)?|legg (?:til )?i handlekurv(?:en)?|lisää ostoskoriin|přidat do košíku|pridať do košíka|(?:hozzáadás a kosárhoz|kosárba)|adaug[ăa] [îi]n co[șş]|προσθήκη στο καλάθι|sepete ekle|장바구니(?:에)? ?(?:담기|추가)|(?:הוסף|הוספה) ל(?:עגלה|סל)|додати (?:в|до) кошика?|добави в количката|dodaj v košarico|dodaj u košaricu|į krepšelį|pievienot grozam|lisa ostukorvi|adicionar ao cesto|加入购物车|加入購物車)(?![\p{L}\p{N}])/iu;
/** Whether a control's label adds to the cart, including "Add 2 items to cart" and "Add “Mug” to cart". */
export const isAddLabel = (label: string) => addLabel.test(label);

const cartLabel = /^(?:(?:open|view|show|see|toggle|go to|my|your|the|shopping|mini|voir|mon|mein|mi|ver|il|mijn)\s+)*(?:cart|bag|basket|trolley|panier|warenkorb|carrito|cesta|carrello|carrinho|winkel(?:wagen|mand(?:je)?)|koszyk|košík|kundvagn|varukorg|handlekurv|(?:indkøbs)?kurv|sepet(?:im)?|корзина|кошик|سلة التسوق|カート|장바구니|购物车|購物車)(?![\p{L}\p{N}])(.*)$/iu;
const countedCartLabel = /^\S+ items? in (?:(?:my|your|the) )?(?:shopping )?(?:cart|bag|basket|trolley)\b/i;
/** "Cart", "Open cart", "Bag (2 items)" and "0 items in your bag", but not "Cart abandonment" or "Bag policy". */
export function isCartLabel(label: string) {
  if (countedCartLabel.test(label)) return true;
  const rest = label.length <= 80 ? label.match(cartLabel)?.[1] : undefined;
  return rest !== undefined && (!/[\p{L}\p{N}]/u.test(rest) || /\d|\b(?:empty|items?)\b/i.test(rest));
}

/** The same shop on another of its hosts, such as `www.` and `checkout.`, but never a different site. */
export function sameSite(host: string, other: string) {
  const [a, b] = [host, other].map(name => name.toLowerCase().replace(/^www\./, ""));
  return a === b || a.endsWith("." + b) || b.endsWith("." + a);
}

const goods = new Set(["Product", "ProductGroup", "IndividualProduct", "ProductModel"]);
const notGoods = /Application$|^(?:Service|WebSite|MobileApp)$/;
/** Whether JSON-LD is about a product, rather than only mentioning an offer or product somewhere inside. */
export function describesProduct(json: unknown, depth = 0): boolean {
  if (!json || typeof json !== "object" || depth > 5) return false;
  if (Array.isArray(json)) return json.slice(0, 60).some(entry => describesProduct(entry, depth + 1));
  const record = json as Record<string, unknown>;
  const types = [record["@type"]].flat().filter(type => typeof type === "string").map(type => type.replace(/^.*[/#:]/, ""));
  if (types.some(type => goods.has(type)) && !types.some(type => notGoods.test(type))) return true;
  return [record["@graph"], record.mainEntity, record.itemListElement, record.item].some(value => describesProduct(value, depth + 1));
}

// Generous, because a European cookie banner alone can put 4,000 links ahead of the shop's own.
const maxNodes = 8000;
function hasLink(doc: Document, page: URL, test: (path: string, link: HTMLAnchorElement) => boolean) {
  let seen = 0;
  for (const link of doc.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    if (++seen > maxNodes) return false;
    if (link.protocol === "https:" && sameSite(link.hostname, page.hostname) && test(link.pathname, link)) return true;
  }
  return false;
}

/** Whether a link sits in a card with a price. A card is small, so a price elsewhere on the page does not count. */
function onPricedCard(link: Element) {
  let node: Element | null = link;
  for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) {
    const text = node.textContent ?? "";
    if (text.length > 600) return false;
    if (price.test(text)) return isGoodsPrice(text);
  }
  return false;
}

function platformStorefront(doc: Document) {
  return !!doc.querySelector("meta[name='shopify-checkout-api-token'], meta[name='shopify-digital-wallet'], #shopify-features, " +
    "script[src*='cdn.shopify.com/shopifycloud'], body.woocommerce, body.woocommerce-page, " +
    "script[src*='bigcommerce.com/s-'], link[href*='bigcommerce.com/s-'], script[type='text/x-magento-init'], [data-mage-init]");
}

/** Whether a control that opens the cart, or adds to it, has a label passing the test. Ordinary links are left out. */
function hasControl(doc: Document, test: (label: string) => boolean) {
  let seen = 0;
  for (const node of doc.querySelectorAll("button, [role=button], input[type=submit], input[type=button], a:not([href]), a[href='#'], a[href^='javascript:']")) {
    if (++seen > maxNodes) return false;
    for (const value of [node.getAttribute("aria-label"), node.getAttribute("title"), node.getAttribute("value"), node.textContent]) {
      if (value && value.length <= 400 && test(value.replace(/\s+/g, " ").trim())) return true;
    }
  }
  return false;
}

function sellsGoods(doc: Document, page: URL, platform: boolean) {
  if (doc.querySelector("meta[property='product:price:amount'], meta[property='og:price:amount'], [itemtype$='schema.org/Product']")) return true;
  if (hasLink(doc, page, (path, link) => isGoodsLinkPath(path) || (isProductLinkPath(path) && (platform || onPricedCard(link))))) return true;
  return [...doc.querySelectorAll("script[type='application/ld+json']")].slice(0, 12).some(node => {
    const text = node.textContent ?? "";
    if (text.length > 200_000 || !/Product/.test(text)) return false;
    try { return describesProduct(JSON.parse(text)); } catch { return false; }
  });
}

export function looksLikeShop(doc: Document = document, page: URL = new URL(location.href)) {
  const cartPage = hasLink(doc, page, isCartLinkPath);
  const platform = platformStorefront(doc);
  if (!cartPage && !platform && !hasControl(doc, label => isCartLabel(label) || isAddLabel(label))) return false;
  // Shops with unusual product addresses still show their own cart page beside "Add to cart" buttons.
  return sellsGoods(doc, page, platform) || (cartPage && hasControl(doc, isAddLabel));
}
