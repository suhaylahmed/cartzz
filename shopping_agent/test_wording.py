"""Each tab asks a different question, and a bad plan never turns into a search for a whole marketing title."""
import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx

from . import wording
from .live_prices import (GeminiAccessError, LiveRun, listing_links, OpenAIPriceProvider, PLANS, Stop, clean_plan, page_evidence,
                          public_message, reset_caches, usable_plan, verified_offer)
from .products import accessory_words, contains, profile
from .test_live_prices import FakePage, URL, row

ECHO = ("Amazon Echo Dot (5th gen), Vibrant sounding Alexa speaker, Great for bedrooms, dining rooms and offices, "
        "Designed for Alexa+, Charcoal")
ECHO_ITEM = {"store": "amazon-ca", "name": ECHO, "variant": "Colour Name: Charcoal Configuration: Device only", "quantity": 1,
             "pricePaise": 4499}
ECHO_PLAN = {"brand": "Amazon", "model": "Echo Dot 5th Gen", "kind": "model", "product_type": "smart speaker", "color": "Charcoal",
             "exact_query": "Amazon Echo Dot 5th Gen Charcoal", "similar_query": "Amazon Echo Dot", "used_query": "Amazon Echo Dot 5th Gen"}

# title, then the query each tab should use when the AI gives no plan
TITLES = [
    (ECHO + " Colour Name: Charcoal Configuration: Device only",
     "Amazon Echo Dot 5th gen Charcoal", "smart speaker", "Amazon Echo Dot 5th gen"),
    ("Apple iPhone 16 (Black, 128 GB)", "Apple iPhone 16 Black 128 GB", "smartphone", "Apple iPhone 16 128 GB"),
    ("Apple iPhone 13 (Midnight, 128 GB)", "Apple iPhone 13 Midnight 128 GB", "smartphone", "Apple iPhone 13 128 GB"),
    ("Libas Women Floral Printed Straight Cotton Kurta Blue, M",
     "Libas Women Floral Printed Straight Cotton Kurta Blue", "women's straight cotton kurta", "Libas Women Floral Printed Straight Cotton Kurta"),
    ("COSORI Air Fryer 5 Qt, 9-in-1 Compact Airfryer with Nonstick Basket", "COSORI Air Fryer 5 Qt", "air fryer", "COSORI Air Fryer 5 Qt"),
    ("Prestige Iris 750 Watt Mixer Grinder with 3 Stainless Steel Jars", "Prestige Iris 750 Watt Mixer Grinder", "mixer grinder",
     "Prestige Iris 750 Watt Mixer Grinder"),
]


class TabWordingTests(unittest.TestCase):
    def test_titles_become_short_queries_that_fit_each_tab(self):
        for title, exact, similar, used in TITLES:
            plan = wording.title_plan(title)
            self.assertEqual((plan["exact_query"], plan["similar_query"], plan["used_query"]), (exact, similar, used))

    def test_a_plan_is_kept_when_only_brackets_or_generation_style_differ(self):
        for model in ("Echo Dot (5th gen)", "Echo Dot 5th Gen", "Echo Dot 5th Generation", "Echo Dot Gen 5"):
            self.assertTrue(usable_plan({"brand": "Amazon", "model": model}, ECHO), model)
            self.assertEqual(clean_plan(ECHO_PLAN | {"model": model}, ECHO)["model"], model)
        self.assertFalse(usable_plan({"brand": "Amazon", "model": "Echo Dot (4th gen)"}, ECHO))
        self.assertFalse(usable_plan({"brand": "Amazon", "model": "Echo Show"}, ECHO))

    def test_similar_never_searches_for_the_carts_own_brand_or_model(self):
        for query, expected in (("Amazon Echo Dot", "smart speaker"), ("Echo Dot 5th gen speaker", "smart speaker"), ("", "smart speaker"),
                                ("bluetooth headphones", "smart speaker"), ("smart speaker with voice assistant", "smart speaker with voice assistant")):
            self.assertEqual(clean_plan(ECHO_PLAN | {"similar_query": query}, ECHO)["similar_query"], expected, query)

    def test_a_page_states_the_item_only_with_its_options(self):
        title = ECHO + " Colour Name: Charcoal Configuration: Device only"
        self.assertTrue(wording.states_item("Echo Dot by Amazon (5th Generation) smart speaker, Charcoal", title))
        self.assertFalse(wording.states_item("Amazon Echo Dot (5th gen) Glacier White", title))
        self.assertFalse(wording.states_item("Amazon Echo Show 5 Charcoal", title))

    def test_what_the_ai_got_right_survives_a_repair(self):
        plan = wording.repair({"brand": "Google", "model": "Nest Mini", "product_type": "smart speaker"}, ECHO)
        self.assertEqual((plan["brand"], plan["model"], plan["similar_query"]), ("", "", "smart speaker"))
        self.assertEqual(plan["exact_query"], "Amazon Echo Dot 5th gen Charcoal")

    def test_each_tab_asks_the_web_a_different_question(self):
        for currency, market in (("CAD", "Canada"), ("INR", "India")):
            ask = lambda mode, query, **more: " ".join(wording.search_prompts(mode, market, currency, query, **more))
            exact, used = ask("exact", "Amazon Echo Dot 5th gen", number="B09B8V1LZ3"), ask("used", "Amazon Echo Dot 5th gen")
            similar = ask("similar", "smart speaker", item="Echo Dot", kind="smart speaker", budget=4499)
            self.assertIn("Only this exact product", exact)
            self.assertIn("B09B8V1LZ3", exact)
            self.assertIn("alternatives", similar)
            self.assertIn("don't return that item itself", similar)
            self.assertIn(f"{currency} 44.99", similar)
            self.assertIn("refurbished Amazon Echo Dot", used)
            self.assertIn("used Amazon Echo Dot", used)
            self.assertEqual(len({exact, similar, used}), 3)
            for text in (exact, similar, used):
                self.assertIn(market, text)
                self.assertIn(currency, text)


class TabSearchTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        reset_caches()

    async def plan(self, mode, answer):
        run = LiveRun(ECHO_ITEM, mode)
        return await run.plan_queries(SimpleNamespace(plan=AsyncMock(**answer))), run

    async def test_every_tab_gets_its_own_query_with_or_without_the_ai(self):
        for answer in ({"return_value": ECHO_PLAN}, {"return_value": {"brand": "", "model": "??"}}, {"side_effect": Stop("slow")}):
            found = {}
            for mode in ("exact", "similar", "used"):
                reset_caches()
                planned, run = await self.plan(mode, answer)
                found[mode] = planned["query"].casefold()
                self.assertEqual((run.product_type, run.type_words), ("smart speaker", ["smart", "speaker"]))
                self.assertEqual(run.own[:1], ("Amazon",) if mode == "similar" else ())
            self.assertEqual(found, {"exact": "amazon echo dot 5th gen charcoal", "similar": "smart speaker", "used": "amazon echo dot 5th gen"})

    async def test_running_out_of_ai_credits_is_never_reported_as_no_results(self):
        self.assertIn("out of credits", public_message("The OpenAI account has no credits left. Add credits in OpenAI billing."))
        for kind, error in (("insufficient_quota", GeminiAccessError), ("rate_limit_exceeded", Stop)):
            calls = []

            def answer(_):
                calls.append(1)
                return httpx.Response(429, json={"error": {"type": kind}}, headers={"Retry-After": "0"})

            async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as client:
                with self.assertRaises(error) as caught:
                    await OpenAIPriceProvider(client).respond({"input": "x"}, 20)
            self.assertEqual(isinstance(caught.exception, GeminiAccessError), kind == "insufficient_quota")
            self.assertEqual(len(calls), 1 if kind == "insufficient_quota" else 2)  # Only a burst limit is worth a retry.

    async def test_a_search_that_never_ran_is_not_reported_as_no_results(self):
        run = LiveRun(ECHO_ITEM, "used")
        offline = SimpleNamespace(find_listings=AsyncMock(side_effect=Stop("Search unavailable")))
        with patch.object(run, "store_searches", return_value=["https://shop.example/search?q=x"]):
            await run.discover(offline, None, {"query": "Amazon Echo Dot 5th gen"})
        run.finish()
        self.assertEqual(run.log[-1]["type"], "error")

    async def test_pages_the_ai_never_read_end_in_an_error(self):
        for missed, kind in ((20, "error"), (2, "done")):
            run = LiveRun(ECHO_ITEM, "similar")
            run.outage, run.checked, run.missed = Stop("The account has no credits left."), 26, missed
            run.finish()
            self.assertEqual(run.log[-1]["type"], kind)


class NoPlanTests(unittest.TestCase):
    def test_exact_still_checks_colour_and_size_without_the_ai_plan(self):
        for title, colour, size in (
                ("Stanley Quencher H2.0 FlowState Tumbler with Lid and Straw, 40 oz, Rose Quartz", "Rose Quartz", "40 oz"),
                (ECHO + " Colour Name: Charcoal Configuration: Device only", "Charcoal", None)):
            required = profile(title, clean_plan(wording.repair({}, title), title), "exact")["required"]
            self.assertEqual((required.get("color"), required.get("size")), (colour, size))
        target = "Stanley Quencher H2.0 FlowState Tumbler with Lid and Straw, 40 oz, Rose Quartz"
        intent = profile(target, clean_plan(wording.repair({}, target), target), "exact")
        for end, conflicts, expected in (("40 oz, Rose Quartz", [], "confirmed"), ("40 oz, Citron", ["color"], None), ("40 oz", [], "needs_confirmation"),
                                         ("30 oz, Rose Quartz", ["size"], None)):
            title = "Stanley Quencher H2.0 FlowState Tumbler " + end
            evidence = page_evidence(FakePage(f"<h1>{title}</h1><p>₹4,499</p><button>Add to cart</button>"), URL, {"name": title})
            found = row(price_inr=4499, title=title, page_product_type="tumbler", condition="new", variant_conflict=bool(conflicts), conflicts=conflicts)
            offer, _ = verified_offer(found, evidence, URL, "http", "", "exact", intent["required"], "tumbler", target, product=intent)
            self.assertEqual(offer and offer["match"], expected, end)


class ReadingWindowTests(unittest.TestCase):
    def page(self, after):
        menu = "".join(f"<p>Menu entry {n} for shoppers</p>" for n in range(90))
        return page_evidence(FakePage(f"{menu}<h1>{ECHO}</h1>{after}"), URL, {"name": ECHO})

    def test_a_sentence_about_similar_products_does_not_hide_the_price(self):
        for sentence in ("Carbon emissions from the lifecycle of this product were reduced compared to similar products or previous models.",
                         "Lasts longer than similar products", "Priced below other similar products"):
            evidence = self.page(f"<p>{sentence}</p><p>₹4,499</p><button>Add to cart</button>")
            self.assertTrue(evidence["has_price"], sentence)
            self.assertIn("4,499", evidence["focus"])

    def test_strips_of_other_items_are_still_left_out(self):
        for heading in ("Similar products", "Customers also bought these items", "You might also like", "Products frequently bought together",
                        "Sponsored products related to this item", "Similar products Other Speaker ₹999 Another Speaker ₹1,299 and many more to see here"):
            focus = self.page(f"<p>₹4,499</p><h2>{heading}</h2><p>Other speaker ₹999</p>")["focus"]
            self.assertIn("4,499", focus)
            self.assertNotIn("999", focus.replace("4,499", ""), heading)

    def test_reading_starts_at_the_pages_own_title(self):
        filler = "<p>amazon echo dot 5th gen vibrant sounding alexa speaker</p>" + "<p>Unrelated text about delivery areas</p>" * 700
        evidence = page_evidence(FakePage(filler + "<h1>Google Nest Mini Smart Speaker</h1><p>₹4,499</p>"), URL, {"name": ECHO})
        self.assertTrue(evidence["has_price"])


class ResultsPageTests(unittest.TestCase):
    BASE = "https://shop.example/search?q=smart+speaker"

    def names(self, html, own=("Amazon", "Echo Dot"), **more):
        found = listing_links(FakePage(html), self.BASE, ["smart", "speaker"], False, any_word=True, budget=4499, own=own, **more)
        return [url.split("/")[4] for url in found]

    def test_similar_opens_other_brands_first_and_the_carts_item_last(self):
        html = "".join(f'<a href="/p/{slug}/{n}12345678">{label}</a>' for n, (slug, label) in ((len(slug), (slug, label)) for slug, label in [
            ("echo-dot", "Amazon Echo Dot Smart Speaker $44.99"), ("echo-dot", "Smart Speaker $44.99"), ("echo-show", "Amazon Echo Show Smart Speaker Display $99"),
            ("nest", "Google Nest Mini Smart Speaker $49"), ("sonos", "Sonos Era Speaker $299")]))
        self.assertEqual(self.names(html), ["nest", "sonos", "echo-show", "echo-dot"])

    def test_a_price_in_its_own_link_still_puts_cheaper_items_first(self):
        html = "".join(f'<a href="/p/{slug}/{len(slug)}12345678">{slug.title()} Smart Speaker</a><a href="/p/{slug}/{len(slug)}12345678">${price}</a>'
                       for slug, price in (("denon", 290), ("edifier", 60), ("jbl", 39), ("sonos", 239)))
        self.assertEqual(self.names(html)[:2], ["jbl", "edifier"])

    def test_products_kept_in_page_data_are_found(self):
        html = ('<script>{"items":[{"canonicalUrl":"/p/google-nest-smart-speaker/11112222"},{"canonicalUrl":"\\/p\\/jbl-speaker\\/33334444"},'
                '{"url":"/p/garden-hose/55556666"},{"url":"https://other.example/p/smart-speaker/77778888"}]}</script>')
        self.assertEqual(self.names(html), ["google-nest-smart-speaker", "jbl-speaker"])


class NamedProductTests(unittest.TestCase):
    def check(self, mode, title, reader_kind="smart speaker", **changes):
        target = ECHO + " Colour Name: Charcoal Configuration: Device only"
        intent = profile(target, clean_plan(ECHO_PLAN, target), mode)
        evidence = page_evidence(FakePage(f"<h1>{title}</h1><p>₹4,499</p><button>Add to cart</button>"), URL, {"name": title})
        found = row(price_inr=4499, title=title, page_product_type=reader_kind, condition="new") | changes
        return verified_offer(found, evidence, URL, "http", "", mode, intent["required"] | intent["preferred"], "smart speaker", target, product=intent)

    def test_similar_shows_other_brands_and_not_accessories(self):
        for title in ("Google Nest Mini (2nd Gen) Smart Speaker, Chalk", "Apple HomePod mini Smart Speaker"):
            offer, reason = self.check("similar", title, same_model=False)
            self.assertEqual(offer and offer["match"], "confirmed", (title, reason, offer and offer["missing"]))
        self.assertIsNone(self.check("similar", "Wall Mount Holder for Echo Dot 5th Gen", "speaker mount", same_model=False, same_type=False)[0])

    def test_a_mount_is_an_accessory_only_when_it_is_the_product(self):
        for title, found in (("40 oz Insulated Tumbler, Cup Holder Friendly", set()), ("Soundbar 2.1, Wall Mountable, Wall Mount Included", set()),
                             ("Smart Speaker with Wall Mount", set()), ("Wall Mount for Echo Dot", {"mount"}), ("Outlet Holder Stand for Echo Dot 5th Gen", {"holder", "stand"})):
            self.assertEqual(accessory_words(title), found, title)

    def test_exact_accepts_other_ways_to_write_the_generation_but_not_another_one(self):
        offer, reason = self.check("exact", "Amazon Echo Dot Smart Speaker (5th Generation) - Charcoal")
        self.assertEqual(offer and offer["match"], "confirmed", reason or offer["missing"])
        self.assertEqual(self.check("exact", "Amazon Echo Dot (4th Gen) - Charcoal")[1], "Different generation")
        kids, _ = self.check("exact", "Amazon Echo Dot Kids (5th Gen) - Charcoal")
        self.assertEqual((kids["match"], kids["missing"]), ("needs_confirmation", ["edition"]))
        self.assertTrue(contains("AirPods Pro (2nd generation)", "AirPods Pro Gen 2"))


if __name__ == "__main__":
    unittest.main()
