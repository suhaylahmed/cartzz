import json
import os
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx

from .live_prices import LiveRun, reset_caches, store_permissions, today_ist, verified_offer
from .test_live_prices import FakePage, ITEM, row

GRANTED = {"approved": True, "granted_on": "2026-11-01", "evidence": "Email from the partnerships team, 1 Nov 2026"}
PRODUCT = "https://permitted.example/product/acme-phone-x/"
PRODUCT_PAGE = "<h1>Acme Phone X 5G (Navy, 256 GB)</h1><p>₹77,999</p>"
DENY_ALL = httpx.MockTransport(lambda _: httpx.Response(200, text="User-agent: *\nDisallow: /"))


class StorePermissionTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        reset_caches()
        self.folder = tempfile.TemporaryDirectory()
        self.path = Path(self.folder.name) / "permissions.json"
        self.env = patch.dict("os.environ", {"CARTFOLIO_STORE_PERMISSIONS_FILE": str(self.path)})
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.folder.cleanup()

    def grant(self, entries):
        self.path.write_text(json.dumps(entries), encoding="utf-8")
        # Make every write visible to the change check, even within the file system's timestamp resolution.
        stamp = getattr(self, "stamp", 1_700_000_000_000_000_000) + 1_000_000_000
        self.stamp = stamp
        os.utime(self.path, ns=(stamp, stamp))

    def test_only_complete_approved_entries_count(self):
        tomorrow = (today_ist() + timedelta(days=1)).isoformat()
        self.grant({
            "www.Permitted.example": GRANTED | {"search_url": "https://www.permitted.example/search?q={query}"},
            "unapproved.example": GRANTED | {"approved": False},
            "noevidence.example": {"approved": True, "granted_on": "2026-11-01"},
            "future.example": GRANTED | {"granted_on": tomorrow},
            "baddate.example": GRANTED | {"granted_on": "soon"},
            "elsewhere.example": GRANTED | {"search_url": "https://other.example/search?q={query}"},
            "noquery.example": GRANTED | {"search_url": "https://noquery.example/search"},
            "badcategories.example": GRANTED | {"categories": "phones"},
            "127.0.0.1": GRANTED,
        })
        self.assertEqual(set(store_permissions()), {"permitted.example"})
        self.grant({"permitted.example": GRANTED | {"approved": False}})
        self.assertEqual(store_permissions(), {})  # A changed file is read again.

    async def test_a_permitted_store_is_read_without_robots_txt_and_with_an_honest_user_agent(self):
        self.grant({"permitted.example": GRANTED})
        unlisted = "https://unlisted.example/product/acme-phone-x/"
        with patch("shopping_agent.live_prices.public_host", new=AsyncMock(return_value=True)), \
                patch("scrapling.fetchers.AsyncFetcher.get",
                      new=AsyncMock(side_effect=lambda url, **_: FakePage(PRODUCT_PAGE, url=url))) as fetch:
            async with httpx.AsyncClient(transport=DENY_ALL) as client:
                run = LiveRun(ITEM)
                await run.read(PRODUCT, client, "s1")
                await run.read(unlisted, client, "s2")
        self.assertEqual([call.args[0] for call in fetch.await_args_list], [PRODUCT])
        self.assertEqual(fetch.call_args.kwargs["headers"]["User-Agent"], "Cartfolio/1.0")
        self.assertNotIn("impersonate", fetch.call_args.kwargs)
        url, evidence, via, _ = run.extract_queue.get_nowait()
        offer, reason = verified_offer(row(), evidence, url, via, "")
        self.assertIsNotNone(offer, reason)
        self.assertTrue(run.extract_queue.empty())
        events = [run.events.get_nowait() for _ in range(run.events.qsize())]
        skipped = [event for event in events if event.get("url") == unlisted]
        self.assertEqual(skipped[-1]["status"], "skipped")

    async def test_permitted_store_search_pages_join_the_search_for_matching_products(self):
        self.grant({
            "permitted.example": GRANTED | {"search_url": "https://www.permitted.example/search?q={query}",
                                            "categories": ["phone", "laptop"]},
            "furniture.example": GRANTED | {"search_url": "https://furniture.example/find/{query}",
                                            "categories": ["sofa"]},
        })
        listing = "https://seller.example/products/acme"
        provider = SimpleNamespace(find_listings=AsyncMock(return_value=([], [(listing, "Seller")], None)))
        plan = {"query": "Acme Phone X 256 GB", "title": "Acme Phone X 5G Navy, 256 GB", "product_type": "smartphone"}
        found = await LiveRun(ITEM).discover(provider, None, plan)
        self.assertEqual(found, ["https://www.permitted.example/search?q=Acme+Phone+X+256+GB", listing])
        # Without a web search, a permitted store's search page still gives the check somewhere to look.
        provider.find_listings = AsyncMock(side_effect=Exception("Search unavailable"))
        found = await LiveRun(ITEM).discover(provider, None, plan)
        self.assertEqual(found, ["https://www.permitted.example/search?q=Acme+Phone+X+256+GB"])

    async def test_a_store_search_page_opens_the_matching_listings_on_it(self):
        self.grant({"permitted.example": GRANTED | {"search_url": "https://permitted.example/search?q={query}"}})
        search = "https://permitted.example/search?q=Acme+Phone+X"
        results = (f'<h1>Search results</h1><a href="{PRODUCT}">Acme Phone X 5G (Navy, 256 GB)</a><span>₹77,999</span>'
                   '<a href="/product/other-phone/">Other Phone 12</a>')

        async def storefront(url, **_):
            return FakePage(results if url == search else PRODUCT_PAGE, url=url)

        with patch("shopping_agent.live_prices.public_host", new=AsyncMock(return_value=True)), \
                patch("scrapling.fetchers.AsyncFetcher.get", side_effect=storefront):
            async with httpx.AsyncClient(transport=DENY_ALL) as client:
                run = LiveRun(ITEM)
                run.model_words = ["acme", "phone", "x"]
                run.spawn(search, client)
                while pending := [task for task in run.tasks if not task.done()]:
                    for task in pending:
                        await task
        self.assertEqual(run.extract_queue.get_nowait()[0], PRODUCT)
        self.assertTrue(run.extract_queue.empty())

    async def test_permission_does_not_extend_to_solving_a_challenge(self):
        self.grant({"permitted.example": GRANTED})

        class Challenge(FakePage):
            status = 403

        with patch("shopping_agent.live_prices.public_host", new=AsyncMock(return_value=True)), \
                patch("scrapling.fetchers.AsyncFetcher.get",
                      new=AsyncMock(return_value=Challenge("<h1>Access denied</h1>", url=PRODUCT))):
            run = LiveRun(ITEM)
            await run.read(PRODUCT, None, "s1")
        event = run.events.get_nowait()
        self.assertEqual(event["status"], "blocked")
        self.assertIn("allowlist the Cartfolio/1.0 user agent", event["detail"])
        self.assertIsNone(run.browser)  # No browser was started to get past it.
        self.assertTrue(run.extract_queue.empty())


if __name__ == "__main__":
    unittest.main()
