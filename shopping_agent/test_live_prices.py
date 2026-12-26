import asyncio
import json
import unittest
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
from scrapling.parser import Selector

from .live_prices import (catalog_url, clean_plan, clean_url, Gemini, GeminiAccessError, identity_of, is_listed,
                          listing_links, LiveRun, model_clash, NOT_STORES, page_evidence, product_words, reset_caches, Stop,
                          store_hints, today_ist, usable_plan, verified_offer, BLOCKED_HOSTS)

ITEM = {"store": "flipkart", "name": "Acme Phone X 5G", "variant": "Navy, 256 GB", "url": None}
URL = "https://shop.example/acme-phone-x/p/1"


class FakePage(Selector):
    status = 200


def page(body, ld=""):
    return FakePage(f"<html><head>{ld}<meta property='og:image' content='/img/x.jpg'></head>"
                    f"<body><h1>Acme Phone X 5G (Navy, 256 GB)</h1>{body}</body></html>")


def rupees(amount):
    """Indian digit grouping, as store pages write prices: ₹77,999 and ₹1,14,999."""
    text = str(int(amount))
    head, groups = text[:-3], [text[-3:]]
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return "₹" + ",".join(([head] if head else []) + groups)


def product_ld(price, color=""):
    data = {"@type": "Product", "name": "Acme Phone X 5G", "color": color,
            "offers": {"@type": "Offer", "price": price, "priceCurrency": "INR"}}
    return '<script type="application/ld+json">' + json.dumps(data) + "</script>"


def row(**changes):
    base = {"page": 0, "is_listing": True, "same_model": True, "same_type": True, "variant_conflict": False,
            "conflicts": [], "mismatch": "", "variant": "", "condition": "new", "store_name": "Shop",
            "title": "Acme Phone X 5G (Navy, 256 GB)", "price_inr": 77999, "mrp_inr": 0, "offer_price_inr": 0,
            "offer_text": "", "stock": "in_stock", "delivery_text": "", "delivery_from": "", "delivery_to": "",
            "location": ""}
    merged = base | changes
    merged.setdefault("price_text", rupees(merged["price_inr"]))
    return merged


class GeminiAccessTests(unittest.IsolatedAsyncioTestCase):
    async def test_unavailable_model_reports_the_configuration_error(self):
        requests = []
        def reject(request):
            requests.append(request.url.path)
            return httpx.Response(404)

        with patch.dict("os.environ", {"GEMINI_MODEL": "gemini-2.5-flash"}):
            async with httpx.AsyncClient(transport=httpx.MockTransport(reject)) as client:
                with self.assertRaisesRegex(GeminiAccessError, "gemini-2.5-flash is unavailable"):
                    await Gemini(client).plan("Example keyboard")
        self.assertEqual(len(requests), 1)

    async def test_gemini_uses_brave_for_discovery_and_handles_quota(self):
        requests = []
        def reject(request):
            requests.append(request.url.host)
            return httpx.Response(429)

        with patch.dict("os.environ", {"BRAVE_SEARCH_API_KEY": "test"}):
            async with httpx.AsyncClient(transport=httpx.MockTransport(reject)) as client:
                with self.assertRaisesRegex(Stop, "Search source unavailable"):
                    await Gemini(client).find_listings("Example keyboard")
        self.assertEqual(requests, ["api.search.brave.com"])


class ProductPageTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        reset_caches()
        self.catalog = "https://shop.example/shop/?orderby=rating"
        self.direct = "https://shop.example/product/acme-phone-x-navy-256gb/"
        self.shop = (f'<a href="{self.direct}?add-to-cart=123">Acme Phone X 5G (Navy, 256 GB)</a>'
                     f'<a href="{self.direct}">Acme Phone X 5G (Navy, 256 GB)</a><span>₹77,999</span>'
                     '<a href="/product/acme-phone-x-black-512gb/">Acme Phone X 5G (Black, 512 GB)</a>')

    async def test_catalog_redirect_opens_the_product_instead_of_emitting_the_catalog(self):
        old_product = "https://shop.example/product/old-acme-phone/"
        run = LiveRun(ITEM)
        run.model_words = ["acme", "phone", "x"]
        visited = []

        async def storefront(url, **_):
            visited.append(url)
            if url == old_product:
                return FakePage('<html><body class="woocommerce-shop">' + self.shop + '</body></html>', url=self.catalog)
            return FakePage('<html><body><h1>Acme Phone X 5G (Navy, 256 GB)</h1><p>₹77,999</p></body></html>', url=url)

        with patch("shopping_agent.live_prices.public_host", new=AsyncMock(return_value=True)), \
                patch.object(run, "allowed", new=AsyncMock(return_value=True)), \
                patch("scrapling.fetchers.AsyncFetcher.get", side_effect=storefront):
            run.spawn(old_product, None)
            while pending := [task for task in run.tasks if not task.done()]:
                await asyncio.gather(*pending)
        self.assertEqual(visited[:2], [old_product, self.direct])
        # Pages finish concurrently. Check the matched URL rather than completion order.
        pages = {}
        while not run.extract_queue.empty():
            url, evidence, via, _ = run.extract_queue.get_nowait()
            pages[url] = (evidence, via)
        self.assertNotIn(self.catalog, pages)
        evidence, via = pages[self.direct]
        offer, _ = verified_offer(row(), evidence, self.direct, via, "")
        self.assertEqual(offer["url"], self.direct)

    def test_catalog_cannot_verify_a_product_even_if_the_tile_has_an_exact_price(self):
        evidence = page_evidence(FakePage(self.shop), self.catalog, ITEM)
        self.assertTrue(evidence["has_price"])
        self.assertIsNone(verified_offer(row(), evidence, self.catalog, "http", "")[0])
        self.assertTrue(catalog_url("https://shop.example/shop/page/2/"))
        self.assertFalse(catalog_url("https://shop.example/collections/phones/products/acme-phone"))
        ranked = listing_links(FakePage(self.shop), self.catalog, ["acme", "phone", "x"], False,
                               "Acme Phone X 5G Navy 256 GB")
        self.assertEqual(ranked[0], self.direct)
        self.assertFalse(any("add-to-cart" in url for url in ranked))

    def test_listings_must_confirm_the_price_and_currency_of_the_market(self):
        for currency, amount, display, host in [
            ("USD", 1_299.95, "US $1,299.95", "ebay.com"),
            ("CAD", 1_299.95, "$1,299.95", "amazon.ca"),
            ("GBP", 1_299.95, "£1,299.95", "amazon.co.uk"),
            ("EUR", 1_299.95, "1.299,95 €", "amazon.de"),
            ("AED", 1_299.95, "AED 1,299.95", "amazon.ae"),
            ("RUB", 9_999.5, "9\u202f999,50 ₽", "ozon.ru"),
        ]:
            with self.subTest(currency=currency):
                url = f"https://{host}/product/acme-phone-x/"
                evidence = page_evidence(page(f"<p>{display}</p>"), url, ITEM | {"currency": currency})
                self.assertTrue(evidence["has_price"])
                shown = row(price_inr=amount, price_text=display, mrp_inr=amount + 30)
                offer, reason = verified_offer(shown, evidence, url, "http", "", currency=currency)
                self.assertIsNotNone(offer, reason)
                self.assertEqual((offer["priceCurrency"], offer["pricePaise"]), (currency, round(amount * 100)))
                self.assertIsNone(offer["mrpPaise"])
                self.assertIsNone(verified_offer(shown | {"price_inr": amount + 0.01}, evidence, url, "http", "", currency=currency)[0])
        wrong = page_evidence(page("<p>CA $99.99</p>"), "https://amazon.com/dp/B00P43PCI8", ITEM)
        self.assertIsNone(verified_offer(row(price_inr=99.99, price_text="CA $99.99"), wrong,
                                        "https://amazon.com/dp/B00P43PCI8", "http", "", currency="USD")[0])
        canadian_url = "https://amazon.ca/dp/B00P43PCI8"
        wrong = page_evidence(page("<p>US $99.99</p>"), canadian_url, ITEM | {"currency": "CAD"})
        self.assertIsNone(verified_offer(row(price_inr=99.99, price_text="US $99.99"), wrong,
                                        canadian_url, "http", "", currency="CAD")[0])

    def test_market_prices_use_the_currency_minor_units(self):
        for currency, display, amount, expected in [
            ("JPY", "12,990 円", 12_990, 12_990),
            ("KWD", "KWD 12.345", 12.345, 12_345),
        ]:
            with self.subTest(currency=currency):
                url = "https://shop.example/product/acme-phone-x/"
                evidence = page_evidence(page(f"<p>{display}</p>"), url, ITEM | {"currency": currency})
                result, reason = verified_offer(row(price_inr=amount, price_text=display), evidence, url, "http", "",
                                                currency=currency)
                self.assertIsNotNone(result, reason)
                self.assertEqual((result["priceCurrency"], result["pricePaise"]), (currency, expected))

    def test_opaque_product_links_work_across_categories(self):
        for title, url in [
            ("Trail Runner 500 Women's UK 6", "https://shop.example/store/product/R102"),
            ("साबुत चना 500 g", "https://shop.example/grocery/p/G4310"),
            ("Classic Cedar T-Shirt Size M", "https://shop.example/collections/tees/products/T54"),
        ]:
            with self.subTest(url=url):
                listing = FakePage(f'<a href="{url}"><img alt="{title}"></a>')
                self.assertEqual(listing_links(listing, self.catalog, product_words(title)[:1], False, title), [url])
                detail = FakePage(f'<html><body><h1>{title}</h1><p>₹899</p></body></html>')
                evidence = page_evidence(detail, url, {"name": title})
                offer, reason = verified_offer(row(title=title, price_inr=899), evidence, url, "http", "", target=title)
                self.assertIsNotNone(offer, reason)
                self.assertEqual(offer["url"], url)

    def test_product_schema_for_one_tile_does_not_turn_an_item_list_into_an_offer(self):
        data = '<script type="application/ld+json">{"@type":"ItemList"}</script>'
        html = '<h1>Phones</h1>' + data + product_ld(77999) + self.shop
        listing = page_evidence(FakePage(html), "https://shop.example/phones.html", ITEM)
        self.assertFalse(listing["product_page"])

    def test_stale_slug_and_search_title_do_not_override_the_sellers_current_item(self):
        target = "Women Running Shoes Lightweight Run 100 - Grey"
        url = "https://shop.example/p/8628996/women-running-shoes-lightweight-run-100-grey"
        html = f'<meta property="og:title" content="{target}"><h1>Women Walking Shoes, Ekiden One - Grey</h1><p>₹899</p>'
        evidence = page_evidence(FakePage(html), url, {"name": target})
        self.assertIn("Walking", evidence["sent"]["main_product_title"])
        offer, reason = verified_offer(row(title=target, price_inr=899), evidence, url, "http", "", target=target)
        self.assertIsNone(offer)
        self.assertIn("Walking", reason)

    async def test_search_failure_preserves_the_item_origin_for_verification(self):
        run = LiveRun(ITEM | {"url": self.direct})
        provider = SimpleNamespace(find_listings=AsyncMock(side_effect=Stop("Search unavailable")))
        self.assertEqual(await run.discover(provider, None, {"query": ITEM["name"]}), [self.direct])

    async def test_discovery_keeps_more_sellers_and_merges_tracking_only_duplicates(self):
        urls = [(f"https://seller{i}.example/products/acme", f"Seller {i}") for i in range(17)]
        urls.insert(1, (urls[0][0] + "?utm_source=search", "Same listing"))
        provider = SimpleNamespace(find_listings=AsyncMock(return_value=([], urls, None)))
        found = await LiveRun(ITEM).discover(provider, None, {"query": ITEM["name"]})
        self.assertEqual(len(found), 17)
        self.assertEqual(found.count(urls[0][0]), 1)
        self.assertIn("https://seller16.example/products/acme", found)

    async def test_mobiya_permission_applies_only_to_its_public_product_detail_paths(self):
        product = "https://mobiya.store/product/acme-phone-256gb/"
        denied = ["https://mobiya.store/shop/", "https://mobiya.store/wp-admin/", product + "?rest_route=/api",
                  product + "?add-to-cart=1", "https://other.mobiya.store/product/acme-phone-256gb/",
                  "https://mobiya.store.example/product/acme-phone-256gb/"]
        async with httpx.AsyncClient(transport=httpx.MockTransport(
                lambda _: httpx.Response(200, text="User-agent: *\nDisallow: /"))) as client:
            with patch.dict("os.environ", {"CARTFOLIO_MOBIYA_CRAWL": "0"}):
                self.assertFalse(await LiveRun(ITEM).allowed(client, product))
            with patch.dict("os.environ", {"CARTFOLIO_MOBIYA_CRAWL": "1"}):
                run = LiveRun(ITEM)
                self.assertTrue(await run.allowed(client, product))
                self.assertTrue(await run.allowed(client, product + "?attribute_pa_color=silver&variation_id=225"))
                self.assertTrue(await run.allowed(client, product.replace("//mobiya", "//www.mobiya")))
                for url in denied:
                    self.assertFalse(await run.allowed(client, url), url)

    async def test_authorized_mobiya_product_uses_the_regular_offer_checks(self):
        url = "https://mobiya.store/product/acme-phone-256gb/"

        class Forbidden(FakePage):
            status = 403

        pages = [
            ("offer", FakePage("<h1>Acme Phone X 5G (Navy, 256 GB)</h1><p>₹77,999</p>", url=url)),
            ("blocked", Forbidden("<h1>Access denied</h1>", url=url)),
            ("skipped", FakePage("<title>Parked Domain name on Hostinger DNS system</title><h1>Buy domain ₹899</h1>", url=url)),
        ]
        for expected, retailer_page in pages:
            with patch.dict("os.environ", {"CARTFOLIO_MOBIYA_CRAWL": "1"}), \
                    patch("shopping_agent.live_prices.public_host", new=AsyncMock(return_value=True)), \
                    patch("scrapling.fetchers.AsyncFetcher.get", new=AsyncMock(return_value=retailer_page)) as fetch:
                run = LiveRun(ITEM)
                await run.read(url, None, "s1")
            self.assertEqual(fetch.call_args.kwargs["headers"]["User-Agent"], "Cartfolio/1.0")
            if expected == "offer":
                direct, evidence, via, _ = run.extract_queue.get_nowait()
                offer, reason = verified_offer(row(), evidence, direct, via, "")
                self.assertIsNotNone(offer, reason)
                self.assertEqual(offer["url"], url)
            else:
                self.assertTrue(run.extract_queue.empty())
                outcome = run.events.get_nowait()
                self.assertEqual(outcome["status"], expected)

    async def test_mobiya_permission_does_not_carry_to_a_redirected_store(self):
        url = "https://mobiya.store/product/acme-phone/"
        destination = "https://other.example/product/acme-phone/"

        class Redirect(FakePage):
            status = 302
            headers = {"Location": destination}

        async with httpx.AsyncClient(transport=httpx.MockTransport(
                lambda _: httpx.Response(200, text="User-agent: *\nDisallow: /"))) as client:
            with patch.dict("os.environ", {"CARTFOLIO_MOBIYA_CRAWL": "1"}), \
                    patch("shopping_agent.live_prices.public_host", new=AsyncMock(return_value=True)), \
                    patch("scrapling.fetchers.AsyncFetcher.get", new=AsyncMock(return_value=Redirect("", url=url))) as fetch:
                run = LiveRun(ITEM)
                await run.read(url, client, "s1")
        self.assertEqual([call.args[0] for call in fetch.await_args_list], [url])
        self.assertTrue(run.extract_queue.empty())
        self.assertEqual(run.events.get_nowait()["url"], destination)

    async def test_robots_skip_and_redirect_trigger_a_search_for_other_sellers(self):
        blocked = "https://unavailable.example/product/acme/"
        redirect = "https://redirect.example/product/acme/"
        alternative = "https://other.example/store/product/acme/"
        requested = []
        robot_requests = []

        class Redirect(FakePage):
            status = 302
            headers = {"Location": blocked}

        async def get_page(url, **kwargs):
            requested.append(url)
            self.assertFalse(kwargs["follow_redirects"])
            if url == redirect:
                return Redirect("", url=url)
            return FakePage('<h1>Acme Phone X 5G</h1><p>₹77,999</p>', url=url)

        def robots(request):
            robot_requests.append(request.url.host)
            self.assertEqual(request.url.path, "/robots.txt")
            if request.url.host == "unavailable.example":
                return httpx.Response(200, text="User-agent: *\nDisallow: /")
            return httpx.Response(200, text="User-agent: *\nAllow: /")

        async def search(prompt):
            if "Look beyond" in prompt:
                self.assertIn("unavailable.example", prompt)
                return ["other sellers"], [(alternative, "Other seller")], None
            return ["first pass"], [(blocked, "Blocked seller"), (redirect, "Old link")], None

        class Provider:
            def __init__(self, _):
                self.find_listings = search
                self.plan = AsyncMock(return_value={})
                self.read_pages = AsyncMock(return_value={0: row(title="Acme Phone X 5G")})

        client = httpx.AsyncClient(transport=httpx.MockTransport(robots))
        run = LiveRun(ITEM)
        with patch("shopping_agent.live_prices.httpx.AsyncClient", return_value=client), \
                patch("shopping_agent.live_prices.Gemini", Provider), \
                patch.dict("os.environ", {"CARTFOLIO_AI_PROVIDER": "gemini"}), \
                patch("shopping_agent.live_prices.public_host", new=AsyncMock(return_value=True)), \
                patch("scrapling.fetchers.AsyncFetcher.get", side_effect=get_page):
            await run.run()
        self.assertEqual(requested, [redirect, alternative])
        self.assertEqual(robot_requests.count("unavailable.example"), 1)
        events = []
        while (event := run.events.get_nowait()) is not None:
            events.append(event)
        self.assertEqual([event["offer"]["url"] for event in events if event["type"] == "offer"], [alternative])
        self.assertTrue(any(event.get("status") == "skipped" and event.get("url") == blocked for event in events))


class LivePriceTests(unittest.TestCase):
    def setUp(self):
        reset_caches()

    def test_urls_must_be_https_hostnames(self):
        self.assertIsNone(clean_url("http://shop.example/p"))
        self.assertIsNone(clean_url("https://127.0.0.1/p"))
        self.assertIsNone(clean_url("https://shop.example:8443/p"))
        self.assertEqual(clean_url("https://Shop.Example/p?id=1#top"), "https://shop.example/p?id=1")
        self.assertEqual(clean_url("https://shop.example/products/tea?utm_source=openai&sku_id=123&fbclid=x&size=L%2B"),
                         "https://shop.example/products/tea?sku_id=123&size=L%2B")
        self.assertTrue(is_listed("pricehistory.app", NOT_STORES))
        self.assertFalse(is_listed("croma.com", NOT_STORES))
        self.assertFalse(is_listed("cashify.in", NOT_STORES))

    def test_price_must_be_quoted_from_the_page(self):
        evidence = page_evidence(page("<p>₹77,999</p>"), URL, ITEM)
        offer, _ = verified_offer(row(), evidence, URL, "http", "")
        self.assertEqual(offer["pricePaise"], 7_799_900)
        self.assertEqual(offer["imageUrl"], "https://shop.example/img/x.jpg")
        offer, reason = verified_offer(row(price_inr=69999), evidence, URL, "http", "")
        self.assertIsNone(offer)
        self.assertIn("confirmed", reason)

    def test_price_from_another_products_tile_is_rejected(self):
        # The listing shows ₹77,999; ₹1,299 belongs to a product in the "Similar products" strip.
        body = "<p>₹77,999</p>" + "<p>Specs and details</p>" * 40 + "<h2>Similar products</h2><p>Other phone ₹1,299</p>"
        evidence = page_evidence(page(body), URL, ITEM)
        offer, reason = verified_offer(row(price_inr=1299), evidence, URL, "http", "")
        self.assertIsNone(offer)
        self.assertIn("listing", reason)

    def test_single_product_data_sets_the_price(self):
        # Flipkart case: the page's product data says ₹1,599; Gemini read an ad tile's ₹1,299.
        evidence = page_evidence(page("<p>Ad ₹1,299</p><p>₹1,599</p>", product_ld(1599, "Black")), URL, ITEM)
        offer, _ = verified_offer(row(price_inr=1299), evidence, URL, "http", "", "exact", {})
        self.assertEqual(offer["pricePaise"], 159_900)

    def test_variant_colour_comes_from_the_page_product_data(self):
        # The page sells Black; "White" appears only in a swatch. The card must say Black.
        evidence = page_evidence(page("<p>Colours: Black White</p><p>₹1,599</p>", product_ld(1599, "Black")),
                                 URL, ITEM)
        offer, _ = verified_offer(row(price_inr=1599, variant="White", variant_conflict=True, conflicts=["color"]),
                                  evidence, URL, "http", "", "similar", {"color": "White"})
        self.assertEqual(offer["variant"], "Black")
        # An exact search for the White one must not show the Black page.
        exact, reason = verified_offer(row(price_inr=1599, variant="White"), evidence, URL, "http", "", "exact",
                                       {"color": "White"})
        self.assertIsNone(exact)
        self.assertIn("Black", reason)

    def test_offer_price_must_be_quoted_and_lower(self):
        evidence = page_evidence(page("<p>₹1,599</p><p>Buy at ₹1,519</p>"), URL, ITEM)
        offer, _ = verified_offer(row(price_inr=1599, offer_price_inr=1519, offer_text="Buy at ₹1,519"),
                                  evidence, URL, "http", "")
        self.assertEqual((offer["offerPricePaise"], offer["offerText"]), (151_900, "Buy at ₹1,519"))
        invented, _ = verified_offer(row(price_inr=1599, offer_price_inr=1299, offer_text="Buy at ₹1,299"),
                                     evidence, URL, "http", "")
        self.assertIsNone(invented["offerPricePaise"])

    def test_rejects_other_products_and_non_stores(self):
        evidence = page_evidence(page("<p>₹77,999</p>"), URL, ITEM)
        self.assertIsNone(verified_offer(row(same_model=False), evidence, URL, "http", "")[0])
        self.assertIsNone(verified_offer(row(variant_conflict=True, mismatch="512 GB"), evidence, URL, "http", "")[0])
        self.assertIsNone(verified_offer(row(is_listing=False), evidence, URL, "http", "")[0])
        self.assertIsNone(verified_offer(row(condition="refurbished"), evidence, URL, "http", "")[0])

    def test_mrp_must_sit_next_to_price(self):
        close = page_evidence(page("<p>MRP ₹1,14,999</p><p>₹77,999</p>"), URL, ITEM)
        self.assertEqual(verified_offer(row(mrp_inr=114999), close, URL, "http", "")[0]["mrpPaise"], 11_499_900)
        far = page_evidence(page("<p>₹77,999</p>" + "<p>specs</p>" * 120 + "<p>Other phone ₹1,14,999</p>"), URL, ITEM)
        self.assertIsNone(verified_offer(row(mrp_inr=114999), far, URL, "http", "")[0]["mrpPaise"])

    def test_delivery_must_be_quoted_and_dated(self):
        tomorrow = (today_ist() + timedelta(days=1)).isoformat()
        evidence = page_evidence(page("<p>₹77,999</p><p>Delivery by Tomorrow</p><h3>Estimated Delivery Time</h3>"),
                                 URL, ITEM)
        offer, _ = verified_offer(row(delivery_text="Delivery by Tomorrow", delivery_from=tomorrow,
                                      delivery_to=tomorrow), evidence, URL, "http", "")
        self.assertEqual(offer["delivery"], {"from": tomorrow, "to": tomorrow})
        heading, _ = verified_offer(row(delivery_text="Estimated Delivery Time"), evidence, URL, "http", "")
        self.assertIsNone(heading["deliveryText"])
        invented, _ = verified_offer(row(delivery_text="Delivery by Friday", delivery_from=tomorrow,
                                         delivery_to=tomorrow), evidence, URL, "http", "")
        self.assertIsNone(invented["delivery"])
        self.assertIsNone(invented["deliveryText"])

    def test_similar_mode_keeps_other_variants_only(self):
        evidence = page_evidence(page("<p>Icy Blue, 512 GB</p><p>₹77,999</p>"), URL, ITEM)
        named = {"storage": "256 GB", "color": "Navy"}
        offer, _ = verified_offer(row(variant_conflict=True, conflicts=["storage"], variant="Icy Blue, 512 GB"),
                                  evidence, URL, "http", "", "similar", named)
        self.assertEqual(offer["variant"], "Icy Blue, 512 GB")
        self.assertIsNone(verified_offer(row(), evidence, URL, "http", "", "similar", named)[0])
        # With the shopper's own wording (no planned attributes), matching listings are shown.
        self.assertIsNotNone(verified_offer(row(), evidence, URL, "http", "", "similar", None)[0])
        invented, _ = verified_offer(row(variant_conflict=True, conflicts=["storage"], variant="Mint, 1 TB"),
                                     evidence, URL, "http", "", "similar", named)
        self.assertIsNone(invented["variant"])

    def test_generic_similar_keeps_same_type_from_any_brand(self):
        evidence = page_evidence(page("<p>Gym duffel bag</p><p>₹899</p>"), URL, {"name": "gym duffel bag"})
        other_brand = row(same_model=False, same_type=True, price_inr=899)
        self.assertIsNotNone(verified_offer(other_brand, evidence, URL, "http", "", "similar", {}, generic=True)[0])
        backpack = row(same_model=False, same_type=False, price_inr=899)
        self.assertIsNone(verified_offer(backpack, evidence, URL, "http", "", "similar", {}, generic=True)[0])
        same_item = row(same_model=True, same_type=True, price_inr=899)
        self.assertIsNone(verified_offer(same_item, evidence, URL, "http", "", "similar", {}, generic=True)[0])

    def test_generic_similar_listing_must_name_the_product_type(self):
        backpack = page_evidence(FakePage("<html><body><h1>PERFECT STAR Trekking Bag Backpack</h1><p>₹539</p>"
                                          "</body></html>"), URL, {"name": "gym duffel bag"})
        offer, reason = verified_offer(row(same_model=False, same_type=True, price_inr=539, title=""), backpack, URL,
                                       "http", "", "similar", {}, generic="gym duffel bag")
        self.assertIsNone(offer)
        self.assertIn("gym duffel bag", reason)
        # A keyword-stuffed title mentions "Duffel", but the product itself is a rucksack.
        stuffed = page_evidence(FakePage("<html><body><h1>PERFECT STAR Rucksack Bag 75L Duffel Gym Bag</h1><p>₹488</p>"
                                         "</body></html>"), URL, {"name": "gym duffel bag"})
        offer, reason = verified_offer(row(same_model=False, same_type=True, price_inr=488, title="",
                                           page_product_type="rucksack"), stuffed, URL, "http", "", "similar", {},
                                       generic="gym duffel bag")
        self.assertIsNone(offer)
        self.assertIn("rucksack", reason)
        # Even when the store (and Gemini) file it as a duffel bag, a title that names a rucksack first is a rucksack.
        offer, reason = verified_offer(row(same_model=False, same_type=True, price_inr=488, title="",
                                           page_product_type="duffel bag"), stuffed, URL, "http", "", "similar", {},
                                       generic="gym duffel bag")
        self.assertIsNone(offer)
        self.assertIn("rucksack", reason)

    def test_wireless_or_higher_tier_is_a_different_model(self):
        wired = "EVOFOX Katana S Mini Mechanical Wired USB Gaming Keyboard (White)"
        self.assertEqual(model_clash(wired, "EvoFox Katana S Mini Wireless Mechanical Keyboard (White)"), "Wireless")
        self.assertEqual(model_clash("Samsung Galaxy S25 256 GB", "Samsung Galaxy S25 Ultra 256GB"), "Ultra")
        self.assertEqual(model_clash("Samsung Galaxy S25 256 GB", "Samsung Galaxy S25 5G (Navy, 256 GB)"), "")
        evidence = page_evidence(FakePage("<html><body><h1>EvoFox Katana S Mini Wireless Mechanical Keyboard</h1>"
                                          "<p>₹2,149</p></body></html>"), URL, {"name": "EVOFOX Katana S Mini"})
        offer, reason = verified_offer(row(price_inr=2149, title=""), evidence, URL, "http", "", "exact", {}, False,
                                       wired)
        self.assertIsNone(offer)
        self.assertIn("Wireless", reason)

    def test_used_mode_needs_second_hand_condition_on_page(self):
        used = page_evidence(page("<p>Condition: Used</p><p>₹52,000</p><p>Andheri West, Mumbai</p>"), URL, ITEM)
        offer, _ = verified_offer(row(condition="used", price_inr=52000, location="Andheri West, Mumbai"), used, URL,
                                  "http", "", "used")
        self.assertEqual((offer["condition"], offer["location"]), ("used", "Andheri West, Mumbai"))
        self.assertIsNone(verified_offer(row(price_inr=52000), used, URL, "http", "", "used")[0])
        unstated = page_evidence(page("<p>₹52,000</p>"), URL, ITEM)
        self.assertIsNone(verified_offer(row(condition="used", price_inr=52000), unstated, URL, "http", "", "used")[0])
        posted = page_evidence(page("<p>Used</p><p>₹52,000</p><p>Today</p>"), URL, ITEM)
        tomorrow = (today_ist() + timedelta(days=1)).isoformat()
        offer, _ = verified_offer(row(condition="used", price_inr=52000, delivery_text="Today", delivery_from=tomorrow,
                                      delivery_to=tomorrow), posted, URL, "http", "", "used")
        self.assertIsNone(offer["delivery"])
        phone = page_evidence(page("<p>Used</p><p>₹52,000</p><p>Call 98765 43210</p>"), URL, ITEM)
        offer, _ = verified_offer(row(condition="used", price_inr=52000, location="Call 98765 43210"), phone, URL,
                                  "http", "", "used")
        self.assertIsNone(offer["location"])

    def test_only_stated_attributes_conflict(self):
        evidence = page_evidence(page("<p>Used</p><p>₹52,000</p>"), URL, ITEM)
        named = {"storage": "256 GB", "color": "Navy"}
        ram = row(condition="used", price_inr=52000, variant_conflict=True, conflicts=["ram"])
        self.assertIsNotNone(verified_offer(ram, evidence, URL, "http", "", "used", named)[0])
        storage = row(condition="used", price_inr=52000, variant_conflict=True, conflicts=["storage"])
        self.assertIsNone(verified_offer(storage, evidence, URL, "http", "", "used", named)[0])
        colour = row(condition="used", price_inr=52000, variant_conflict=True, conflicts=["color"])
        self.assertIsNotNone(verified_offer(colour, evidence, URL, "http", "", "used", named)[0])
        self.assertIsNone(verified_offer(row(variant_conflict=True, conflicts=["color"]), evidence, URL, "http", "",
                                         "exact", named)[0])

    def test_logo_images_are_not_product_photos(self):
        logo = FakePage("<html><head><meta property='og:image' content='https://shop.example/assets/logo.png'>"
                        "</head><body><h1>Acme Phone X 5G</h1><p>₹77,999</p></body></html>")
        self.assertEqual(page_evidence(logo, URL, ITEM)["images"], [])

    def test_plan_must_come_from_the_title(self):
        title = "Samsung Galaxy S25 5G Snapdragon (Navy, 256 GB)"
        self.assertTrue(usable_plan({"brand": "Samsung", "model": "Galaxy S25"}, title))
        self.assertFalse(usable_plan({"brand": "Samsung", "model": "Galaxy S24"}, title))
        self.assertFalse(usable_plan({"brand": "", "model": "Galaxy S25"}, title))
        bag = "WILD SHAPE Hybrid Edition Gym Duffel Bag"
        self.assertTrue(usable_plan({"brand": "WILD SHAPE", "model": "", "product_type": "gym duffel bag"}, bag))

    def test_clean_plan_fixes_repeats_and_brand_in_generic_similar(self):
        title = "WILD SHAPE Hybrid Edition Gym Duffel Bag"
        plan = clean_plan({"brand": "WILD SHAPE", "model": "Hybrid Edition", "kind": "model",
                           "product_type": "gym duffel bag", "edition": "Hybrid Edition",
                           "exact_query": "WILD SHAPE Hybrid Edition gym duffel bag",
                           "similar_query": "WILD SHAPE Hybrid Edition", "used_query": ""}, title)
        # A bag is compared across brands: generic kind, the line name once, browse by product type.
        self.assertEqual(plan["kind"], "generic")
        self.assertEqual(identity_of(plan), "WILD SHAPE · gym duffel bag · Hybrid Edition")
        self.assertEqual(plan["similar_query"], "gym duffel bag")
        phone = clean_plan({"brand": "Samsung", "model": "Galaxy S25", "kind": "model", "product_type": "smartphone",
                            "color": "Navy", "storage": "256 GB", "similar_query": "",
                            "exact_query": "Samsung Galaxy S25 256 GB Navy"}, "Samsung Galaxy S25 (Navy, 256 GB)")
        self.assertEqual((phone["kind"], phone["similar_query"]), ("model", "smartphone"))  # Similar shops by kind, not by the cart's model.

    def test_detects_challenge_pages(self):
        blocked = page_evidence(FakePage("<html><body><h1>Robot Check</h1><p>Enter the characters</p></body></html>"),
                                URL, ITEM)
        self.assertTrue(blocked["blocked"])


class DealAndEfficiencyTests(unittest.IsolatedAsyncioTestCase):
    """Delivery charges, store hints, and the work one run hands to the next."""

    def setUp(self):
        reset_caches()

    def test_delivery_charge_is_kept_only_as_the_page_states_it(self):
        evidence = page_evidence(page("<p>₹77,999</p><p>₹40 delivery charge</p><p>FREE Delivery on orders above ₹99,999</p>"),
                                 URL, ITEM)
        cases = [
            ({"shipping_inr": 40, "shipping_text": "₹40 delivery charge"}, 4_000),
            ({"shipping_inr": 0, "shipping_text": "FREE Delivery on orders above ₹99,999"}, None),  # Minimum not met.
            ({"shipping_inr": 25, "shipping_text": "₹25 delivery charge"}, None),  # Not on the page.
            ({"shipping_inr": 400, "shipping_text": "₹40 delivery charge"}, None),  # Quote doesn't show that amount.
            ({"shipping_inr": -1, "shipping_text": ""}, None),
        ]
        for changes, expected in cases:
            with self.subTest(changes=changes):
                offer, reason = verified_offer(row(**changes), evidence, URL, "http", "")
                self.assertIsNotNone(offer, reason)
                self.assertEqual(offer["shippingPaise"], expected)
        free = page_evidence(page("<p>₹77,999</p><p>FREE Delivery</p>"), URL, ITEM)
        offer, _ = verified_offer(row(shipping_inr=0, shipping_text="FREE Delivery"), free, URL, "http", "")
        self.assertEqual((offer["shippingPaise"], offer["shippingText"]), (0, "FREE Delivery"))

    def test_store_hints_match_the_kind_of_product(self):
        self.assertIn("Croma", store_hints("wireless earbuds"))
        self.assertIn("Croma", store_hints("Apple iPhone 16 (Black, 128 GB)"))
        self.assertIn("Nykaa", store_hints("liquid foundation"))
        self.assertIn("Pepperfry", store_hints("Milton Thermosteel Flip Lid Flask, 1000 ml"))
        self.assertIn("Myntra", store_hints("gym duffel bag"))
        self.assertIn("Best Buy", store_hints("wireless earbuds", "USD"))
        self.assertIn("Best Buy Canada", store_hints("gaming monitor", "CAD"))
        self.assertIn("SoftMoc", store_hints("slippers", "CAD"))
        self.assertIn("Currys", store_hints("wireless earbuds", "GBP"))
        self.assertEqual(store_hints("wireless earbuds", "AED"), "")
        self.assertEqual(store_hints("garden hose"), "")

    async def test_the_same_title_is_planned_once(self):
        plan = {"brand": "Acme", "model": "Phone X", "kind": "model", "product_type": "smartphone", "color": "Navy",
                "storage": "256 GB", "exact_query": "Acme Phone X 256 GB Navy", "similar_query": "Acme Phone X",
                "used_query": "Acme Phone X 256 GB"}
        provider = SimpleNamespace(plan=AsyncMock(return_value=plan))
        for mode in ("exact", "similar", "used"):
            planned = await LiveRun(ITEM, mode).plan_queries(provider)
            self.assertIn("smartphone" if mode == "similar" else "Acme Phone X", planned["query"])
        self.assertEqual(provider.plan.await_count, 1)

    async def run_agent(self, fresh=False, status=200):
        listing = "https://seller.example/product/acme-phone-x/"
        fetched = []

        class Answer(FakePage):
            pass
        Answer.status = status

        async def get_page(url, **_):
            fetched.append(url)
            return Answer("<h1>Acme Phone X 5G (Navy, 256 GB)</h1><p>₹77,999</p>", url=url)

        searches = []

        async def search(prompt):
            searches.append(prompt)
            return ["acme phone x"], [(listing, "Seller")], None

        class Provider:
            def __init__(self, _):
                self.find_listings = search
                self.plan = AsyncMock(return_value={})
                self.read_pages = AsyncMock(return_value={0: row()})

        client = httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(404)))
        run = LiveRun(ITEM, fresh=fresh)
        with patch("shopping_agent.live_prices.httpx.AsyncClient", return_value=client), \
                patch("shopping_agent.live_prices.Gemini", Provider), \
                patch.dict("os.environ", {"CARTFOLIO_AI_PROVIDER": "gemini"}), \
                patch("shopping_agent.live_prices.public_host", new=AsyncMock(return_value=True)), \
                patch("scrapling.fetchers.AsyncFetcher.get", side_effect=get_page):
            await run.run()
        events = []
        while (event := run.events.get_nowait()) is not None:
            events.append(event)
        return events, fetched, searches

    async def test_a_finished_check_is_replayed_until_the_shopper_asks_again(self):
        first, fetched, searches = await self.run_agent()
        self.assertEqual(len(fetched), 1)
        # One store in the first search: the search for other sellers starts without waiting for the pages.
        self.assertTrue(any("Look beyond" in prompt for prompt in searches))
        offers = [event["offer"] for event in first if event["type"] == "offer"]
        self.assertEqual(len(offers), 1)
        self.assertNotIn("cachedAt", first[-1])

        replayed, fetched, searches = await self.run_agent()
        self.assertEqual((fetched, searches), ([], []))
        self.assertEqual([event["offer"] for event in replayed if event["type"] == "offer"], offers)
        self.assertEqual(replayed[-1]["type"], "done")
        self.assertIn("cachedAt", replayed[-1])

        again, fetched, _ = await self.run_agent(fresh=True)
        self.assertEqual(len(fetched), 1)
        self.assertNotIn("cachedAt", again[-1])

    async def test_a_store_that_blocked_the_agent_is_skipped_for_a_while(self):
        events, fetched, _ = await self.run_agent(status=403)
        self.assertEqual(len(fetched), 1)
        self.assertTrue(any(event.get("status") == "blocked" for event in events))
        self.assertIn("seller.example", BLOCKED_HOSTS)
        # Nothing was confirmed, so nothing is replayed; the next run skips the store instead of opening it.
        events, fetched, _ = await self.run_agent()
        self.assertEqual(fetched, [])
        self.assertTrue(any("blocked automated price checks" in event.get("detail", "") for event in events))


if __name__ == "__main__":
    unittest.main()


class PublicMessageTest(unittest.TestCase):
    def test_provider_names_never_reach_the_dashboard(self):
        from shopping_agent.live_prices import public_message
        for text in ("OpenAI’s API quota or rate limit was reached. Check project usage and billing.",
                     "Gemini didn't respond in time.", "OpenAI denied access. Check the API key and model permissions.",
                     "Google Search is unavailable for this Gemini project.", "OpenAI returned HTTP 500."):
            message = public_message(text)
            self.assertNotRegex(message, r"(?i)gemini|openai|google")
            self.assertIn("Cartzz", message)
        self.assertEqual(public_message("amazon.in took too long"), "amazon.in took too long")
