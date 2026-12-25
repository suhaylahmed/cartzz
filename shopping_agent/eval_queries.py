"""Check the search wording the configured provider plans for a set of real-world cart titles.

Run from the project folder:  .venv\\Scripts\\python.exe -X utf8 -m shopping_agent.eval_queries
It calls the provider once per title (about 12 calls) and prints each plan with what passed or failed. Edit
PLAN_INSTRUCTIONS / PLAN_EXAMPLES in live_prices.py and re-run this to see whether the wording improves.
"""

import asyncio
import os
import sys

import httpx
from dotenv import load_dotenv

from .live_prices import Gemini, OpenAIPriceProvider, Stop, clean_plan, identity_of, squash, usable_plan

# title, expected kind (or None when either is reasonable), words the similar query must contain
CASES = [
    ("WILD SHAPE Hybrid Edition Gym Duffel Bag", "generic", ["duffel"]),
    ("Skybags Brat 46 cms Casual Backpack (Blue)", None, ["backpack"]),
    ("Solimo Microfibre Reversible Comforter, Double (Grey and Blue)", "generic", ["comforter"]),
    ("HRX by Hrithik Roshan Men Olive Green Slim Fit Joggers", "generic", ["jogger"]),
    ("Nike Brasilia Training Duffel Bag (Medium, 41L)", None, []),
    ("Puma Men's Softride Pro Running Shoes, Black-White, 9 UK", None, []),
    ("Apple iPhone 16 (Black, 128 GB)", "model", ["smartphone"]),
    ("boAt Airdopes 141 Bluetooth TWS Earbuds with 42H Playtime (Bold Black)", "model", ["earbuds"]),
    ("Prestige Iris 750 Watt Mixer Grinder with 3 Stainless Steel Jars", None, []),
    ("Lakme 9 to 5 Primer + Matte Lip Color, Crimson Silk, 3.6g", "model", ["lip"]),
    ("Amazon Echo Dot (5th gen), Vibrant sounding Alexa speaker, Great for bedrooms, Designed for Alexa+, Charcoal", "model", ["speaker"]),
    ("Milton Thermosteel Flip Lid Flask, 1000 ml, Silver", None, ["flask"]),
    ("Urban Ladder Boston Solid Wood Coffee Table (Teak Finish)", None, ["coffee table"]),
]


def check(title, kind, must, plan):
    problems = []
    if kind and plan["kind"] != kind:
        problems.append(f"kind {plan['kind']} (expected {kind})")
    similar = squash(plan["similar_query"])
    for word in must:
        if squash(word) not in similar:
            problems.append(f"similar query misses '{word}'")
    if squash(plan["brand"]) in similar or plan["model"] and squash(plan["model"]) in similar:
        problems.append("similar query names the cart's own brand or model")
    if not plan["exact_query"] or squash(plan["brand"]) not in squash(plan["exact_query"]):
        problems.append("exact query misses the brand")
    parts = identity_of(plan).split(" · ")
    if len(parts) != len({squash(part) for part in parts}):
        problems.append("identity repeats a value")
    return problems


async def main():
    load_dotenv(".env.agent")
    load_dotenv()
    failures = 0
    async with httpx.AsyncClient() as client:
        provider = OpenAIPriceProvider(client) if os.getenv("CARTFOLIO_AI_PROVIDER") == "openai" else Gemini(client)
        for title, kind, must in CASES:
            try:
                raw = await provider.plan(title)
            except Stop as error:
                print(f"ERROR  {title}\n       {error}\n")
                failures += 1
                continue
            if not usable_plan(raw, title):
                print(f"FAIL   {title}\n       plan unusable (brand/model not from the title): {raw}\n")
                failures += 1
                continue
            plan = clean_plan(raw, title)
            problems = check(title, kind, must, plan)
            failures += bool(problems)
            print(f"{'FAIL' if problems else 'ok'}     {title}\n       kind={plan['kind']}  type={plan['product_type']!r}"
                  f"  identity={identity_of(plan)!r}\n       exact={plan['exact_query']!r}\n"
                  f"       similar={plan['similar_query']!r}\n       used={plan['used_query']!r}")
            for problem in problems:
                print(f"       - {problem}")
            print()
            await asyncio.sleep(1)  # Stay under low per-minute rate limits.
    print(f"{len(CASES) - failures}/{len(CASES)} titles passed")
    return failures


if __name__ == "__main__":
    sys.exit(1 if asyncio.run(main()) else 0)
