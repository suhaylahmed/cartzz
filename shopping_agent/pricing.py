"""Currency and offer evidence. Amounts are integers in the local currency's minor unit."""
import re
from decimal import Decimal, InvalidOperation
from urllib.parse import urlsplit

from .products import contains, extract, normalize

DOLLAR_HOSTS = {"USD": {"amazon.com", "ebay.com", "temu.com", "walmart.com", "target.com", "bestbuy.com", "homedepot.com"},
                "CAD": {"amazon.ca", "walmart.ca", "bestbuy.ca", "canadiantire.ca", "homedepot.ca", "costco.ca"}}
# Only real currency codes count: "now $19.00" and "was $25" are prices in the store's own dollars.
DOLLAR_PREFIX = re.compile(r"\b(USD?|CAD?|CDN|AUD?|NZD?|HKD?|SGD?|MXN?|TWD?)\s?\$(?=\s?\d)|\b([CARS])\$(?=\s?\d)", re.I)
CANADA = re.compile(r"(?:^|[/._-])(?:ca|canada)(?:[/._-]|$)", re.I)
ELSEWHERE = re.compile(r"(?:^|[/._-])(?:ca|canada|au|uk|gb|nz|sg|hk|mx|in|eu|intl)(?:[/._-]|$)", re.I)
# "$29.90 AUD" or "prices are in Canadian dollars". A currency picker that merely lists CAD says nothing about the price.
DOLLAR_SUFFIX = re.compile(r"\$\s?\d[\d,.]*\s?(USD|CAD|AUD|NZD|SGD|HKD|MXN|TWD)\b", re.I)
PRICED_IN = re.compile(r"\b(?:prices?|shown|listed|charged|billed)\b[^.\n/|]{0,30}?\bin (?:(USD|CAD|AUD|NZD|SGD|HKD|MXN|TWD)\b(?!\s*[/|,])|"
                       r"(us|canadian|australian|new zealand) dollars?\b)", re.I)
DOLLAR_NAMES = {"US": "USD", "CANADIAN": "CAD", "AUSTRALIAN": "AUD", "NEW ZEALAND": "NZD"}


def stated_dollars(text):
    """Which country's dollars the text ties to a price."""
    found = {first or second for first, second in DOLLAR_PREFIX.findall(text.upper())} | set(DOLLAR_SUFFIX.findall(text.upper()))
    return found | {code or DOLLAR_NAMES[name] for code, name in PRICED_IN.findall(text.upper())}
RUB_PRICE = re.compile(r"(?<![\d.,])(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:,(\d{1,2}))?\s*(?:₽|RUB\b|руб\.)", re.I)
DOLLAR_PRICE = re.compile(r"(?<![\w$])\$\s*(\d[\d,]*(?:\.\d{1,2})?)(?![\d.])")
MARKET_MARKERS = {"USD": r"\b(?:US\s*\$|USD\b\s*\$?)", "CAD": r"\b(?:CA\s*\$|CAD\b\s*\$?|CDN\s*\$|C\$)",
                  "GBP": r"(?:£|\bGBP\b)", "EUR": r"(?:€|\bEUR\b)", "AUD": r"\b(?:AUD\b\s*\$?|AU\s*\$)",
                  "BRL": r"\b(?:BRL\b|R\$)", "JPY": r"(?:\bJPY\b|円)", "KRW": r"(?:₩|\bKRW\b)", "VND": r"(?:₫|\bVND\b)"}

def minor_digits(currency):
    """Keep in step with the dashboard's Intl currency formatting."""
    if currency in {"JPY", "KRW", "VND", "CLP", "ISK"}:
        return 0
    return 3 if currency in {"KWD", "BHD", "OMR", "JOD"} else 2


def minor_factor(currency):
    return 10 ** minor_digits(currency)


def minor_units(value, currency="INR"):
    try:
        amount = Decimal(str(value)) * minor_factor(currency)
        if amount.is_finite() and 0 < amount <= 1_000_000_000 and amount == amount.to_integral_value():
            return int(amount)
    except (InvalidOperation, ValueError):
        pass
    return None


def visible_market_prices(text, currency, bare_dollars=False):
    if currency == "INR":
        return {minor_units(x.replace(",", "")) for x in re.findall(
            r"(?:₹|\brs\.?|\binr)\s*([\d,]+(?:\.\d{1,2})?)(?![\d.])", text, re.I)} - {None}
    if currency == "RUB":
        return {minor_units(re.sub(r"\s", "", whole) + ("." + cents if cents else ""))
                for whole, cents in RUB_PRICE.findall(text)} - {None}
    if bare_dollars:
        return {minor_units(amount.replace(",", "")) for amount in DOLLAR_PRICE.findall(text)} - {None}
    if not re.fullmatch(r"[A-Z]{3}", currency):
        return set()
    marker = MARKET_MARKERS.get(currency, rf"\b{currency}\b")
    digits = minor_digits(currency)
    number = r"(\d+(?:[., \u00a0\u202f]\d{3})*(?:[.,]\d{1,3})?)(?!\d|[.,]\d)"
    amounts = re.findall(marker + r"\s*" + number, text, re.I) + re.findall(r"(?<![\d.,])" + number + r"\s*" + marker, text, re.I)
    values = []
    for amount in amounts:
        # Three digits after a lone separator in a three-decimal currency can be a fraction.
        cents = re.search(r"[.,](\d{1,3})$", amount)
        if cents and len(cents[1]) == 3 and (digits < 3 or cents[0][0] in amount[:cents.start()]):
            cents = None
        whole = amount[:cents.start()] if cents else amount
        values.append(minor_units(re.sub(r"[.,\s]", "", whole) + ("." + cents[1] if cents else ""), currency))
    return set(values) - {None}


def allows_bare_dollars(url, currency, text):
    """Whether a plain $ on this page means the market's own dollars: from the store's address, unless the page says
    otherwise."""
    prefixes = {"USD": {"US", "USD"}, "CAD": {"C", "CA", "CAD", "CDN"}}
    if currency not in prefixes:
        return False
    stated = stated_dollars(text)
    if not stated <= prefixes[currency]:
        return False
    parts = urlsplit(url)
    host = (parts.hostname or "").removeprefix("www.")
    if host in DOLLAR_HOSTS[currency]:
        return True
    region = host.rsplit(".", 1)[0].split(".")[0] if host.count(".") > 1 else ""  # ca.store.com
    locale = "/".join(parts.path.split("/")[:3])  # store.com/ca/en, store.com/en-ca
    if currency == "CAD":
        return host.endswith(".ca") or bool(CANADA.fullmatch(region) or CANADA.search(locale)) or bool(stated)
    return host.endswith((".com", ".us")) and not ELSEWHERE.fullmatch(region) and not ELSEWHERE.search(locale)


CONDITIONAL = re.compile(r"\b(?:emi|installments?|instalments?|monthly|per month|exchange|trade[- ]?in|coupon|cashback|"
                         r"bank offer|with (?:card|offers?)|mrp|list price|shipping|delivery charge|starting at|save)\b|/mo\b", re.I)


def condition_of(value):
    label = str(value or "").split("/")[-1].casefold()
    return {"newcondition": "new", "usedcondition": "used", "refurbishedcondition": "refurbished",
            "damagedcondition": "used"}.get(label)


def amount_in(amount, text, currency, url):
    if not amount:
        return False
    return (amount in visible_market_prices(text, currency) or
            (allows_bare_dollars(url, currency, text) and amount in visible_market_prices(text, currency, True)))


def select_price(evidence, named, row, currency, url):
    """Return amount, matching offers, uncertainty and rejection reason."""
    offers = evidence["ld_offers"]
    meta = evidence["sent"]["meta"]
    requested = minor_units(row.get("price_inr"), currency)
    bad = (None, [], False, f"No confirmed {currency} price in the product listing")
    if not requested:
        return bad
    stated = [o for o in offers if o["currency"] == currency]
    if offers and not stated and any(o["currency"] for o in offers):
        return bad
    if not stated and meta.get("product:price:currency", currency).upper() != currency:
        return bad
    # Prices are matched line by line, so a page that names another country's dollars elsewhere is caught here.
    if (currency in DOLLAR_HOSTS and not stated and meta.get("product:price:currency", "").upper() != currency
            and requested not in visible_market_prices(evidence["focus"], currency)
            and not allows_bare_dollars(url, currency, evidence["focus"])):
        return bad
    # Only discriminate by attributes that actually distinguish the offers.
    candidates = stated
    for value in (named or {}).values():
        matches = [o for o in candidates if contains(o["label"], value)]
        if matches:
            candidates = matches
        elif any(contains(o["label"], value) for o in stated):
            return bad
    if len(candidates) == 1 and named:
        # A conflicting SKU label overrides a generic page heading, even with only one price.
        attributes = extract(candidates[0]["label"])
        for field in ("storage", "size", "ram", "pack", "color", "edition"):
            wanted, actual = named.get(field), attributes.get(field)
            if wanted and actual and not contains(wanted, actual) and not contains(actual, wanted):
                return None, [], False, f"Different {field}: {actual}"
    amounts = {o["amount"] for o in candidates}
    if not offers and meta.get("product:price:currency", "").upper() == currency:
        meta_amount = minor_units(meta.get("product:price:amount"), currency)
        if meta_amount:
            amounts.add(meta_amount)
    quote = " ".join(str(row.get("price_text") or "").split()).casefold()
    lines = [" ".join(line.split()).casefold() for line in evidence["focus"].splitlines()]
    price_lines = [line for line in lines if amount_in(requested, line, currency, url)]
    if price_lines and all(CONDITIONAL.search(line) for line in price_lines) and (
            requested not in amounts or any(re.search(r"emi|installment|/mo|per month|exchange only", line, re.I) for line in price_lines)):
        return bad
    if len(amounts) == 1:
        amount = next(iter(amounts))
        # When another variant is selected on the page, never silently switch the visible offer.
        if amount != requested and not any(amount_in(amount, line, currency, url) for line in lines):
            return bad
    else:
        if amounts and requested not in amounts:
            return bad
        if not (quote and amount_in(requested, quote, currency, url) and
                any(quote in line and not CONDITIONAL.search(line) for line in price_lines)):
            return bad
        amount = requested
    chosen = [o for o in candidates if o["amount"] == amount]
    ambiguous = len({o["label"] for o in chosen}) > 1 or len({o["seller"] for o in chosen}) > 1
    return amount, chosen, ambiguous, None


def verified_shipping(row, evidence, price, currency, url, classified):
    text = " ".join(str(row.get("shipping_text") or "").split())
    if (classified or not text or len(text) > 120 or text.casefold() not in " ".join(evidence["focus"].split()).casefold()
            or not re.search(r"delivery|shipping|postage|versand|достав", text, re.I)):
        return None, None
    if re.search(r"member|prime|coupon|selected|first order|up to|starting", text, re.I):
        return None, None
    if re.search(r"\bfree\b", text, re.I):
        if not re.search(r"free (?:standard |express )?(?:delivery|shipping|postage)|(?:delivery|shipping|postage)\s*:?\s*free", text, re.I):
            return None, None
        limits = visible_market_prices(text, currency, allows_bare_dollars(url, currency, text))
        if re.search(r"\d", text) and (not limits or max(limits) > price or
                                     (max(limits) == price and re.search(r"above|over", text, re.I))):
            return None, None
        if row.get("shipping_inr") == 0:
            return text, 0
        return None, None
    charge = minor_units(row.get("shipping_inr"), currency)
    if amount_in(charge, text, currency, url) and not re.search(r"orders? (above|over)|minimum", text, re.I):
        return text, charge
    return None, None


def direct_row(evidence, target, currency, mode):
    """Fast path only for an unambiguous, title-identical structured listing."""
    offers = evidence["ld_offers"]
    if mode != "exact" or len(offers) != 1 or not target or normalize(target) != normalize(evidence["title"]):
        return None
    offer = offers[0]
    if (offer["currency"] != currency or not offer["condition"] or not offer["stock"]
            or evidence["sent"]["delivery_lines"] or (evidence["heading"] and
            normalize(evidence["heading"]) != normalize(target))):
        return None
    return {"is_listing": True, "same_model": True, "condition": offer["condition"],
            "stock": offer["stock"], "price_inr": Decimal(offer["amount"]) / minor_factor(currency)}
