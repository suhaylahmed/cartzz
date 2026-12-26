"""Run real searches across very different products and report how many buyable options each one ends with.

    .venv/bin/python scripts/evaluate-live.py            # every case, two at a time (a few minutes, uses the AI key)
    .venv/bin/python scripts/evaluate-live.py kurta chair

Uses .env.agent. A case fails when it ends with fewer than two confirmed, in-stock listings.
"""
import asyncio
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", str(ROOT / ".venv" / "agent-browsers"))
from dotenv import load_dotenv  # noqa: E402

load_dotenv(ROOT / ".env.agent")
from shopping_agent.live_prices import live_price_events  # noqa: E402

CASES = {
    "echo": ("similar", {'store': 'amazon-ca', 'name': 'Amazon Echo Dot (5th gen), Vibrant sounding Alexa speaker, Great for bedrooms, dining rooms and offices, Designed for Alexa+, Charcoal', 'variant': 'Colour Name: Charcoal Configuration: Device only', 'quantity': 1, 'pricePaise': 4499}),
    "echo-exact": ("exact", {'store': 'amazon-ca', 'name': 'Amazon Echo Dot (5th gen), Vibrant sounding Alexa speaker, Great for bedrooms, dining rooms and offices, Designed for Alexa+, Charcoal', 'variant': 'Colour Name: Charcoal Configuration: Device only', 'quantity': 1, 'pricePaise': 4499}),
    "slippers": ("similar", {"store": "amazon-ca", "name": "Litfun Fuzzy Slippers for Women Memory Foam Indoor House Shoes | Warm Fluffy Lining, Faux Suede Upper, Cushioned Comfort, Machine Washable, Indoor and Outdoor, Gifts for Women", "variant": "Size: 7-7.5 Colour Name: Chestnut", "quantity": 1, "pricePaise": 3419}),
    "tumbler-exact": ("exact", {"store": "amazon-ca", "name": "Stanley Quencher H2.0 FlowState Stainless Steel Vacuum Insulated Tumbler with Lid and Straw, 40 oz, Rose Quartz", "variant": None, "quantity": 1, "pricePaise": 6000}),
    "tumbler": ("similar", {"store": "amazon-ca", "name": "Stanley Quencher H2.0 FlowState Stainless Steel Vacuum Insulated Tumbler with Lid and Straw, 40 oz, Rose Quartz", "variant": None, "quantity": 1, "pricePaise": 6000}),
    "kurta": ("similar", {"store": "myntra", "name": "Libas Women Floral Printed Straight Cotton Kurta", "variant": "Blue, M", "quantity": 1, "pricePaise": 89900}),
    "airfryer": ("similar", {"store": "amazon-us", "name": "COSORI Air Fryer 5 Qt, 9-in-1 Compact Airfryer with Nonstick Basket, Dishwasher Safe, Grey", "variant": None, "quantity": 1, "pricePaise": 9999}),
    "runners": ("similar", {"store": "amazon-uk", "name": "adidas Men's Runfalcon 5 Running Shoes, Core Black/Cloud White, 9 UK", "variant": None, "quantity": 1, "pricePaise": 4500}),
    "chair": ("similar", {"store": "amazon", "name": "Green Soul Jupiter Superb High Back Mesh Ergonomic Office Chair (Black)", "variant": None, "quantity": 1, "pricePaise": 1299000}),
    "foundation": ("exact", {"store": "nykaa", "name": "Maybelline New York Fit Me Matte + Poreless Liquid Foundation", "variant": "128 Warm Nude, 30 ml", "quantity": 1, "pricePaise": 59900}),
    "earbuds-us": ("similar", {"store": "amazon-us", "name": "Anker Soundcore P40i Wireless Earbuds, Adaptive Noise Cancelling, Bluetooth 5.3, Black", "variant": None, "quantity": 1, "pricePaise": 5999}),
    "monitor-ca": ("similar", {"store": "amazon-ca", "name": "Samsung 27 inch Odyssey G3 FHD 180Hz Gaming Monitor, 1ms, Black", "variant": None, "quantity": 1, "pricePaise": 22999}),
    "headphones-ca": ("exact", {"store": "web:bestbuy.ca", "priceCurrency": "CAD", "market": {"name": "Canada", "country": "CA"}, "url": "https://www.bestbuy.ca/en-ca/product/sony-wh-1000xm5-over-ear-noise-cancelling-bluetooth-headphones-black/16162187", "name": "Sony WH-1000XM5 Wireless Headphones", "variant": "Black", "quantity": 1, "pricePaise": 44999}),
    "headphones-in": ("exact", {"store": "amazon", "name": "Sony WH-CH520 Wireless On-Ear Bluetooth Headphones with Mic, Black", "variant": None, "quantity": 1, "pricePaise": 449000}),
    "mascara-us": ("similar", {"store": "amazon-us", "name": "Maybelline Lash Sensational Sky High Washable Mascara, Very Black", "variant": None, "quantity": 1, "pricePaise": 1099}),
    "iphone": ("used", {"store": "flipkart", "name": "Apple iPhone 13 (Midnight, 128 GB)", "variant": None, "quantity": 1, "pricePaise": 4599900}),
}


async def search(name, slots):
    mode, item = CASES[name]
    async with slots:
        offers, end = [], {}
        async for line in live_price_events(item, mode, None, True):
            event = json.loads(line)
            if event["type"] == "offer":
                offers.append(event["offer"])
            elif event["type"] in ("done", "error"):
                end = event
    good = [o for o in offers if o["match"] == "confirmed" and o["stock"] == "in_stock"]
    cheapest = min(good, key=lambda o: o["pricePaise"], default=None)
    print(f"{'ok  ' if len(good) > 1 else 'FAIL'} {name:14}{mode:8} {len(good):2} buyable of {len(offers):2} listed, "
          f"{len({o['host'] for o in good})} stores ({', '.join(sorted({o['host'] for o in good}))}), {end.get('durationMs', 0) / 1000:.0f}s"
          + (f" | {cheapest['pricePaise'] / 100:,.2f} {cheapest['title'][:60]}" if cheapest else f" | {end.get('message') or ''}"), flush=True)
    return len(good) > 1


async def main(names):
    slots = asyncio.Semaphore(2)
    results = await asyncio.gather(*(search(name, slots) for name in names))
    return 0 if all(results) else 1


if __name__ == "__main__":
    chosen = sys.argv[1:] or list(CASES)
    unknown = [name for name in chosen if name not in CASES]
    sys.exit(f"Unknown case: {', '.join(unknown)}. Choose from {', '.join(CASES)}" if unknown else asyncio.run(main(chosen)))
