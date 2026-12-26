"""Stores' own search pages, opened beside the web search so a check doesn't depend on what one search engine returns.

Used only when the operator has confirmed permission (CARTFOLIO_STORES_PERMITTED=1, see permissions.py). Every listing
found here goes through the same page, price, stock and condition checks as any other. A store that refuses the request
is skipped, and one that answers with an empty page simply adds nothing. {query} is the shopper's search.
"""
import json
import re
from urllib.parse import quote_plus

MAX_STORE_SEARCHES = 6

FASHION = r"shoe|sneaker|slipper|sandal|boot|heel|kurt|saree|dress|shirt|jean|trouser|jogger|short|jacket|hoodie|sweat|bag|backpack|duff|wallet|watch|sock|top|skirt|legging"
BEAUTY = r"foundation|lipstick|lip|mascara|kajal|liner|primer|serum|moistur|sunscreen|shampoo|conditioner|perfume|fragrance|cleanser|makeup|skin|hair|nail|blush|concealer"
TECH = r"smartphone|phone|laptop|tablet|earbud|headphone|earphone|headset|speaker|watch|tv|television|camera|monitor|keyboard|mouse|router|console|charger|printer|fridge|refrigerator|washing|microwave|fryer|vacuum|mixer|blender|kettle|toaster"
PHONES = r"smartphone|phone|iphone|tablet|ipad|laptop|macbook"
HOME = r"chair|table|sofa|bed|wardrobe|shel(?:f|ves)|lamp|vase|curtain|rug|cushion|mattress|desk|cookware|dinner|bottle|flask"
COMPUTING = r"laptop|monitor|keyboard|mouse|router|printer|headset|headphone|earbud|speaker|webcam|tablet|ssd|hard drive|graphics card"
KITCHEN = r"fryer|mixer|blender|kettle|toaster|microwave|vacuum|coffee|cookware|cooler|grill|heater|fan"
SPORT = r"shoe|sneaker|bag|backpack|duff|jogger|short|shirt|sport|gym|yoga|bottle|tent|cycle|bike|jacket"
ANY = r""

# (market, host, search page, kinds of product it sells, modes)
NEW, ALL = ("exact", "similar"), ("exact", "similar", "used")
DIRECTORY = [
    ("INR", "flipkart.com", "https://www.flipkart.com/search?q={query}", ANY, NEW),
    ("INR", "amazon.in", "https://www.amazon.in/s?k={query}", ANY, ALL),
    ("INR", "nykaa.com", "https://www.nykaa.com/search/result/?q={query}", BEAUTY, NEW),
    ("INR", "ajio.com", "https://www.ajio.com/search/?text={query}", FASHION, NEW),
    ("INR", "pepperfry.com", "https://www.pepperfry.com/site_product/search?q={query}", HOME, NEW),
    ("INR", "reliancedigital.in", "https://www.reliancedigital.in/products?q={query}", TECH, NEW),
    ("INR", "poorvika.com", "https://www.poorvika.com/s?q={query}", TECH, NEW),
    ("INR", "decathlon.in", "https://www.decathlon.in/search?query={query}", SPORT, NEW),
    ("INR", "buy.budli.in", "https://buy.budli.in/search?q={query}", PHONES, ("used",)),
    ("INR", "maplestore.in", "https://maplestore.in/search?q={query}", PHONES, ("used",)),
    ("CAD", "amazon.ca", "https://www.amazon.ca/s?k={query}", ANY, ALL),
    ("CAD", "walmart.ca", "https://www.walmart.ca/en/search?q={query}", ANY, NEW),
    ("CAD", "bestbuy.ca", "https://www.bestbuy.ca/en-ca/search?search={query}", TECH, NEW),
    ("CAD", "canadacomputers.com", "https://www.canadacomputers.com/en/search?s={query}", COMPUTING, NEW),
    ("CAD", "canadiantire.ca", "https://www.canadiantire.ca/en/search-results.html?q={query}", KITCHEN + "|tool|drill|tent|bike", NEW),
    ("CAD", "costco.ca", "https://www.costco.ca/s?keyword={query}", ANY, NEW),
    ("CAD", "softmoc.com", "https://www.softmoc.com/ca/search?q={query}", r"shoe|sneaker|slipper|sandal|boot|heel", NEW),
    ("USD", "amazon.com", "https://www.amazon.com/s?k={query}", ANY, ALL),
    ("USD", "walmart.com", "https://www.walmart.com/search?q={query}", ANY, ALL),
    # Shoppers outside the United States get a page asking for their country unless the address says otherwise.
    ("USD", "bestbuy.com", "https://www.bestbuy.com/site/searchpage.jsp?st={query}&intl=nosplash", TECH, NEW),
    ("USD", "ulta.com", "https://www.ulta.com/search?search={query}", BEAUTY, NEW),
    ("USD", "staples.com", "https://www.staples.com/{query}/directory_{query}", "chair|desk|printer|monitor|keyboard|mouse|shredder", NEW),
    ("USD", "macys.com", "https://www.macys.com/shop/featured/{query}", FASHION + "|" + HOME + "|fryer|mixer|blender|perfume", NEW),
    ("USD", "newegg.com", "https://www.newegg.com/p/pl?d={query}", TECH + "|chair|desk", ALL),
    ("USD", "backmarket.com", "https://www.backmarket.com/en-us/search?q={query}", TECH, ("used",)),
    ("GBP", "amazon.co.uk", "https://www.amazon.co.uk/s?k={query}", ANY, ALL),
    ("GBP", "currys.co.uk", "https://www.currys.co.uk/search?q={query}", TECH, NEW),
    ("GBP", "decathlon.co.uk", "https://www.decathlon.co.uk/search?Ntt={query}", SPORT, NEW),
    ("GBP", "zalando.co.uk", "https://www.zalando.co.uk/catalog/?q={query}", FASHION, NEW),
    ("GBP", "sportsdirect.com", "https://www.sportsdirect.com/searchresults?descriptionfilter={query}", SPORT, NEW),
    ("EUR", "amazon.de", "https://www.amazon.de/s?k={query}", ANY, ALL),
    ("EUR", "backmarket.de", "https://www.backmarket.de/de-de/search?q={query}", TECH, ("used",)),
    ("AED", "amazon.ae", "https://www.amazon.ae/s?k={query}", ANY, ALL),
    ("AED", "noon.com", "https://www.noon.com/uae-en/search/?q={query}", ANY, NEW),
]


# Where people resell to each other, for the Second-hand tab: (name, host, search page or None, kinds of product).
# Without a search page the site is still covered by the web search. eBay is limited to used, open-box and refurbished
# items sold at a fixed price. Facebook's own search shows listings near this server, not near the shopper, so
# Marketplace is covered by the web search and by the shopper's own link.
FACEBOOK = ("Facebook Marketplace", "facebook.com", None, ANY)
EBAY_USED = "/sch/i.html?_nkw={query}&LH_ItemCondition=1500%7C2000%7C2010%7C2020%7C2030%7C2500%7C3000&LH_BIN=1"
RESALE = {
    "CAD": [("eBay", "ebay.ca", "https://www.ebay.ca" + EBAY_USED, ANY), FACEBOOK, ("Kijiji", "kijiji.ca", None, ANY),
            ("Poshmark", "poshmark.ca", "https://poshmark.ca/search?query={query}", FASHION)],
    "USD": [("eBay", "ebay.com", "https://www.ebay.com" + EBAY_USED, ANY), FACEBOOK, ("Craigslist", "craigslist.org", None, ANY),
            ("OfferUp", "offerup.com", "https://offerup.com/search?q={query}", ANY),
            ("Mercari", "mercari.com", "https://www.mercari.com/search/?keyword={query}", ANY),
            ("Swappa", "swappa.com", "https://swappa.com/search?q={query}", PHONES + "|console|watch|camera|headphone|earbud"),
            ("Poshmark", "poshmark.com", "https://poshmark.com/search?query={query}", FASHION)],
    "GBP": [("eBay", "ebay.co.uk", "https://www.ebay.co.uk" + EBAY_USED, ANY), FACEBOOK,
            ("Gumtree", "gumtree.com", "https://www.gumtree.com/search?q={query}", ANY),
            ("Vinted", "vinted.co.uk", "https://www.vinted.co.uk/catalog?search_text={query}", FASHION)],
    "EUR": [("eBay", "ebay.de", "https://www.ebay.de" + EBAY_USED, ANY), FACEBOOK, ("Kleinanzeigen", "kleinanzeigen.de", None, ANY),
            ("Vinted", "vinted.de", "https://www.vinted.de/catalog?search_text={query}", FASHION)],
    "INR": [("OLX", "olx.in", None, ANY), FACEBOOK, ("Cashify", "cashify.in", None, PHONES + "|watch|console")],
    "AED": [("Dubizzle", "dubizzle.com", None, ANY), FACEBOOK],
    "RUB": [("Avito", "avito.ru", None, ANY)],
}


def resale_sites(currency, product=""):
    """This market's resale sites that carry the product."""
    text = re.sub(r"[\W_]+", " ", product.casefold())
    return [site for site in RESALE.get(currency, ()) if not site[3] or re.search(rf"\b(?:{site[3]})", text)]


def resale_name(currency, host):
    """The resale site a host belongs to ("toronto.craigslist.org" is Craigslist), or an empty string."""
    return next((name for name, site, *_ in RESALE.get(currency, ()) if host == site or host.endswith("." + site)), "")


def resale_search_pages(currency, query, product, skip=()):
    return [url.replace("{query}", quote_plus(query)) for _, host, url, _ in resale_sites(currency, product)
            if url and host not in skip]


def named_search_pages(currency, names, skip=()):
    """One search per named product at this market's largest general store, where most brands are sold."""
    general = [(host, url) for market, host, url, kinds, modes in DIRECTORY
               if market == currency and not kinds and "similar" in modes and host not in skip]
    general.sort(key=lambda entry: not entry[0].startswith("amazon."))
    return {name: general[0][1].replace("{query}", quote_plus(name)) for name in names} if general else {}


def store_search_pages(currency, mode, query, product, skip=()):
    """Search pages of this market's stores that sell the product. Specialists go first: their results fit best."""
    text = re.sub(r"[\W_]+", " ", product.casefold())
    pages = []
    for market, host, url, kinds, modes in DIRECTORY:
        if market != currency or mode not in modes or host in skip or (kinds and not re.search(rf"\b(?:{kinds})", text)):
            continue
        wording = "refurbished " + query if mode == "used" and modes != ("used",) else query
        pages.append((not kinds, url.replace("{query}", quote_plus(wording))))
    return [url for _, url in sorted(pages, key=lambda entry: entry[0])][:MAX_STORE_SEARCHES]


BEST_BUY_PRICE = re.compile(r'"customerPrice":(\d+(?:\.\d{1,2})?)')


def listed_products(host, html):
    """Products whose name, price and stock a store's results page carries in its own data.

    Best Buy's product pages don't answer automated visits, but its results page lists several products in full. Each
    price is tied to its SKU, and a product missing any of its details is left out.
    """
    if host != "bestbuy.com":
        return []
    text = html.replace('\\"', '"')
    found, previous = {}, 0
    for match in BEST_BUY_PRICE.finditer(text):
        # Everything about a product stands between the price before it and its own. Two names or stocks there are a doubt.
        product = text[max(previous, match.start() - 9000):match.start()]
        previous = match.end()
        sku = re.search(r'"skuId":"(\d+)"', text[match.end():match.end() + 400])
        if not sku or sku[1] in found:
            continue
        link = re.findall(rf'"(https://www\.bestbuy\.com/product/[^"?]+/sku/{sku[1]})(?:["?/])', product)
        name = re.findall(r'"name":\{"short":"((?:[^"\\]|\\.){5,300})"', product)
        button = re.findall(r'"buttonState":"([A-Z_]+)","__typename":"ButtonState","condition":"NEW"', product)
        photo = re.findall(r'"piscesHref":"(https://pisces\.bbystatic\.com/[^"]+)"', product)
        brand = re.findall(r'"brand":"([^"]{1,60})"', product)
        if not link or len(set(name)) != 1 or len(set(button)) != 1:
            continue
        try:
            title = json.loads(f'"{name[-1]}"')
        except ValueError:
            continue
        slug = set(link[-1].split("/product/")[1].split("/")[0].split("-"))
        if len(slug & set(re.findall(r"[a-z0-9]+", title.casefold()))) < min(3, len(slug)):
            continue
        found[sku[1]] = {"url": link[-1], "name": title, "price": match[1], "currency": "USD", "sku": sku[1], "brand": brand[-1] if brand else "",
                         "image": photo[-1] if photo else "", "in_stock": button[-1] == "ADD_TO_CART"}
    return list(found.values())
