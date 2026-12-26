import { type CartStore, coreStoreIds, cultureCircleCart, desertcartCart, isAmazonStore, isWebStore, storeIds, storePermissionPatterns, storefrontHosts, stores, temuRegion, type StoreId } from "../lib/cart";
import { catalogEntry, registrableDomain, webDomain, webPermissionPatterns, webStoreFor, type WebStoreId } from "../lib/web-stores";

declare const __APP_ORIGIN__: string;
declare const __DEMO__: boolean;
export const origin = __APP_ORIGIN__;
export const demo = __DEMO__;
export const discoveryOrigin = "https://*/*";

/** Keep dedicated and sensitive checkout domains on their existing adapters. */
const dedicatedDomains = new Set(storeIds.flatMap(store => {
  const config = stores[store];
  return [config.host, ..."cartHost" in config ? [config.cartHost] : []].map(host => registrableDomain(host) ?? host);
}));

export function storeFor(url: string): CartStore | undefined {
  return dedicatedStoreFor(url) ?? webStore(url);
}

/** The web store for a page, unless the page belongs to a store with a dedicated adapter. */
export function webStore(url: string): WebStoreId | undefined {
  if (demo) return undefined;
  const store = webStoreFor(url);
  if (!store || dedicatedStoreFor(url)) return undefined;
  if (new URL(url).origin === origin) return undefined;
  const domain = webDomain(store);
  if (domain === "swiggy.com" && !/^\/instamart(?:\/|$)/i.test(new URL(url).pathname)) return undefined;
  return !dedicatedDomains.has(domain) || domain === "puma.com" ? store : undefined;
}

export function dedicatedStoreFor(url: string): StoreId | undefined {
  try {
    const parsed = new URL(url);
    if (demo) return coreStoreIds.find(store => parsed.origin === origin &&
      (parsed.pathname === "/demo/" + store || parsed.pathname.startsWith("/demo/" + store + "/")));
    if (parsed.protocol !== "https:" || parsed.port || parsed.username || parsed.password) return undefined;
    if (isReebokCart(parsed)) return "reebok";
    if (parsed.hostname === stores.ebay.cartHost && parsed.pathname === "/") return "ebay";
    return storeIds.find(store => storefrontHosts(store).includes(parsed.hostname));
  } catch { return undefined; }
}

function isReebokCart(url: URL) {
  return url.hostname === stores.reebok.cartHost && /^\/checkout\/?$/.test(url.pathname)
    && url.searchParams.getAll("step").length === 1 && url.searchParams.get("step") === "1";
}

export function patterns(store: CartStore) {
  if (isWebStore(store)) return webPermissionPatterns(store);
  if (demo) return [origin.replace(/:\d+$/, "") + "/demo/" + store, origin.replace(/:\d+$/, "") + "/demo/" + store + "/*"];
  return storePermissionPatterns(store);
}

/** Cart pages where the frame shim lets a hidden reader tab render. */
export function frameCartPatterns(store: ReaderStore) {
  if (isWebStore(store)) {
    const entry = catalogEntry(store);
    if (!entry) return [];
    const cart = new URL(entry.cart);
    const match = (path: string) => path === "/" ? path : path.replace(/\/$/, "") + "*";
    const paths = entry.logo === "amazon" ? [cart.pathname, "/cart"] : [cart.pathname];
    const hosts = genericCartPath.test(cart.pathname) ? [...new Set([cart.hostname, ...entry.hosts])] : [cart.hostname];
    if (entry.logo === "amazon" && cart.hostname.startsWith("www.")) hosts.push(cart.hostname.slice(4));
    return hosts.flatMap(host => paths.map(path => "https://" + host + match(path)));
  }
  if (store === "culture-circle" || store === "desertcart" || store === "ebay") return [];
  const config = stores[store];
  const path = config.cart.split("?")[0];
  const hosts = "cartHost" in config ? [config.cartHost] : storefrontHosts(store);
  const paths = isAmazonStore(store) ? [path, "/cart"] : store === "temu" ? [path, "/*" + path] : [path];
  return paths.flatMap(cartPath => hosts.map(host => "https://" + host + cartPath + "*"));
}

export const apiUrl =(path: string) => origin + "/api/extension/" + path;

export const readerStores = storeIds;
/** Every store can have its cart read in a background tab; web stores use their recipe's or catalog's cart page. */
export type ReaderStore = CartStore;
export function isReaderStore(store: CartStore | undefined): store is ReaderStore {
  return store !== undefined;
}

// Paths that are a cart on most shops. A recipe or catalog entry can name a store's own path.
export const genericCartPath = /(?:^|\/)(?:cart|carts|bag|basket|trolley|viewcart|shoppingcart|shopping[-_]cart|shopping-bag|shoppingbag|my-cart|mycart|panier|warenkorb|carrito|carrello|carrinho|cesta|winkelwagen|winkelmand|koszyk|korzina|kosik|varekurv|varukorg|handlekurv|sepetim|cos-de-cumparaturi|kalathi-agoron)(?:\/|\.html?|\.php|\.aspx|$)|\/checkout\/cart|CheckoutCartDisplayView/i;

// Temu opens the same address in every country and keeps the region in the session. A region can also lead the path.
const temuCartPath = new RegExp("^" + temuRegion + "/shopping_cart\\.html$", "i");

const amazonCartPath = /^\/(?:gp\/cart\/view\.html|cart)\/?$/;

export function webCartPage(store: WebStoreId, url: URL) {
  const catalog = catalogEntry(store);
  // Amazon's "Added to cart" page is /cart/smart-wagon. It lists no items, so it is not the cart.
  if (catalog?.logo === "amazon") return amazonCartPath.test(url.pathname);
  if (catalog) {
    const cart = new URL(catalog.cart);
    const samePath = url.pathname.replace(/\/$/, "") === cart.pathname.replace(/\/$/, "");
    if (cart.hash && samePath) return url.hash === cart.hash;
    if ((cart.pathname !== "/" || cart.hostname !== catalog.hosts[0]) && url.hostname === cart.hostname &&
        samePath) return true;
  }
  return genericCartPath.test(url.pathname);
}

export function cartReaderStore(url: string): ReaderStore | undefined {
  const store = storeFor(url);
  if (!isReaderStore(store)) return undefined;
  const parsed = new URL(url);
  if (isWebStore(store)) return webCartPage(store, parsed) ? store : undefined;
  const path = parsed.pathname;
  if (store === "culture-circle" && path + parsed.hash === cultureCircleCart) return store;
  if (store === "desertcart" && path + parsed.hash === desertcartCart) return store;
  if (isAmazonStore(store) && amazonCartPath.test(path)) return store;
  if ((store === "flipkart" || store === "shopsy") && /^\/viewcart\/?$/.test(path)) return store;
  if (store === "meesho" && /^\/mcheckout\/cart\/?$/.test(path)) return store;
  if (store === "temu" && temuCartPath.test(path)) return store;
  if (store === "ebay" && parsed.hostname === stores.ebay.cartHost && path === "/") return store;
  if (store === "ozon" && /^\/cart\/?$/.test(path)) return store;
  if (store === "myntra" && /^\/checkout\/cart\/?$/.test(path)) return store;
  if (store === "nykaa" && /^\/shoppingBag\/?$/.test(path)) return store;
  if (store === "adidas" && /^\/cart\/?$/.test(path)) return store;
  if (store === "nike" && /^\/v2\/checkout\/?$/.test(path) && !parsed.searchParams.has("step")) return store;
  if (store === "reebok" && isReebokCart(parsed)) return store;
  if (store === "puma" && /^\/in\/en\/cart\/?$/.test(path)) return store;
  return undefined;
}
