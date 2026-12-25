"""Run offline with the rest of the shopping-agent suite."""
import asyncio
import json
import unittest
from unittest.mock import patch

import httpx

from .benchmark import cases
from .live_prices import (LiveRun, OpenAIPriceProvider, live_price_events, page_evidence,
                          reset_caches, stock_of, verified_offer)
from .pricing import direct_row
from .products import assess, profile
from .test_live_prices import ITEM, URL, FakePage, page, row
from .test_quality import NAMED, ld, offer


class VerificationTests(unittest.TestCase):
    def test_benchmark(self):
        for key, expected, actual, reason in cases():
            with self.subTest(case=key):
                self.assertEqual(expected, actual, reason)

    def verify(self, body, markup="", changes=None, **options):
        evidence = page_evidence(page(body, markup), URL, ITEM)
        return verified_offer(row(**(changes or {})), evidence, URL, "http", "", named=NAMED, **options)[0]

    def test_non_listing_prices_never_become_primary(self):
        for extra in ("<p>EMI from ₹1,299 per month</p>", "<h2>Similar products</h2><p>₹1,299</p>",
                      "<p>₹1,299 with coupon</p>", "<p>Exchange bonus ₹1,299</p>"):
            with self.subTest(extra=extra):
                self.assertIsNone(self.verify("<p>₹77,999</p>" + extra, changes={"price_inr": 1299}))

    def test_decimal_and_variant_prices(self):
        markup = ld([offer("779.99", "Navy 256 GB")])
        corrected = self.verify("<p>₹779.99</p>", markup, {"price_inr": 779.01})
        self.assertEqual(corrected["pricePaise"], 77999)
        self.assertIsNone(self.verify("<p>₹77,999</p>", ld([offer(77999, "Navy 128 GB")])))
        cad = ld([offer(799, "Navy 128 GB", priceCurrency="CAD"), offer(899, "Navy 256 GB", priceCurrency="CAD")])
        result = self.verify("<p>CAD 899</p>", cad, {"price_inr": 799, "price_text": "CAD 799"}, currency="CAD")
        self.assertEqual(result["pricePaise"], 89900)

    def test_unknown_is_not_evidence(self):
        self.assertEqual(self.verify("<p>New Balance</p><p>₹77,999</p>")["condition"], "unknown")
        self.assertIsNone(self.verify("<p>Used for outdoor calls</p><p>₹77,999</p>",
                                      changes={"condition": "used"}, mode="used"))
        markup = ld([offer(77999, "Navy 128 GB", url=URL + "/navy-256-gb")])
        self.assertIsNone(self.verify("<p>₹77,999</p>", markup))
        result = self.verify("<p>₹77,999</p>")
        self.assertEqual((result["condition"], result["stock"], result["match"]),
                         ("unknown", "unknown", "needs_confirmation"))
        self.assertEqual(stock_of("PreOrder"), "preorder")
        self.assertEqual(stock_of("BackOrder"), "backorder")
        self.assertIsNone(stock_of("InStoreOnly"))

    def test_used_condition_and_warranty(self):
        result = self.verify("<p>Condition: Open box</p><p>₹77,999</p><p>6 month warranty</p>",
                             changes={"condition": "used"}, mode="used")
        self.assertEqual(result["condition"], "open_box")
        self.assertEqual(result["warranty"], "6 month warranty")
        self.assertIsNone(self.verify("<p>₹77,999</p><p>Can be used outdoors</p>",
                                      changes={"condition": "used"}, mode="used"))

    def test_merchant_evidence_scoped_to_seller(self):
        registry = {"shop.example": {"kind": "marketplace", "sellers": {"shop1": {
            "seller": "Shop One", "verification": "Platform verified seller", "evidence_url": "https://shop.example/about"}}}}
        for seller, expected in [("Shop One", "Platform verified seller"), ("Other", None)]:
            markup = ld([offer(77999, seller={"@id": "shop1", "name": seller})])
            self.assertEqual(self.verify("<p>₹77,999</p>", markup, merchants=registry)["verification"], expected)

    def test_fast_path_requires_a_single_exact_offer(self):
        markup = ld([offer(77999, availability="InStock", itemCondition="NewCondition")],
                    name="Acme Phone X 5G (Navy, 256 GB)")
        evidence = page_evidence(page("<p>₹77,999</p>", markup), URL, ITEM)
        self.assertIsNotNone(direct_row(evidence, "Acme Phone X 5G Navy 256 GB", "INR", "exact"))
        self.assertIsNone(direct_row(evidence, "Acme Phone X 5G Navy 128 GB", "INR", "exact"))

    def test_training_bags_include_gym_bags_and_exclude_rolling_luggage(self):
        target = "Nike Brasilia Training Duffel Bag 41 L"
        intent = profile(target, {}, "similar")
        for label, allowed in [("Puma Gym Duffel Bag 40 L", True), ("Wheeled Travel Duffel 40 L", False),
                               ("Puma Training Duffel 60 L", False)]:
            review, _ = assess(target, label, intent["required"] | intent["preferred"], "similar", intent, False)
            self.assertEqual(bool(review and not review["missing"]), allowed)

    def test_similar_respects_size_and_use(self):
        title = "Brand Running Shoes UK 9"
        intent = profile(title, {}, "similar")
        for other, allowed in [("New Running Shoes UK 8", False), ("New Walking Shoes UK 9", False),
                               ("New Running Shoes 9 UK", True)]:
            evidence = page_evidence(FakePage(f"<h1>{other}</h1><p>₹77,999</p>"), URL, {"name": title})
            result, _ = verified_offer(row(same_model=False), evidence, URL, "http", "", "similar",
                                       intent["required"], "running shoes", title)
            # Another stated size is listed as a maybe, never confirmed; another use isn't a substitute at all.
            self.assertEqual(bool(result) and "size" not in result["missing"], allowed)
            self.assertEqual(result is None, "Walking" in other)


class SearchTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        reset_caches()

    async def test_openai_market_and_sources(self):
        def answer(request):
            body = json.loads(request.content)
            self.assertEqual(body["tools"][0]["user_location"]["country"], "CA")
            return httpx.Response(200, json={"status": "completed", "output": [
                {"type": "web_search_call", "action": {"sources": [
                    {"url": URL}, {"url": "https://site.example/catalog.pdf"}, {"url": "https://other.example/blog/post"}]}}]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as client:
            provider = OpenAIPriceProvider(client)
            provider.currency = "CAD"
            run = LiveRun(ITEM | {"store": "amazon-ca"})
            self.assertEqual(await run.discover(provider, client, {"query": "Acme Phone X"}), [URL])

    async def test_two_readers_share_a_run(self):
        calls = []
        async def produce(run):
            calls.append(run.mode)
            run.emit({"type": "plan", "query": "test", "edited": False})
            await asyncio.sleep(0.01)
            run.emit(run.summary())
            run.emit(None)
        async def read():
            return [json.loads(line) async for line in live_price_events(ITEM, "similar")]
        with patch.object(LiveRun, "run", produce):
            left, right = await asyncio.gather(read(), read())
        self.assertEqual(left, right)
        self.assertEqual(calls, ["similar"])
        self.assertEqual(left[-1]["type"], "done")

    async def test_deadline_gives_partial_result(self):
        run = LiveRun(ITEM)
        run.deadline = 0
        async def stall(*args):
            await asyncio.sleep(10)
        with patch.object(run, "plan_queries", stall):
            await asyncio.wait_for(run.run(), 2)
        self.assertTrue(run.log[-1]["partial"])

    async def test_last_reader_cancels_pending_work(self):
        stopped = asyncio.Event()
        async def produce(run):
            try:
                run.emit({"type": "plan", "query": "test", "edited": False})
                await asyncio.sleep(10)
            finally:
                stopped.set()
        with patch.object(LiveRun, "run", produce):
            reader = live_price_events(ITEM)
            await anext(reader)
            await reader.aclose()
            self.assertTrue(stopped.is_set())
