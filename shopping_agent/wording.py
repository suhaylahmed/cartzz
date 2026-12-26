"""What each tab asks for. Exact, Similar and Second-hand are different questions, so each has its own wording.

- Exact: the same brand, model, generation and variant, sold new.
- Similar: products a shopper would compare with the cart's: named rivals from other brands, then other models from the
  same brand. Never the cart's own model, which Exact covers.
- Second-hand: the same model, used or refurbished, without the colour, because stock is scarce.
"""
import re

from .products import FIELDS, audiences, category, extract, normalize
from .pricing import minor_digits, minor_factor

# Kinds of product a title may name, used when the AI's plan is missing. Longer names come first.
NOUNS = re.compile(
    r"\b(mixer grinders?|air ?fryers?|vacuum cleaners?|washing machines?|power banks?|coffee makers?|coffee tables?|table lamps?|"
    r"running shoes|office chairs?|gaming chairs?|duff(?:el|le) bags?|water bottles?|lip ?(?:stick|gloss|color|colour|balm)s?|t-?shirts?|"
    r"smartphones?|phones?|laptops?|tablets?|earbuds?|earphones?|headphones?|headsets?|speakers?|soundbars?|smart ?watch(?:es)?|watch(?:es)?|"
    r"televisions?|tvs?|monitors?|keyboards?|mouse|webcams?|cameras?|routers?|printers?|consoles?|controllers?|chargers?|"
    r"fryers?|blenders?|kettles?|toasters?|microwaves?|refrigerators?|fridges?|fans?|heaters?|humidifiers?|purifiers?|"
    r"slippers|sandals?|sneakers?|boots?|heels|shoes?|kurtas?|kurtis?|sarees?|dress(?:es)?|shirts?|jeans|trousers|joggers|leggings|shorts|"
    r"jackets?|hoodies?|sweaters?|sweatshirts?|skirts?|socks|backpacks?|handbags?|suitcases?|wallets?|bags?|sunglasses|"
    r"foundations?|mascaras?|concealers?|primers?|serums?|moisturi[sz]ers?|sunscreens?|shampoos?|conditioners?|perfumes?|cleansers?|"
    r"tumblers?|flasks?|bottles?|mugs?|cookware|pans?|knives|chairs?|tables?|desks?|sofas?|beds?|mattress(?:es)?|lamps?|vases?|curtains?|rugs?|"
    r"bulbs?|building sets?|board games?|comforters?|blankets?|pillows?|cushions?|shel(?:f|ves)|wardrobes?|yoga mats?|dumbbells?|tents?|bicycles?|toys?|puzzles?|books?)\b", re.I)
# Words worth keeping in front of the noun when shopping by kind of product.
FEATURES = re.compile(
    r"^(?:smart|wireless|bluetooth|wired|gaming|mechanical|noise|cancelling|canceling|over|on|in|ear|portable|electric|cordless|robot|"
    r"running|walking|training|gym|hiking|office|ergonomic|mesh|leather|cotton|linen|silk|wool|suede|denim|stainless|steel|ceramic|wooden|wood|"
    r"insulated|memory|foam|straight|slim|fit|liquid|matte|women'?s?|womens|men'?s?|mens|kids'?|unisex|casual|formal|round|neck|fuzzy|reversible)$", re.I)
LABEL = re.compile(r"\b(?:colou?r(?: name)?|size(?: name)?|style(?: name)?|configuration|pattern(?: name)?|item package quantity|"
                   r"model name|material(?: type)?|capacity|edition|flavou?r(?: name)?|scent(?: name)?)\s*:\s*", re.I)


def lead(title):
    """The part of a marketing title that names the product: "Amazon Echo Dot (5th gen), Vibrant sounding…" """
    head = LABEL.split(title, maxsplit=1)[0]
    head = re.split(r"\s*[|;–—]\s*|,\s+|\s+-\s+|\s+/\s+|\s+(?:with|for|featuring|designed)\s+", head, maxsplit=1, flags=re.I)[0]
    return " ".join(re.sub(r"[()\[\]]", " ", head).split()[:11])


def options(title):
    """Chosen values from cart labels such as "Colour Name: Charcoal Configuration: Device only"."""
    parts = LABEL.split(title)[1:]
    values = [" ".join(re.sub(r"[()\[\]|]", " ", part).strip(" ,;").split()) for part in parts]
    return [value for value in values if value and len(value.split()) <= 4
            and not re.search(r"\b(?:only|standard|default|none|pack of 1|1)$", value, re.I)][:2]


def kind_of(title):
    """What a shopper would call this product: its noun and up to two describing words, without the brand."""
    head = lead(title)
    match = next(reversed(list(NOUNS.finditer(head))), None) or NOUNS.search(title)
    if not match:
        return {"phone": "smartphone"}.get(category(title), category(title))
    source = head if match.string == head else title
    before = re.findall(r"[\w'-]+", re.split(r"[,|;:()]", source[:match.start()])[-1])
    kept = []
    for word in reversed(before):
        if not FEATURES.match(word) or len(kept) == 2:
            break
        kept.insert(0, word)
    noun = match[0]
    if re.search(r"\bspeakers?\b", noun, re.I) and re.search(r"\b(?:alexa|google (?:assistant|home)|siri)\b", title, re.I):
        kept = ["smart"]
    if noun.lower() in ("phone", "phones"):
        noun = "smartphone"
    people = audiences(title)
    if len(people) == 1 and not audiences(" ".join(kept)):  # "women's" changes which kurta or slipper is a real alternative.
        kept.insert(0, next(iter(people)) + ("" if people == {"kids"} else "'s"))
    return " ".join([*kept, noun]).lower()


def title_plan(title):
    """A search plan from the title alone, for when the AI's plan is missing or doesn't fit the title."""
    name = lead(title)
    kind = kind_of(title)
    stated = extract(title)
    # Titles often end with the colour: "…, Designed for Alexa+, Charcoal".
    ending = LABEL.split(title, maxsplit=1)[0].split(",")[-1].strip()
    ending = ending if re.fullmatch(r"[A-Z][a-z]+(?: [A-Z][a-z]+)?", ending) and not NOUNS.search(ending) else ""
    exact = name
    for value in [*(stated[field] for field in ("storage", "ram", "size", "pack", "shade") if field in stated),
                  *options(title), stated.get("color", ""), ending]:
        if value and not names(exact, value) and len(exact) + len(value) < 90:
            exact += " " + value
    # "(Midnight, 128 GB)" is a variant; "(5th gen)" is part of the model.
    plain = lead(re.sub(r"\((?![^)]*\bgen)[^)]*\)", " ", title, flags=re.I)) or name
    used = " ".join(re.sub(FIELDS["color"], " ", plain, flags=re.I).split())
    if stated.get("storage") and not names(used, stated["storage"]):
        used += " " + stated["storage"]
    # Without these, a listing in another colour or size could pass as the exact item.
    colour = re.search(r"\bcolou?r(?: name)?\s*:\s*(.+?)(?=\s+(?:[A-Z]\w+ ){0,2}[A-Z]\w+\s*:|$)", title, re.I)
    size = re.search(r"\b\d+(?:\.\d+)?[\s-]?(?:fl\.? ?oz|oz|ounces?|qts?|quarts?|inch(?:es)?)\b", title, re.I)
    return {"color": (colour[1].strip(" ,;") if colour else "") or stated.get("color", "") or ending,
            "size": stated.get("size", "") or (size[0] if size else ""),
            "product_type": kind, "exact_query": exact, "used_query": used,
            "similar_query": kind or " ".join(name.split()[1:][-2:]) or name}


def names(text, phrase):
    """Whether the title contains every word of a brand or model, whatever its brackets, order or "5th Generation" style."""
    words = set(normalize(phrase).split())
    return bool(words) and words <= set(normalize(text).split())


def states_item(page, title):
    """Whether a page names the cart's product and its chosen options, leaving out marketing text and cart labels."""
    name = lead(title)
    return len(name.split()) > 2 and names(page, name) and all(names(page, value) for value in options(title))


def repair(raw, title):
    """Keep what the AI got right and fill the rest from the title, so a search never falls back to a whole marketing title."""
    base = title_plan(title)
    raw = {key: value for key, value in (raw or {}).items() if isinstance(value, str)}
    brand = raw.get("brand", "") if names(title, raw.get("brand", "")) else ""
    kind = raw.get("product_type", "").strip().lower()
    if not 0 < len(kind.split()) <= 5 or (brand and names(kind, brand)):
        kind = base["product_type"]
    return {"color": base["color"], "size": base["size"]} | {k: v for k, v in raw.items() if v} | {"brand": brand, "model": raw.get("model", "") if names(title, raw.get("model", "")) else "",
                  "kind": raw.get("kind") or "generic", "product_type": kind, "exact_query": base["exact_query"],
                  "similar_query": kind or base["similar_query"], "used_query": base["used_query"]}


def similar_query(query, brand, model, kind):
    """Similar shops by kind of product. A query naming the cart's own brand or model only finds the cart's item again."""
    query = " ".join(dict.fromkeys(str(query or "").split()))[:90]
    head = normalize(kind).split()[-1][:4] if normalize(kind) else ""
    own = (brand and names(query, brand)) or (model and names(query, model))
    if not query or own or len(query.split()) > 6 or (head and head not in normalize(query)):
        return kind or query
    return query


RULES = {
    "exact": "Only this exact product: the same brand, model, generation, size and version, sold new. Leave out other "
             "generations or models, bundles, accessories, and used or refurbished units.",
    "similar": "Only alternatives a shopper would consider instead: the same kind of product for the same use, sold new, from "
               "several different brands, or a different model from the same brand. Leave out accessories, parts, reviews and "
               "best-of lists.",
    "used": "Only second-hand units of this same model: used, pre-owned, open-box, refurbished or renewed. Any colour is fine. "
            "Leave out new units, other models and accessories.",
}
WANTED = {"exact": "this exact item sold new", "similar": "alternatives sold new, from other brands or as another model",
          "used": "individual second-hand or refurbished units"}


MAX_RIVALS, MAX_SIBLINGS = 6, 3


def name_options(raw, title, brand="", kind=""):
    """The rival products and same-brand models to search for by name, from the AI's answer.

    They only steer the search: a page still has to pass every product, price and stock check. Each has a "name" to
    search for, a "key" (the words a page must show to count as that product) and whether it's from the cart's brand.
    """
    raw = raw if isinstance(raw, dict) else {}
    own, stated, plain = normalize(brand), set(normalize(title).split()), set(normalize(kind).split())
    tidy = lambda value: " ".join(re.sub(r"[^\w\s.+'&/-]", " ", value if isinstance(value, str) else "").split())[:50]
    options, taken = [], set()
    for field, limit in (("rivals", MAX_RIVALS), ("same_brand", MAX_SIBLINGS)):
        same, added = field == "same_brand", 0
        for entry in raw.get(field) if isinstance(raw.get(field), list) else []:
            maker, model = (tidy(entry.get(part)) for part in ("brand", "model")) if isinstance(entry, dict) else ("", "")
            name = model if maker and names(model, maker) else f"{maker} {model}".strip()
            mine = bool(own) and (names(brand, maker) or names(maker, brand))  # "Maybelline" is "Maybelline New York".
            if not maker or not model or names(title, name) or mine != same or added == limit:
                continue
            words = normalize(name).split()
            # Stores often leave out the generation, and Amazon leaves its own name out of its products' titles.
            short = [word for word in words if not re.fullmatch(r"gen\d+|20\d\d", word)
                     and not (same and word in own.split())]
            key = short if len(short) > 1 and not set(short) <= stated | plain else words
            family = normalize(name if same else maker)
            if family in taken:
                continue
            taken.add(family)
            options.append({"name": name, "key": " ".join(key), "same_brand": same})
            added += 1
    return options


def option_in(options, text):
    """The named product a title or link is about, preferring the most specific name ("Echo Show 5" over "Echo Show")."""
    words = set(normalize(text).split()) if options else set()
    return max((option for option in options if set(option["key"].split()) <= words), key=lambda option: len(option["key"]),
               default=None)


def named_prompt(market, currency, options):
    """Look for specific products by name. A search for the kind of product mostly finds whatever ranks for that phrase."""
    listed = "; ".join(option["name"] for option in options)
    return (f"Find where each of these products is sold new in {market}: {listed}. Search for every product separately by its own "
            "name: the brand's own online store first, then large retailers that have it in stock. If a newer version replaced "
            f"one, use the newer version. Cite one or two product pages for each product, each selling that single item with a "
            f"price in {currency}, not a search page, review, news article or best-of list. Leave out accessories and parts. "
            f"Search for: {listed}")


def search_prompts(mode, market, currency, query, *, item="", kind="", needs="", budget=None, number="", hint="", resale=(), options=()):
    """Two different questions for the web search: where shoppers usually look, then who else sells it."""
    page = f"Cite the individual product page at each store, showing a price in {currency}, not a search or category page."
    also = f" Include specialist stores such as {hint} when they sell it." if hint else ""
    if mode == "exact":
        return [f"Where can I buy this exact product new in {market}? {RULES[mode]} Search marketplaces, large retailers and "
                f"the brand's own store. {page} Product: {query}",
                f"Find other stores in {market} that sell this exact product new, especially specialist and independent "
                f"retailers with a lower price. {RULES[mode]}{also} {page} Product: {' '.join(filter(None, (query, number)))}"]
    if mode == "similar":
        instead = f" The shopper has {item} in the cart, so don't return that item itself." if item else ""
        price = f" Prefer prices around or below {currency} {budget / minor_factor(currency):.{minor_digits(currency)}f}." if budget else ""
        suited = f" It should suit: {needs}." if needs else ""
        value = (f"Find the best-value {kind or query} from other brands at different stores in {market}. "
                 f"{RULES[mode]}{suited}{price}{also} {page} Search for: {kind or query} {needs}").rstrip()
        rivals = [option for option in options if not option["same_brand"]]
        siblings = [option for option in options if option["same_brand"]]
        if rivals:  # No price limit here: a well-known rival is worth seeing even when it costs more.
            groups = [rivals[:3], rivals[3:], siblings]
            return [named_prompt(market, currency, group) for group in groups if group] + [value]
        return [f"Find popular alternatives in {market}. {RULES[mode]}{instead}{price} {page} Search for: {query}", value]
    places = "classifieds, marketplaces and resale shops" + (f" such as {', '.join(resale)}" if resale else "")
    shops = ("Cashify, Amazon Renewed and other refurbished stores" if currency == "INR"
             else "Amazon Renewed, manufacturer refurbished stores and other certified resellers")
    return [f"Find second-hand units for sale in {market} on {places}. {RULES[mode]} Cite the listing page for one item, showing "
            f"its condition and a price in {currency}, not a search page. Search for: used {query}",
            f"Find refurbished, renewed or certified pre-owned units for sale in {market} from {shops}. {RULES[mode]} Prefer "
            f"sellers that state the grade and warranty.{also} {page} Search for: refurbished {query}"]


def resale_prompt(market, currency, query, sites):
    """A search of only the big resale platforms, which a general search tends to pass over."""
    return (f"Search {', '.join(sites)} for second-hand listings in {market}. {RULES['used']} Search each of these sites separately "
            f"and cite the page of each individual listing, with its title and price in {currency}, not a search or category page. "
            f"Search for: used {query}")


def follow_up_prompt(mode, market, currency, query, checked, hint="", exact_words=False):
    """A later search for stores the first one missed."""
    if exact_words:
        return (f"Search with this exact wording to find online stores in {market} with product pages priced in {currency} for "
                f"{WANTED[mode]}. {RULES[mode]} Cite the individual product URLs. Skip these sources, which were already "
                f"checked: {checked}. Search for: {query}")
    return (f"Find additional sellers in {market} with product pages priced in {currency} for {WANTED[mode]}. {RULES[mode]} Cite the "
            f"individual product URLs. Look beyond these sources: {checked}."
            + (f" Stores that often sell this kind of product include {hint}." if hint else "") + f" Product: {query}")
