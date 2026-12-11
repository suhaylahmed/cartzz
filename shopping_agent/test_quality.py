"""Listing accuracy (variant prices, stock, duplicates), quality signals, and searching more pages."""
import asyncio
import json
import unittest
from unittest.mock import AsyncMock, patch

import httpx

from .live_prices import LiveRun, clean_plan, page_evidence, reset_caches, verified_offer
from .test_live_prices import FakePage, ITEM, URL, page, row

NAMED = {"color": "Navy", "storage": "256 GB"}


def ld(offers, **product):
    data = {"@type": "Product", "name": "Acme Phone X 5G", "offers": offers, **product}
    return '<script type="application/ld+json">' + json.dumps(data) + "</script>"


def offer(price, name="", **extra):
    return {"@type": "Offer", "price": price, "priceCurrency": "INR", "name": name, **extra}


class ListingAccuracyTests(unittest.TestCase):
    def setUp(self):
        reset_caches()

    def test_a_multi_variant_page_gives_the_cart_variants_price(self):
        variants = ld([offer(69999, "Acme Phone X Navy 128 GB"), offer(77999, "Acme Phone X Navy 256 GB")])
        evidence = page_evidence(page("<p>₹77,999</p>", variants), URL, ITEM)
        # Gemini read the 128 GB price; the 256 GB offer's price, shown on the page, is used instead.
        result, reason = verified_offer(row(price_inr=69999), evidence, URL, "http", "", named=NAMED)
        self.assertIsNotNone(result, reason)
        self.assertEqual(result["pricePaise"], 7_799_900)

    def test_unnamed_variant_prices_need_the_price_the_page_shows(self):
        evidence = page_evidence(page("<p>₹77,999</p>", ld([offer(69999), offer(77999)])), URL, ITEM)
        self.assertIsNone(verified_offer(row(price_inr=69999), evidence, URL, "http", "", named=NAMED)[0])
        result, reason = verified_offer(row(price_inr=77999), evidence, URL, "http", "", named=NAMED)
        self.assertIsNotNone(result, reason)

    def test_stock_rating_and_seller_come_from_the_pages_product_data(self):
        data = ld([offer(77999, availability="https://schema.org/OutOfStock", seller={"name": "Acme Retail"})],
                  aggregateRating={"ratingValue": "4.3", "reviewCount": "1,234"})
        evidence = page_evidence(page("<p>₹77,999</p>", data), URL, ITEM)
        result, reason = verified_offer(row(stock="in_stock"), evidence, URL, "http", "", named=NAMED)
        self.assertIsNotNone(result, reason)
        self.assertEqual(result["stock"], "out_of_stock")
        self.assertEqual(result["rating"], {"value": 4.3, "count": 1234})
        self.assertEqual(result["seller"], "Acme Retail")
        ten_point = ld([offer(77999)], aggregateRating={"ratingValue": 8, "bestRating": 10, "ratingCount": 40})
        rated = page_evidence(page("<p>₹77,999</p>", ten_point), URL, ITEM)
        self.assertEqual(rated["rating"], {"value": 4.0, "count": 40})
        for bad in ({"ratingValue": 6}, {"ratingValue": 4.5, "reviewCount": 0}, "4.5 stars"):
            self.assertIsNone(page_evidence(page("<p>₹77,999</p>", ld([offer(77999)], aggregateRating=bad)),
                                            URL, ITEM)["rating"])

    def test_model_numbers_are_kept_only_as_written_in_the_title(self):
        base = {"brand": "Samsung", "model": "Galaxy S25", "kind": "model", "product_type": "smartphone",
                "exact_query": "Samsung Galaxy S25", "similar_query": "Samsung Galaxy S25"}
        title = "Samsung Galaxy S25 5G SM-S931B (Navy, 256 GB) 256GB"
        self.assertEqual(clean_plan(base | {"model_number": "SM-S931B"}, title)["model_number"], "SM-S931B")
        for invented in ("SM-S938B", "Galaxy", "256 GB", "5G", "256GB"):
            self.assertEqual(clean_plan(base | {"model_number": invented}, title)["model_number"], "", invented)


class SearchDepthTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        reset_caches()

    async def test_a_results_page_with_few_matches_opens_its_next_page(self):
        first = "https://shop.example/search?q=acme+phone+x"
        second = "https://shop.example/search?q=acme+phone+x&page=2"
        product = "https://shop.example/product/acme-phone-x-navy/"
        pages = {
            first: f'<h1>Search results</h1><a href="/product/other-tablet/">Other Tablet ₹9,999</a>'
                   f'<a href="{second}" rel="next">Next</a>',
            second: f'<h1>Search results</h1><a href="{product}">Acme Phone X 5G (Navy, 256 GB)</a><span>₹77,999</span>',
            product: "<h1>Acme Phone X 5G (Navy, 256 GB)</h1><p>₹77,999</p>",
        }
        opened = []

        async def storefront(url, **_):
            opened.append(url)
            return FakePage(pages[url], url=url)

        run = LiveRun(ITEM)
        run.model_words = ["acme", "phone", "x"]
        with patch("shopping_agent.live_prices.public_host", new=AsyncMock(return_value=True)), \
                patch.object(run, "allowed", new=AsyncMock(return_value=True)), \
                patch("scrapling.fetchers.AsyncFetcher.get", side_effect=storefront):
            run.spawn(first, None)
            while pending := [task for task in run.tasks if not task.done()]:
                await asyncio.gather(*pending)
        self.assertEqual(opened, [first, second, product])
        self.assertEqual(run.extract_queue.get_nowait()[0], product)

    async def test_one_listing_reached_through_two_urls_is_shown_once(self):
        run = LiveRun(ITEM)
        urls = [URL, URL + "?ref=related"]
        batch = [(url, page_evidence(page("<p>₹77,999</p>"), url, ITEM), "http", f"s{i}") for i, url in enumerate(urls)]
        provider = type("Provider", (), {"read_pages": AsyncMock(return_value={0: row(), 1: row(page=1)})})()
        await run.read_batch(provider, batch, "")
        events = [run.events.get_nowait() for _ in range(run.events.qsize())]
        self.assertEqual(len([event for event in events if event["type"] == "offer"]), 1)
        self.assertTrue(any(event.get("detail") == "Same listing as another page on this store" for event in events))

    async def test_few_confirmed_stores_search_again_with_the_model_number(self):
        item = ITEM | {"name": "Acme Phone X 5G AX-100"}
        plan = {"brand": "Acme", "model": "Phone X", "kind": "model", "product_type": "smartphone",
                "model_number": "AX-100", "color": "Navy", "storage": "256 GB",
                "exact_query": "Acme Phone X 256 GB Navy", "similar_query": "Acme Phone X", "used_query": "Acme Phone X"}
        prompts = []

        async def search(prompt):
            prompts.append(prompt)
            return ["acme"], [("https://seller.example/product/acme-phone-x/", "Seller")], None

        class Provider:
            def __init__(self, _):
                self.find_listings = search
                self.plan = AsyncMock(return_value=plan)
                self.read_pages = AsyncMock(return_value={0: row()})

        client = httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(404)))
        run = LiveRun(item)
        with patch("shopping_agent.live_prices.httpx.AsyncClient", return_value=client), \
                patch("shopping_agent.live_prices.Gemini", Provider), \
                patch.dict("os.environ", {"CARTFOLIO_AI_PROVIDER": "gemini"}), \
                patch("shopping_agent.live_prices.public_host", new=AsyncMock(return_value=True)), \
                patch("scrapling.fetchers.AsyncFetcher.get",
                      side_effect=lambda url, **_: FakePage("<h1>Acme Phone X 5G (Navy, 256 GB)</h1><p>₹77,999</p>",
                                                             url=url)):
            await run.run()
        self.assertTrue(any("Look beyond" in prompt for prompt in prompts))
        self.assertTrue(any(prompt.endswith("Search for: Acme Phone X AX-100") for prompt in prompts), prompts)
        self.assertEqual(len(prompts), 4)  # Two first searches, other sellers, then the model number.


if __name__ == "__main__":
    unittest.main()
