"""Shopping intent and evidence rules shared by search, matching and ranking."""
import re
import unicodedata
from datetime import datetime
from zoneinfo import ZoneInfo

REGIONS = {
    "INR": ("en-IN", "Asia/Kolkata", "IN"), "USD": ("en-US", "America/New_York", "US"),
    "CAD": ("en-CA", "America/Toronto", "CA"), "GBP": ("en-GB", "Europe/London", "GB"),
    "EUR": ("de-DE", "Europe/Berlin", "DE"), "RUB": ("ru-RU", "Europe/Moscow", "RU"),
    "AED": ("en-AE", "Asia/Dubai", "AE"),
}


def market_day(currency, time_zone=None):
    default_zone = REGIONS.get(currency, ("en", "UTC", None))[1]
    return datetime.now(ZoneInfo(time_zone or default_zone)).date()


TRADEMARKS = str.maketrans("™®©℠", "    ")  # Otherwise "FlowState™" is read as "flowstatetm".
UNIT_WORDS = [(r"(?:fl\.?\s*)?(?:oz|ounces?)", "oz"), (r"(?:quarts?|qts?)", "qt"), (r"(?:inch(?:es)?)", "inch"),
              (r"(?:millilit(?:er|re)s?)", "ml"), (r"(?:lit(?:er|re)s?|ltr)", "l"), (r"(?:lbs?|pounds?)", "lb")]


def normalize(text):
    text = unicodedata.normalize("NFKC", text.translate(TRADEMARKS)).casefold()
    text = re.sub(r"\bgrey\b", "gray", text)
    text = re.sub(r"\b(\d+)(?:st|nd|rd|th)[\s-]*gen(?:eration)?\b", r"gen\1", text)  # "5th Generation" and "Gen 5"
    text = re.sub(r"\bgen(?:eration)?[\s.-]*(\d+)\b", r"gen\1", text)
    for words, unit in UNIT_WORDS:
        text = re.sub(rf"(\d)[\s-]*{words}\b", rf"\1{unit}", text)
    text = re.sub(r"(\d)\s+(gb|tb|ml|kg|g|l|cm|mm|mah|w)\b", r"\1\2", text)
    text = re.sub(r"\b(uk|eu|us)\s*(\d)", r"\1\2", text)
    text = re.sub(r"\b(\d+(?:\.\d+)?)\s*(uk|eu|us)\b", r"\2\1", text)
    return " ".join(re.findall(r"[^\W_]+(?:\.\d+)?", text))


def join_codes(text):
    """Drop hyphens inside codes, so WH-1000XM5 and WH1000XM5 compare equal. Digit ranges such as 5-6 stay apart."""
    return re.sub(r"(?<=[^\W\d_])[-\u2010\u2011\u2013](?=[^\W_])|(?<=\d)[-\u2010\u2011\u2013](?=[^\W\d_])", "",
                  unicodedata.normalize("NFKC", text.translate(TRADEMARKS)))


def contains(text, value):
    if not value:
        return False
    if f" {normalize(value)} " in f" {normalize(text)} ":
        return True
    code = normalize(join_codes(value))
    # Only model-like words (letters with digits) may differ by a hyphen.
    return bool(re.search(r"[^\W\d_]\d|\d[^\W\d_]", code)) and f" {code} " in f" {normalize(join_codes(text))} "


ACCESSORY = re.compile(r"\b(case|cover|protector|skin|strap|stand|charger|cable|adapter|replacement|spare|sleeve)\b", re.I)
FIELDS = {
    "storage": r"(?<![\w.])\d+\s*(?:gb|tb)\b(?!\s*ram)",
    "ram": r"\b\d+\s*gb\s*ram\b",
    "size": r"\b(?:(?:uk|us|eu)\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:uk|eu|us)|xxl|xl|xs|xxs|double|single|queen|king)\b",
    "pack": r"\b(?:\d+(?:\.\d+)?\s*(?:ml|kg|g|l)|pack of \d+|\d+[- ]pack)\b",
    "color": r"\b(?:black|white|navy|blue|green|red|pink|purple|grey|gray|silver|gold|brown|beige|orange|yellow)\b",
    "edition": r"\b(?:ansi|iso|standard edition|limited edition)\b",
    "material": r"\b(?:cotton|leather|nylon|polyester|wool|linen|silk|steel|ceramic|wood|suede)\b",
    "connection": r"\b(?:wired|wireless)\b",
    "use": r"\b(?:running|walking|gym|training|workout|gaming|hiking|trekking)\b",
    "audience": r"\b(?:wom[ae]n'?s?|ladies|men'?s?|kids?'?s?|girls?'?|boys?'?|unisex)\b",
    "dimensions": r"\b\d+(?:\.\d+)?(?:\s*[x×]\s*\d+(?:\.\d+)?){1,2}\s*(?:cm|mm|inches)\b",
    "compatibility": r"\b(?:usb[- ]?c|micro[- ]?usb|lightning|magsafe)\b",
    "formulation": r"\b(?:powder|liquid|cream|stick|gel)\b",
    "finish": r"\b(?:matte|dewy|satin|glossy)\b",
    "fit": r"\b(?:slim fit|regular fit|relaxed fit|oversized|wide fit)\b",
    "shade": r"\bshade\s*#?\s*[\w-]+",
}
READER_FIELDS = {"formulation", "connection", "use"}  # The page reader's product type states these ("liquid foundation").
HARD = {"size", "fit", "audience", "compatibility", "connection", "use", "dimensions", "shade", "formulation"}
CATEGORIES = {
    "phone": r"smartphones?|phones?|iphone|galaxy s\d+",
    # "House shoes" are slippers, and a title may say both.
    "slippers": r"slippers?|house shoes?", "shoe": r"shoes?|sneakers?|trainers?",
    "duffel": r"duff(?:el|le)s?", "backpack": r"backpacks?|rucksacks?", "foundation": r"foundation",
    "lip balm": r"lip balm", "lipstick": r"lipstick", "mouse": r"mouse|mice",
    "keyboard": r"keyboards?", "laptop": r"laptops?|macbook", "t-shirt": r"t[ -]?shirts?",
    "flask": r"flasks?", "comforter": r"comforters?|duvets?", "lamp": r"lamps?",
    "earbuds": r"earbuds?|airpods?", "headphones": r"headphones?",
}


OPTION_LINE = re.compile(r"(?im)^[\s|*#-]*(?:selected |choose (?:your |a )?|select (?:your |a )?)?"
                         r"(size|colou?r|shade|storage|style)\s*[:|]\s*([^\n|]{1,40}?)[\s|*]*$")


def selected_options(text):
    """Values from lines such as "Color : Black". A list, a prompt or two different values isn't a selection."""
    found = {}
    for label, value in OPTION_LINE.findall(text):
        value = value.strip()
        if value and not re.search(r"[,/;]|\b(?:select|choose|options?|guide|chart|and|or)\b", value, re.I):
            found.setdefault(label.casefold().replace("colour", "color"), {}).setdefault(normalize(value), value)
    return [next(iter(values.values())) for values in found.values() if len(values) == 1]


def suffixed_code(model, heading, page_name):
    """True when the heading adds one letter to a long model code (WH1000XM5B) and the page also names the plain code."""
    code = normalize(join_codes(model or ""))
    return (len(code) >= 7 and " " not in code and bool(re.search(r"\d", code)) and contains(page_name, model)
            and bool(re.search(rf"\b{re.escape(code)}[a-z]\b", normalize(join_codes(heading)))))


def category(title):
    return next((key for key, pattern in CATEGORIES.items() if re.search(rf"\b(?:{pattern})\b", title, re.I)), "")


def categories(title):
    """Every known kind of product a title names. Sellers often use more than one word for the same thing."""
    return {key for key, pattern in CATEGORIES.items() if re.search(rf"\b(?:{pattern})\b", title, re.I)}


def audiences(text):
    """Who a product is for: women, men, kids. Unisex counts as both women and men."""
    text = text.casefold()
    found = {name for name, pattern in (("women", r"wom[ae]n'?s?|womens|ladies|female"), ("men", r"men'?s?|mens|male|gents"),
                                        ("kids", r"kid'?s?|kids'?|girl'?s?|boy'?s?|child(?:ren)?'?s?|toddlers?|junior"))
             if re.search(rf"(?<![\w])(?:{pattern})(?![\w])", text)}
    return found | {"women", "men"} if re.search(r"\bunisex\b", text) else found


# Amounts that describe how big a product is, in one unit per dimension so 40 oz and 1.18 L compare.
UNITS = {"volume": {"ml": 1, "l": 1000, "ltr": 1000, "litre": 1000, "liter": 1000, "litres": 1000, "liters": 1000, "oz": 29.57,
                    "ounce": 29.57, "ounces": 29.57, "qt": 946, "quart": 946, "quarts": 946, "gal": 3785, "gallon": 3785},
         "weight": {"g": 1, "gm": 1, "gms": 1, "kg": 1000, "lb": 453.6, "lbs": 453.6, "pound": 453.6, "pounds": 453.6},
         "length": {"inch": 2.54, "inches": 2.54, "in": 2.54, "cm": 1, "ft": 30.48},
         "power": {"w": 1, "watt": 1, "watts": 1, "kw": 1000}}
UNIT_OF = {unit: (dimension, factor) for dimension, units in UNITS.items() for unit, factor in units.items()}
MEASURE = re.compile(r"(?<![\w.])(\d+(?:\.\d+)?)[\s-]*(" + "|".join(sorted(UNIT_OF, key=len, reverse=True)) + r")\b\.?", re.I)


def measures(text):
    found = {}
    for number, unit in MEASURE.findall(text or ""):
        dimension, factor = UNIT_OF[unit.casefold()]
        found.setdefault(dimension, []).append(float(number) * factor)
    return found


def size_gap(wanted, other, low=0.67, high=1.5):
    """None when two texts share no kind of measurement, else whether the closest pair is far apart."""
    first, second = measures(wanted), measures(other)
    shared = [b / a for dimension in first.keys() & second.keys() for a in first[dimension] for b in second[dimension] if a]
    return not any(low <= ratio <= high for ratio in shared) if shared else None


def accessory_words(title):
    """Accessory nouns that name the product itself, not what it comes with ("tumbler with straw and stand")."""
    title = re.split(r"\b(?:with|includes?|including|featuring|plus|w/)\b|\+", title.casefold(), maxsplit=1)[0]
    # "Wall mount for Echo Dot" is a mount; "wall mount included" or "cup holder friendly" describe something else.
    return set(ACCESSORY.findall(title)) | set(re.findall(r"\b(mount|holder|bracket)\b(?=[^,|]*\b(?:for|fits?|compatible)\b)", title))


def singular(word):
    word = {"duffle": "duffel", "duffles": "duffel"}.get(word, word)
    return word[:-1] if len(word) > 3 and word.endswith("s") and not word.endswith("ss") else word


def head_words(product_type):
    """The nouns that say what a product is: "women's slippers" -> slipper, "gym duffel bag" -> duffel, bag."""
    words = [word for word in normalize(re.sub(r"['\u2019]s\b", "", product_type)).split()
             if len(word) > 1 and not audiences(word) and not word.isdigit()]
    return [singular(word) for word in words[-2:]]


def extract(title):
    values = {}
    for field, pattern in FIELDS.items():
        matches = set(re.findall(pattern, title, re.I))
        if len(matches) == 1:
            values[field] = matches.pop()
    size = re.search(r"\bsize\s*[:=-]?\s*(s|m|l|xl|xxl|xs|xxs|\d+(?:\.\d+)?)\b", title, re.I)
    if size:
        values.setdefault("size", size[1])
    return values


def profile(target, plan, mode):
    attributes = extract(target)
    for key in FIELDS:
        if plan.get(key) and contains(target, plan[key]):
            attributes[key] = plan[key]
    # The planner's product type is a better guide than a long title that lists several kinds of product.
    kind = category(plan.get("product_type") or "") or category(target)
    if kind in ("duffel", "backpack"):
        # A bag's litres are its capacity wherever the plan put them, including "Medium, 41L".
        for key in ("pack", "size", "dimensions"):
            litres = re.search(r"\d+(?:\.\d+)?\s*l\b", attributes.get(key, ""), re.I)
            if litres:
                attributes.setdefault("capacity", litres[0])
                rest = attributes.pop(key).replace(litres[0], "").strip(" ,/()-")
                if rest:
                    attributes[key] = rest
        # Brands disagree on what Medium means, so substitutes are compared by litres when the title gives them.
        if mode == "similar" and "capacity" in attributes:
            attributes.pop("size", None)
    if kind in ("foundation", "lipstick") and "color" in attributes:
        attributes["shade"] = attributes.pop("color")
    if plan.get("line") and contains(target, plan["line"]):
        attributes["line"] = plan["line"]
    required = {k: v for k, v in attributes.items() if
                (mode == "similar" and k in HARD) or (mode != "similar" and not (mode == "used" and k == "color"))}
    return {"brand": plan.get("brand", ""), "model": plan.get("model", ""), "number": plan.get("model_number", ""),
            "type": plan.get("product_type") or kind, "required": required,
            "preferred": {k: v for k, v in attributes.items() if k not in required}}


def same_connection(value, text):
    """Bluetooth is wireless, whichever of the two words (or version, "Bluetooth 5.3") each side uses."""
    wireless = r"\b(?:wireless|bluetooth)\b"
    return bool(re.search(wireless, value, re.I) and re.search(wireless, text, re.I))


def assess_similar(target, selected, named, same_model, same_type, page_type):
    """A substitute has to be the same kind of thing for the same person. Everything else is a note, not a veto."""
    missing, differences, matched = [], [], []
    if not same_model:
        differences.append("Different model or brand")
    wanted_for, made_for = audiences(target), audiences(selected) or audiences(page_type)
    if wanted_for and made_for and not wanted_for & made_for:
        return None, "Made for " + " and ".join(sorted(made_for))
    attrs = extract(selected)
    for field, value in (named or {}).items():
        if field == "audience":
            if made_for:
                matched.append(value)
            else:
                differences.append(f"Check that it's {value.casefold().removesuffix(chr(39) + 's')}'s")
            continue
        if contains(selected, value) or field in READER_FIELDS and contains(page_type, value) or (
                field == "connection" and same_connection(value, selected)):
            matched.append(value)
            continue
        alternative = attrs.get(field)
        if field in ("size", "capacity", "pack", "dimensions"):
            bag = field == "capacity"
            far = size_gap(value, selected, *((0.75, 1.25) if bag else (0.67, 1.5)))
            shown = MEASURE.search(selected)
            if far is not None:
                if far:
                    missing.append(field)
                    differences.append(f"{shown[0].strip()} instead of {value}")
                elif measures(value):
                    matched.append(f"Close to {value}")
                continue
            if measures(value):
                differences.append(f"{field.capitalize()} not stated")
            elif alternative and not contains(value, alternative):  # Often one size of a listing that has others.
                missing.append(field)
                differences.append(f"Listed in {alternative}, check for {value}")
            else:  # Clothes and shoes are listed once and the size is picked at the store.
                differences.append(f"Check that size {value} is available")
            continue
        if alternative and contains(value, alternative):
            alternative = None
        if alternative and field in ("compatibility", "connection"):
            return None, f"Different {field}: {alternative}"
        if alternative and field == "use" and {value.casefold(), alternative.casefold()} == {"running", "walking"}:
            return None, f"Different use: {alternative}"
        if alternative and field in ("shade", "formulation"):
            missing.append(field)
        if alternative:
            differences.append(f"{alternative} instead of {value}")
        elif field in HARD - {"use", "fit"}:  # Colour, material or style left unsaid isn't worth a warning.
            differences.append(f"{field.capitalize()} not stated")
    kind, found = categories(target), categories(selected)
    return {"missing": list(dict.fromkeys(missing)), "differences": differences[:6], "matched": matched[:8],
            "functional": 1.0 if same_model or same_type or kind & found else 0.75,
            "coverage": len(matched) / len(named) if named else 1,
            "family": " ".join(normalize(selected).split()[:3])[:100], "variantOfOriginal": same_model}, None


def assess(target, selected, named, mode, profile_data, same_model, same_type=False, page_type=""):
    """Only selected variant evidence is allowed here. Swatches and related items are excluded."""
    missing, differences, matched = [], [], []
    if accessory_words(selected) - set(ACCESSORY.findall(target.casefold())):
        return None, "Accessory or replacement part"
    kinds = categories(target) | categories(profile_data.get("type") or "")
    kind, found = category(target), categories(selected)
    # The page reader saw the whole page, so its answer outranks a keyword list.
    if kinds and found and not kinds & found and not (mode == "similar" and same_type):
        return None, "Different product category"
    fitness_bag = (mode == "similar" and "duffel" in kinds and re.search(r"\b(?:gym|training|workout)\b", target, re.I))
    if fitness_bag and re.search(r"\b(?:rolling|wheeled|suitcase|trolley|retractable handle)\b", selected, re.I):
        return None, "Rolling luggage is not a training bag"
    if mode == "similar":
        return assess_similar(target, selected, named, same_model, same_type, page_type)
    for field in ("brand", "model", "number"):
        identity = profile_data.get(field)
        # Stores put words between the parts of a name: "Echo Dot Smart Speaker (5th Gen)".
        spread = identity and same_model and field == "model" and set(normalize(identity).split()) <= set(normalize(selected).split())
        if identity and not contains(selected, identity) and not spread:
            missing.append("model number" if field == "number" else field)
    for model in re.findall(r"\b[a-z]{1,6}[-]?\d{2,}[a-z]*\b", target.casefold()):
        if not contains(selected, model):
            other = re.sub(r"\d.*", "", model)
            if re.search(rf"\b{re.escape(other)}\d+", selected, re.I):
                return None, "Different model number"
            missing.append(model)
    wanted, offered = (set(re.findall(r"\bgen\d+\b", normalize(text))) for text in (target, selected))
    if wanted and offered and not wanted & offered:
        return None, "Different generation"
    if "kids" in audiences(selected) and "kids" not in audiences(target):
        missing.append("edition")  # "Echo Dot Kids" shares every word of "Echo Dot".
    attrs = extract(selected)
    for field, value in (named or {}).items():
        required = not (mode == "used" and field == "color")
        if field == "audience":
            made_for = audiences(selected) or audiences(page_type)
            if made_for and not made_for & audiences(value):
                return None, "Made for " + " and ".join(sorted(made_for))
            (matched if made_for else missing).append(value if made_for else field)
            continue
        if contains(selected, value) or field in READER_FIELDS and contains(page_type, value):
            matched.append(value)
            continue
        if field == "connection" and same_connection(value, selected):
            matched.append(value)
            continue
        alternative = attrs.get(field)
        if field in ("capacity", "size") and re.search(r"\d\s*l$", value, re.I):
            alternative = attrs.get("pack")
        if field == "shade":
            if set(normalize(value).split()) <= set(normalize(selected).split()):  # "Warm Nude 128" is "128 Warm Nude".
                matched.append(value)
                continue
            alternative = attrs.get("shade") or attrs.get("color")
        if alternative and contains(value, alternative):
            alternative = None
        if required:
            if alternative:
                return None, f"Different {field}: {alternative}"
            if field == "material" and same_model:  # Stores often leave it out, and it doesn't make it another product.
                differences.append("Material not stated")
                continue
            missing.append(field)
        elif alternative:
            differences.append(f"{alternative} instead of {value}")
        else:
            differences.append(f"{field.capitalize()} not stated")
    code = normalize(join_codes(profile_data.get("model") or profile_data.get("number") or ""))
    if "connection" in missing and len(code) >= 7 and " " not in code and re.search(r"\d", code) and contains(selected, code):
        missing.remove("connection")  # A full model code already settles whether the product is wired or wireless.
    coverage = len(matched) / len(named) if named else 1
    functional = 1.0 if same_model or kinds & found else 0.75
    return {"missing": list(dict.fromkeys(missing)), "differences": differences[:6], "matched": matched[:8],
            "functional": functional, "coverage": coverage,
            "family": " ".join(normalize(selected).split()[:3])[:100],
            "variantOfOriginal": False}, None


NON_SHOP = re.compile(r"\.(?:pdf|docx?|xlsx?|jpg|png|mp4|zip)(?:$|\?)|/(?:news|blog|articles?|reviews?|features|editorial|magazine|what-to-buy)(?:/|-|$)"
                      r"|^https?://(?:blogs?|news|help|support|community|forums?|sellercentral|developers?)\.|^https?://[^/]*\bmediaroom\."
                      r"|/help/|/20[12]\d/(?:0?[1-9]|1[0-2])/|-review/?(?:$|\?)", re.I)


def source_score(url, title, query, number):
    text = normalize(title + " " + url)
    words = set(normalize(query).split())
    return (len(words.intersection(text.split())) / max(1, len(words)) +
            (3 if number and contains(text, number) else 0))
