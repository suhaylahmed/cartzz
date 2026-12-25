"""Offline comparison benchmark. Fixtures deliberately include plausible but wrong model output."""
from collections import Counter
import json
from scrapling.parser import Selector

from .live_prices import page_evidence, verified_offer

# Cart identity, same-purpose substitute, category, selected attribute, alternative value
PRODUCTS = [
    ("Acme Phone X", "Orbit Phone X2", "phone", "storage", "256 GB", "128 GB"),
    ("Summit Pro Running Shoes", "Swift Running Shoes", "running shoes", "size", "UK 9", "UK 8"),
    ("Stride Gym Duffel Bag", "Flex Gym Duffel Bag", "gym duffel bag", "size", "41 L", "12 L"),
    ("Elm Cotton T-Shirt", "West Cotton T-Shirt", "t-shirt", "size", "XL", "XS"),
    ("Dew Foundation", "Glow Foundation", "foundation", "pack", "30 ml", "15 ml"),
    ("Iris Lip Balm", "Vita Lip Balm", "lip balm", "pack", "8 ml", "4 ml"),
    ("North Wireless Keyboard", "West Wireless Keyboard", "keyboard", "edition", "ANSI", "ISO"),
    ("Arc Gaming Mouse", "Speed Gaming Mouse", "gaming mouse", "color", "Black", "White"),
    ("Plume Laptop A5", "Star Laptop B4", "laptop", "storage", "512 GB", "256 GB"),
    ("Forest Steel Flask", "Oak Steel Flask", "flask", "pack", "500 ml", "250 ml"),
    ("Rest Comforter", "Quilt Comforter", "comforter", "size", "Double", "Single"),
    ("Halo Table Lamp", "Leaf Table Lamp", "table lamp", "color", "Blue", "Red"),
]


def cases():
    for currency, marker in (("INR", "₹"), ("CAD", "CAD ")):
        for name, substitute, kind, key, value, other in PRODUCTS:
            for scenario, expected in (("exact", "confirmed"), ("alternative", "confirmed"),
                                       ("wrong currency", "reject"), ("accessory", "reject"),
                                       ("wrong variant", "reject"), ("missing attribute", "needs_confirmation"),
                                       ("same-price stock", "out_of_stock"), ("second-hand", "confirmed")):
                mode = {"alternative": "similar", "second-hand": "used"}.get(scenario, "exact")
                title = substitute if mode == "similar" else name
                if scenario == "accessory":
                    title = "Replacement cover for " + title
                if scenario != "missing attribute":
                    title += " " + (other if scenario == "wrong variant" else value)
                foreign = scenario == "wrong currency"
                price = ("USD " if foreign else marker) + "799.95"
                condition = "Used" if mode == "used" else "New"
                entry = {"@type": "Offer", "priceCurrency": "USD" if foreign else currency, "price": "799.95",
                         "name": title, "itemCondition": condition + "Condition", "availability": "InStock"}
                offers = [entry]
                if scenario == "same-price stock":
                    offers = [entry | {"availability": "OutOfStock"}, entry | {"name": name + " " + other}]
                data = {"@type": "Product", "name": title, "offers": offers}
                html = (f'<html><head><script type="application/ld+json">{json.dumps(data)}</script></head>'
                        f'<body><h1>{title}</h1><p>{price}</p><p>Condition: {condition}</p></body></html>')
                url = "https://shop.example/product/test"
                target = name + " " + value
                evidence = page_evidence(Selector(html), url, {"name": target, "currency": currency})
                row = {"is_listing": True, "same_model": mode != "similar", "same_type": True,
                       "page_product_type": kind, "stock": "in_stock", "condition": condition.lower(),
                       "price_inr": 799.95, "price_text": price}
                result, reason = verified_offer(row, evidence, url, "http", "", mode, {key: value},
                                                kind if mode == "similar" else False, target, currency)
                actual = "reject"
                if result:
                    actual = result.get("match", "confirmed")
                    if result["stock"] == "out_of_stock":
                        actual = "out_of_stock"
                    if result["pricePaise"] != 79995 or result["priceCurrency"] != currency:
                        actual = "wrong price"
                yield (currency, name, scenario), expected, actual, reason


if __name__ == "__main__":
    runs = list(cases())
    failed = Counter(key[-1] for key, expected, actual, _ in runs if actual != expected)
    print(f"{len(runs)-failed.total()}/{len(runs)} fixture decisions correct. Errors by scenario: {dict(failed)}")
    raise SystemExit(bool(failed))
