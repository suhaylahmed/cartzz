// One-tap searches on the big resale sites, for the Second-hand tab. Several of them only show listings to signed-in
// people or block automated visits, so the shopper opens these in their own browser. Keep in step with RESALE in
// shopping_agent/stores.py.
type ResaleSite = { name: string; url: (query: string) => string; only?: RegExp };

const words = (query: string) => encodeURIComponent(query);
const slug = (query: string) => encodeURIComponent(query.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, ""));
const ebay = (domain: string): ResaleSite => ({ name: "eBay", url: query => `https://www.${domain}/sch/i.html?_nkw=${words(query)}`
  + "&LH_ItemCondition=1500%7C2000%7C2010%7C2020%7C2030%7C2500%7C3000" });
const facebook: ResaleSite = { name: "Facebook Marketplace",
  url: query => `https://www.facebook.com/marketplace/search/?query=${words(query)}` };
const fashion = /\b(?:shoes?|sneakers?|slippers?|sandals?|boots?|heels|dress|shirts?|jeans|trousers|joggers|jackets?|hoodies?|kurtas?|sarees?|bags?|backpacks?|handbags?|wallets?|watch(?:es)?|skirts?|leggings)\b/i;
const phones = /\b(?:phones?|smartphones?|iphone|galaxy|pixel|tablets?|ipad|laptops?|macbook|consoles?|watch|camera)\b/i;

const sites: Record<string, ResaleSite[]> = {
  CAD: [ebay("ebay.ca"), facebook,
    { name: "Kijiji", url: query => `https://www.kijiji.ca/b-canada/${slug(query)}/k0l0` },
    { name: "Poshmark", url: query => `https://poshmark.ca/search?query=${words(query)}`, only: fashion }],
  USD: [ebay("ebay.com"), facebook,
    { name: "OfferUp", url: query => `https://offerup.com/search?q=${words(query)}` },
    { name: "Mercari", url: query => `https://www.mercari.com/search/?keyword=${words(query)}` },
    { name: "Swappa", url: query => `https://swappa.com/search?q=${words(query)}`, only: phones },
    { name: "Poshmark", url: query => `https://poshmark.com/search?query=${words(query)}`, only: fashion }],
  GBP: [ebay("ebay.co.uk"), facebook,
    { name: "Gumtree", url: query => `https://www.gumtree.com/search?q=${words(query)}` },
    { name: "Vinted", url: query => `https://www.vinted.co.uk/catalog?search_text=${words(query)}`, only: fashion }],
  EUR: [ebay("ebay.de"), facebook,
    { name: "Kleinanzeigen", url: query => `https://www.kleinanzeigen.de/s-${slug(query)}/k0` },
    { name: "Vinted", url: query => `https://www.vinted.de/catalog?search_text=${words(query)}`, only: fashion }],
  INR: [{ name: "OLX", url: query => `https://www.olx.in/items/q-${slug(query)}` }, facebook],
  AED: [facebook],
  RUB: [{ name: "Avito", url: query => `https://www.avito.ru/all?q=${words(query)}` }],
};

export function resaleLinks(currency: string, query: string, product: string) {
  const text = query.trim();
  if (!text) return [];
  return (sites[currency] ?? []).filter(site => !site.only || site.only.test(product))
    .map(site => ({ name: site.name, url: site.url(text) }));
}
