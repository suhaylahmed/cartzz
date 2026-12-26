"""A search should end with options. Preferences are notes; only real mismatches exclude a listing."""
import asyncio
import unittest
from unittest.mock import AsyncMock, patch

import httpx

from . import stores
from .live_prices import LiveRun, clean_url, host_of, listing_links, page_evidence, product_url, reset_caches, verified_offer
from .pricing import allows_bare_dollars
from .products import accessory_words, assess, audiences, category, head_words, measures, profile, size_gap
from .test_live_prices import FakePage, ITEM, URL, row

# cart title, planned type and attributes, a listing's title, the reader's product type, then: confirmed, maybe or None
CASES = [
    ("Litfun Fuzzy Slippers for Women House Shoes, Faux Suede Upper Size: 7-7.5", "women's slippers",
     {"size": "7-7.5", "material": "Faux Suede"}, "Outbound Women's Suede Faux-Fur Lined Slippers, Brown", "women's slippers", "confirmed"),
    ("Litfun Fuzzy Slippers for Women House Shoes, Faux Suede Upper Size: 7-7.5", "women's slippers",
     {"size": "7-7.5"}, "Randi Plush Collar Mule", "women's slippers", "confirmed"),
    ("Litfun Fuzzy Slippers for Women House Shoes", "women's slippers", {}, "Isotoner Men's Memory Foam Slippers", "men's slippers", None),
    ("Libas Women Floral Printed Straight Cotton Kurta M", "women's kurta", {"size": "M"}, "Anouk Solid Straight Kurta", "women's kurta", "confirmed"),
    ("COSORI Air Fryer 5 Qt, Grey", "air fryer", {"size": "5 Qt", "color": "Grey"}, "Ninja Air Fryer 6-Quart", "air fryer", "confirmed"),
    ("COSORI Air Fryer 5 Qt, Grey", "air fryer", {"size": "5 Qt"}, "Mini Air Fryer 2.1-Quart", "air fryer", "maybe"),
    ("COSORI Air Fryer 5 Qt, Grey", "air fryer", {"size": "5 Qt"}, "Silicone Replacement Cover for Air Fryer 5 Qt", "air fryer", None),
    ("adidas Men's Runfalcon Running Shoes 9 UK", "running shoes", {"size": "9 UK"}, "Nike Pegasus Road Running Shoes", "running shoes", "confirmed"),
    ("adidas Men's Runfalcon Running Shoes 9 UK", "running shoes", {"size": "9 UK"}, "Puma Darter Running Shoes 7.5 UK", "running shoes", "maybe"),
    ("Stanley Quencher Tumbler 40 oz", "insulated tumbler", {"size": "40 oz"}, "Hydro Flask Tumbler with Straw and Stand 1.18 L", "tumbler", "confirmed"),
    ("Logitech Wireless Gaming Mouse", "gaming mouse", {}, "Razer Wired Gaming Mouse", "gaming mouse", None),
]


class SimilarOptionsTests(unittest.TestCase):
    def check(self, target, kind, plan, title, reader_kind, **changes):
        intent = profile(target, {"product_type": kind, **plan}, "similar")
        evidence = page_evidence(FakePage(f"<h1>{title}</h1><p>₹2,499</p><p>Add to cart</p>"), URL, {"name": target})
        found = row(price_inr=2499, same_model=False, page_product_type=reader_kind, stock="unknown", condition="unknown",
                    title=title) | changes
        return verified_offer(found, evidence, URL, "http", "", "similar", intent["required"] | intent["preferred"],
                              kind, target, product=intent)

    def test_products_across_categories(self):
        for target, kind, plan, title, reader_kind, expected in CASES:
            with self.subTest(title=title):
                offer, reason = self.check(target, kind, plan, title, reader_kind)
                actual = None if offer is None else "confirmed" if offer["match"] == "confirmed" else "maybe"
                self.assertEqual(actual, expected, reason or offer["missing"])

    def test_an_unstated_size_is_a_note_for_the_shopper(self):
        offer, _ = self.check(*CASES[3][:5], variant_conflict=True, conflicts=["size"])
        self.assertIn("Check that size M is available", offer["differences"])
        self.assertEqual(offer["stock"], "in_stock")  # A live add button, and nothing says it's sold out.

    def test_a_different_kind_of_product_is_still_excluded(self):
        self.assertIsNone(self.check("COSORI Air Fryer 5 Qt", "air fryer", {}, "Ninja Blender", "blender", same_type=False)[0])

    def test_reader_missing_a_listing_is_corrected_only_with_product_data(self):
        kind = ("COSORI Air Fryer 5 Qt", "air fryer", {}, "Ninja Air Fryer 5 Qt", "air fryer")
        self.assertIsNotNone(self.check(*kind, is_listing=False)[0])
        plain = page_evidence(FakePage("<h1>Best air fryers of the year</h1><p>₹2,499</p>"), URL, {"name": "air fryer"})
        self.assertIsNone(verified_offer(row(price_inr=2499, is_listing=False, same_model=False), plain, URL, "http", "",
                                         "similar", {}, "air fryer", "COSORI Air Fryer")[0])


class ExactOptionsTests(unittest.TestCase):
    CUP = ("Stanley Quencher H2.0 FlowState Stainless Steel Tumbler 40 oz Rose Quartz", {"product_type": "tumbler", "brand": "Stanley",
           "line": "Quencher H2.0 FlowState", "size": "40 oz", "color": "Rose Quartz", "material": "Stainless Steel"})
    BASE = ("Maybelline Fit Me Matte + Poreless Liquid Foundation 128 Warm Nude 30 ml", {"product_type": "liquid foundation",
            "brand": "Maybelline", "color": "128 Warm Nude", "pack": "30 ml"})

    def check(self, target, title, **changes):
        name, plan = target
        intent = profile(name, plan, "exact")
        evidence = page_evidence(FakePage(f"<h1>{title}</h1><p>₹2,499</p><button>Add to cart</button>"), URL, {"name": name})
        found = row(price_inr=2499, title=title, page_product_type=plan["product_type"], condition="new") | changes
        return verified_offer(found, evidence, URL, "http", "", "exact", intent["required"], plan["product_type"], name, product=intent)

    def test_trademarks_units_and_an_unstated_material_do_not_hold_back_a_match(self):
        for title in ("Stanley The Quencher H2.0 FlowState™ Tumbler 40 oz Rose Quartz", "Stanley Quencher® H2.0 FlowState Tumbler, Rose Quartz - 40oz",
                      "Stanley Quencher H2.0 FlowState Tumbler 40-Ounce Rose Quartz"):
            offer, reason = self.check(self.CUP, title)
            self.assertEqual(offer and offer["match"], "confirmed", (title, reason, offer and offer["missing"]))
            self.assertIn("Material not stated", offer["differences"])

    def test_a_renamed_colour_is_listed_for_the_shopper_to_check(self):
        title = "Stanley Quencher H2.0 FlowState Tumbler 40 oz Rose Quartz 2.0"
        for changes in ({}, {"variant_conflict": True, "conflicts": ["color"]}):  # However the page reader judged it.
            offer, reason = self.check(self.CUP, title, **changes)
            self.assertEqual(offer and offer["missing"], ["color"], reason)
            self.assertIn("Listed as Rose Quartz 2.0", offer["differences"])
        self.assertIsNone(self.check(self.CUP, title, variant_conflict=True, conflicts=["color", "size"])[0])

    def test_a_stated_difference_still_excludes_the_listing(self):
        self.assertIsNone(self.check(self.CUP, "Stanley Quencher H2.0 FlowState Leather Tumbler 40 oz Rose Quartz".replace("Leather", "Ceramic"))[0])
        # The reader calls a cosmetic's shade a colour.
        self.assertIsNone(self.check(self.BASE, "Maybelline Fit Me Matte + Poreless Liquid Foundation 30 ml (Toffee 330)",
                                     variant_conflict=True, conflicts=["color"])[0])

    def test_shade_words_match_in_any_order(self):
        offer, reason = self.check(self.BASE, "Maybelline Fit Me Matte + Poreless Liquid Foundation 30 ml (Warm Nude 128)")
        self.assertEqual(offer and offer["match"], "confirmed", reason or offer["missing"])


class ProductWordTests(unittest.TestCase):
    def test_kinds_and_people(self):
        self.assertEqual(category("Fuzzy Slippers Indoor House Shoes"), "slippers")
        self.assertEqual(category("Running Shoes"), "shoe")
        for text, expected in [("Womens Slippers", {"women"}), ("Men's Shoes", {"men"}), ("Women Kurta", {"women"}),
                               ("Unisex Bag", {"women", "men"}), ("Kids' Shoes", {"kids"}), ("Air fryer", set())]:
            self.assertEqual(audiences(text), expected, text)
        self.assertEqual(head_words("women's slippers"), ["slipper"])
        self.assertEqual(head_words("gym duffel bag"), ["duffel", "bag"])

    def test_sizes_compare_across_units(self):
        self.assertFalse(size_gap("40 oz", "Tumbler 1.18 L"))
        self.assertTrue(size_gap("5 Qt", "2.1-Quart"))
        self.assertIsNone(size_gap("5 Qt", "1700 W"))
        self.assertEqual(measures("no sizes here"), {})

    def test_included_parts_are_not_accessories(self):
        self.assertEqual(accessory_words("Duffel bag with adjustable strap"), set())
        self.assertEqual(accessory_words("Strap for duffel bag"), {"strap"})


class StoreLinkTests(unittest.TestCase):
    def test_results_after_a_long_menu_are_found_and_cheaper_ones_go_first(self):
        menu = "".join(f'<a href="/c/{n}">Menu {n}</a>' for n in range(700))
        html = (menu + '<a href="/en/ip/Warm-Slipper/4ODQ85C8DRFL?from=/search">Warm Slipper $54.00</a>'
                '<a href="/en/ip/Cozy-Slippers/5NX9LD3576DE">Cozy Slippers $19.99</a><a href="/en/ip/5NX9LD3576DE">Slippers</a><a href="/en/ip/Socks/6AB">Wool Socks $9</a>')
        links = listing_links(FakePage(html), "https://www.walmart.ca/en/search?q=slippers", ["slippers"], False,
                              any_word=True, budget=3419)
        self.assertEqual([link.split("/")[-1] for link in links], ["5NX9LD3576DE", "4ODQ85C8DRFL"])

    def test_one_address_per_product(self):
        self.assertEqual(product_url("https://www.amazon.ca/Some-Slipper/dp/B0C5378T7W/ref=sr_1_5?dib=x&keywords=y"),
                         "https://www.amazon.ca/dp/B0C5378T7W")
        self.assertEqual(product_url("https://www.flipkart.com/bag/p/itm123?pid=ABC&lid=L"), "https://www.flipkart.com/bag/p/itm123?pid=ABC")
        self.assertEqual(product_url("https://shop.example/p/1?v=2"), "https://shop.example/p/1?v=2")

    def test_directory_fits_the_market_product_and_mode(self):
        hosts = lambda *args, **kw: [host_of(url) for url in stores.store_search_pages(*args, **kw)]
        self.assertIn("nykaa.com", hosts("INR", "exact", "x", "liquid foundation"))
        self.assertNotIn("nykaa.com", hosts("INR", "similar", "x", "office chair"))
        self.assertEqual(hosts("USD", "used", "iphone", "smartphone")[0], "newegg.com")
        self.assertEqual({url.split("=")[-1] for url in stores.store_search_pages("INR", "used", "iphone 13", "smartphone")},
                         {"iphone+13", "refurbished+iphone+13"})  # Refurbished-only stores need no extra word.
        self.assertNotIn("walmart.ca", hosts("CAD", "similar", "x", "slippers", skip={"walmart.ca"}))
        for currency, host, url, kinds, modes in stores.DIRECTORY:
            self.assertIn("{query}", url)
            self.assertEqual(host_of(clean_url(url.replace("{query}", "x"))), host)


class PageSignalTests(unittest.TestCase):
    def offer(self, body, heading="<h1>Acme Phone X 5G (Navy, 256 GB)</h1>", stock="unknown"):
        evidence = page_evidence(FakePage(f"{heading}<p>₹77,999</p>{body}"), URL, ITEM)
        return verified_offer(row(stock=stock, condition="unknown"), evidence, URL, "http", "")[0]

    def test_a_working_add_button_means_in_stock(self):
        for body, stock in [("<button>Add to basket</button>", "in_stock"),
                            ("<input type='submit' id='add-to-cart-button' value='Add to Cart'>", "in_stock"),
                            ("<button disabled>Add to cart</button><p>Sold out</p>", "out_of_stock"),
                            ("<button disabled>Add to basket Loading...</button>", "unknown"),
                            ("<button disabled>Sold out</button><h2>You may like</h2><button>Add to cart</button>", "out_of_stock"),
                            ("<button aria-disabled='true'>Add to cart</button><button>Add to cart</button>", "unknown"),
                            ("<button>Add to cart</button><p>Notify me</p>", "unknown"), ("", "unknown")]:
            self.assertEqual(self.offer(body)["stock"], stock, body)
            if "disabled" in body and stock == "unknown":  # The reader's opinion doesn't outrank a disabled button either.
                self.assertEqual(self.offer(body, stock="in_stock")["stock"], stock, body)

    def test_menu_links_do_not_make_an_item_second_hand(self):
        for body, assumed in [("<p>Deals & Second-hand</p>", True), ("<p>Open box delivery available</p>", True),
                              ("<p>This unit is second-hand</p>", False), ("<p>Open box unit</p>", False)]:
            self.assertEqual(self.offer(body)["conditionAssumed"], assumed, body)

    def test_the_product_title_beats_other_headings(self):
        offer = self.offer("", "<h1>Add to your order</h1><h1 id='productTitle'>Acme Phone X 5G (Navy, 256 GB)</h1>")
        self.assertEqual(offer["title"], "Acme Phone X 5G (Navy, 256 GB)")


class DollarTests(unittest.TestCase):
    def test_a_plain_dollar_price_follows_the_stores_country(self):
        for url, currency, text, allowed in [
            ("https://www.walmart.ca/en/ip/1", "CAD", "Now $19.00 was $25.00", True),
            ("https://smallshoes.ca/products/x", "CAD", "$29.90", True),
            ("https://ca.stanley1913.com/products/x", "CAD", "$29.90", True),
            ("https://www.ae.com/ca/en/p/x", "CAD", "$29.90", True),
            ("https://store.com/en-ca/products/x", "CAD", "$29.90", True),
            ("https://smallshoes.ca/products/x", "CAD", "US $29.90", False),
            ("https://smallshoes.com/products/x", "CAD", "$29.90", False),
            ("https://cosori.com/products/x", "USD", "Now $89.99", True),
            ("https://smallshoes.ca/products/x", "USD", "$29.90", False),
            ("https://store.com/en-ca/products/x", "USD", "$29.90", False),
            ("https://ca.store.com/products/x", "USD", "$29.90", False),
            ("https://store.com/products/x", "USD", "$29.90 AUD", False),
            ("https://store.com/products/x", "USD", "A$29.90", False),
            ("https://store.com/products/x", "CAD", "USD / CAD / GBP $29.90", False),
            ("https://store.com/products/x", "CAD", "All prices are in Canadian dollars. $29.90", True),
            ("https://store.com/products/x", "CAD", "$29.90 CAD", True),
            ("https://store.com/products/x", "USD", "USD / CAD / GBP $29.90", True),
            ("https://store.com/products/x", "USD", "Prices shown in AUD. $29.90", False),
            ("https://smallshoes.ca/products/x", "CAD", "$29.90 USD", False),
            ("https://store.com/products/x", "GBP", "$29.90", False)]:
            self.assertEqual(allows_bare_dollars(url, currency, text), allowed, (url, currency, text))

    def test_the_page_or_its_data_can_overrule_a_plain_dollar_price(self):
        def offer(url, currency, body):
            evidence = page_evidence(FakePage(f"<h1>Acme Phone X 5G (Navy, 256 GB)</h1><p>$299.00</p>{body}"), url, ITEM | {"currency": currency})
            return verified_offer(row(price_inr=299, price_text="$299.00", mrp_inr=None), evidence, url, "http", "", currency=currency)[0]
        data = ('<script type="application/ld+json">{"@type":"Product","name":"Acme Phone X 5G (Navy, 256 GB)",'
                '"offers":{"@type":"Offer","price":"299.00","priceCurrency":"%s"}}</script>')
        for url, currency, body, shown in [
            ("https://smallphones.ca/products/x", "CAD", "", True),
            ("https://smallphones.ca/products/x", "CAD", data % "USD", False),
            ("https://smallphones.com/products/x", "USD", data % "CAD", False),
            ("https://smallphones.com/products/x", "USD", "<p>All prices are in Australian dollars</p>", False),
            ("https://smallphones.com/products/x", "USD", "<p>USD / CAD / GBP</p>", True),
            ("https://smallphones.com/products/x", "CAD", "<p>USD / CAD / GBP</p>", False)]:
            self.assertEqual(bool(offer(url, currency, body)), shown, (url, currency, body))


class StoreAccessTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        reset_caches()

    async def allowed(self):
        deny = httpx.MockTransport(lambda _: httpx.Response(200, text="User-agent: *\nDisallow: /"))
        async with httpx.AsyncClient(transport=deny) as client:
            return await LiveRun(ITEM).allowed(client, URL)

    async def test_robots_is_skipped_only_when_the_operator_confirms_permission(self):
        with patch.dict("os.environ", {"CARTFOLIO_STORES_PERMITTED": ""}):
            self.assertFalse(await self.allowed())
            self.assertEqual(LiveRun(ITEM).store_searches("phone", {}), [])
        with patch.dict("os.environ", {"CARTFOLIO_STORES_PERMITTED": "1"}):
            self.assertTrue(await self.allowed())
            self.assertTrue(LiveRun(ITEM).store_searches("phone", {}))

    async def test_amazon_is_asked_for_the_carts_currency(self):
        seen = {}

        async def get(url, **options):
            seen[host_of(url)] = options.get("cookies")
            return FakePage("<h1>Acme Phone X</h1>", url=url)

        run = LiveRun(ITEM | {"store": "amazon-us"})
        with patch.dict("os.environ", {"CARTFOLIO_STORES_PERMITTED": "1"}), \
                patch("shopping_agent.live_prices.public_host", new=AsyncMock(return_value=True)), \
                patch("scrapling.fetchers.AsyncFetcher.get", side_effect=get):
            for url in ("https://www.amazon.com/dp/B0CNY1F31S", "https://notamazon.example/p/1"):
                await run.static_page(url, None, None)
        self.assertEqual(seen, {"amazon.com": {"i18n-prefs": "USD"}, "notamazon.example": None})

    async def test_a_refusing_store_is_dropped_after_two_pages_and_never_retried_in_a_browser(self):
        opened = []

        async def refuse(url, **_):
            opened.append(url)
            page = FakePage("<h1>Access denied</h1>", url=url)
            page.status = 403
            return page

        run = LiveRun(ITEM)
        with patch.dict("os.environ", {"CARTFOLIO_STORES_PERMITTED": "1"}), \
                patch("shopping_agent.live_prices.public_host", new=AsyncMock(return_value=True)), \
                patch.object(run, "browser_session", new=AsyncMock(side_effect=AssertionError("no browser"))), \
                patch("scrapling.fetchers.AsyncFetcher.get", side_effect=refuse):
            for n in range(8):
                run.spawn(f"https://shop.example/p/{n}", None)
            await asyncio.gather(*run.tasks)
        self.assertEqual(len(opened), 2)


BEST_BUY = (r"""<script>self.__next_f.push([1,"{\"skuId\":\"6611536\",\"fulfillmentOptions\":{\"buttonStates\":[{\"buttonState\":\"ADD_TO_CART\",
\"__typename\":\"ButtonState\",\"condition\":\"NEW\"}]},\"brand\":\"JBL\",\"primaryImage\":{\"piscesHref\":\"https://pisces.bbystatic.com/a.jpg\"},
\"name\":{\"short\":\"JBL - Vibe Beam 2 Noise Cancelling Earbuds - Black\"},\"pdpUrl\":\"https://www.bestbuy.com/product/jbl-vibe-beam-2/J7L/sku/6611536\",
\"price\":{\"customerPrice\":39.95,\"skuId\":\"6611536\"}}"])</script><h1>wireless earbuds</h1>""".replace(",\n", ",")
            + r"""{\"price\":{\"customerPrice\":12.5,\"skuId\":\"999\"}}""")


class ResultsPageTests(unittest.IsolatedAsyncioTestCase):
    def test_reads_only_products_a_results_page_describes_in_full(self):
        self.assertEqual(stores.listed_products("bestbuy.com", BEST_BUY), [{
            "url": "https://www.bestbuy.com/product/jbl-vibe-beam-2/J7L/sku/6611536", "sku": "6611536", "brand": "JBL",
            "name": "JBL - Vibe Beam 2 Noise Cancelling Earbuds - Black", "price": "39.95", "currency": "USD",
            "image": "https://pisces.bbystatic.com/a.jpg", "in_stock": True}])
        self.assertEqual(stores.listed_products("shop.example", BEST_BUY), [])

    def test_a_result_never_borrows_its_neighbours_details(self):
        first = BEST_BUY.split('</script>')[0]
        second = (first.replace("6611536", "777").replace("39.95", "89.99").replace("JBL - Vibe Beam 2", "Sony - WF-C710N")
                  .replace("jbl-vibe-beam-2", "sony-wf-c710n-earbuds"))
        def read(html):
            return [(e["sku"], e["price"], e["in_stock"], e["name"][:4]) for e in stores.listed_products("bestbuy.com", first + html)]
        jbl = ("6611536", "39.95", True, "JBL ")
        self.assertEqual(read(second), [jbl, ("777", "89.99", True, "Sony")])
        self.assertEqual(read(second.replace("ADD_TO_CART", "NOT_AVAILABLE")), [jbl, ("777", "89.99", False, "Sony")])
        self.assertEqual(read(second.replace('\\"condition\\":\\"NEW\\"', '\\"condition\\":\\"EXCELLENT\\"')), [jbl])  # Only open-box stock.
        self.assertEqual(read(second.replace('\\"short\\"', '\\"long\\"')), [jbl])
        self.assertEqual(read(second.replace("sony-wf-c710n-earbuds", "bose-quietcomfort-ultra")), [jbl])

    async def test_queues_matching_listings_with_their_own_price_and_stock(self):
        run = LiveRun({"store": "amazon-us", "name": "Anker Soundcore P40i Wireless Earbuds", "quantity": 1}, "similar")
        run.product_type, run.type_words = "wireless earbuds", ["earbuds"]
        self.assertTrue(run.read_results(FakePage(BEST_BUY), "https://www.bestbuy.com/site/searchpage.jsp?st=earbuds", None))
        url, evidence, _, _ = run.extract_queue.get_nowait()
        self.assertEqual(url, "https://www.bestbuy.com/product/jbl-vibe-beam-2/J7L/sku/6611536")
        self.assertTrue(evidence["product_page"] and evidence["has_price"])
        self.assertEqual((evidence["ld_offers"][0]["amount"], evidence["ld_offers"][0]["stock"], evidence["buy_button"]), (3995, "in_stock", "add"))
        self.assertTrue(run.extract_queue.empty())

    async def test_a_refurbished_result_is_never_called_new(self):
        run = LiveRun({"store": "amazon-us", "name": "JBL Vibe Beam 2 Earbuds", "quantity": 1}, "similar")
        run.product_type, run.type_words = "wireless earbuds", ["earbuds"]
        page = FakePage(BEST_BUY.replace("JBL - Vibe", "JBL - Geek Squad Refurbished Good - Vibe"))
        run.read_results(page, "https://www.bestbuy.com/site/searchpage.jsp?st=earbuds", None)
        self.assertEqual(run.extract_queue.get_nowait()[1]["ld_offers"][0]["condition"], "refurbished")

    def test_a_link_to_used_offers_does_not_make_a_new_listing_used(self):
        def verdict(line):
            page = FakePage(f"<h1>Anker Soundcore P30i Wireless Earbuds</h1><p>$27.99</p><p>{line}</p><button>Add to cart</button>")
            url = "https://www.amazon.com/dp/B0CRTYZG5C"
            evidence = page_evidence(page, url, {"name": "earbuds", "currency": "USD"})
            evidence["focus"] = f"Anker Soundcore P30i Wireless Earbuds\n$27.99\n{line}\nAdd to cart"
            return verified_offer(row(title="Anker Soundcore P30i Wireless Earbuds", price_inr=27.99, price_text="$27.99", condition="new", same_model=False,
                                      same_type=True), evidence, url, "http", "amazon.com", "similar", {}, generic="earbuds", target="Jabra Elite 4 Earbuds", currency="USD")
        self.assertEqual(verdict("Used: Good")[1], "Used or refurbished listing")
        self.assertEqual(verdict("Renewed (3) from\nRenewed\nVisit the Renewed Store")[1], "Used or refurbished listing")
        offer, reason = verdict("Used (3) from")
        self.assertIsNone(reason)
        self.assertNotIn(offer["condition"], ("used", "refurbished"))
        self.assertIsNone(verdict("or\nOPEN BOX\n$21.50")[1])
        self.assertEqual(verdict("OPEN BOX\n$27.99")[1], "Used or refurbished listing")
        self.assertEqual(verdict("Used (3) from\nNew (12) from")[0]["condition"], "new")

    def test_bluetooth_and_wireless_are_the_same_connection(self):
        product = {"type": "earbuds"}
        for value, title in (("Bluetooth", "Sony True Wireless Earbuds"), ("Bluetooth 5.3", "JBL Wireless Earbuds"), ("Wireless", "Bose Bluetooth Earbuds")):
            for mode in ("similar", "exact"):
                self.assertIsNone(assess("earbuds", title, {"connection": value}, mode, product, True, True)[1], (value, title, mode))
        self.assertEqual(assess("earbuds", "Sony Wired Earbuds", {"connection": "Bluetooth"}, "similar", product, False, True)[1], "Different connection: Wired")

    async def test_waits_until_a_store_has_drawn_its_results(self):
        run = LiveRun(ITEM)
        page = AsyncMock()
        page.evaluate = AsyncMock(side_effect=[False, RuntimeError("navigating"), True])
        with patch("shopping_agent.live_prices.asyncio.sleep", new=AsyncMock()):
            self.assertIs(await run.wait_for_content(True)(page), page)
        self.assertEqual(page.evaluate.await_count, 3)

    def test_a_product_link_that_repeats_the_search_is_still_a_product(self):
        page = FakePage('<a href="/en/25-29-gaming-monitors/272516/aoc-q27g42ze-27-ips-240hz-gaming-monitor.html?s=gaming monitor">AOC 27" Gaming Monitor</a>'
                        '<a href="/en/search?s=monitor+arm">Monitor arms</a>')
        self.assertEqual(len(listing_links(page, "https://www.canadacomputers.com/en/search?s=gaming+monitor", ["monitor"], any_word=True, currency="CAD")), 1)

    def test_searches_best_buy_and_stores_like_it(self):
        hosts = lambda currency, product: [host_of(url) for url in stores.store_search_pages(currency, "similar", "x", product)]
        self.assertIn("bestbuy.com", hosts("USD", "wireless earbuds"))
        self.assertTrue({"bestbuy.ca", "canadacomputers.com", "amazon.ca", "walmart.ca"} <= set(hosts("CAD", "gaming monitor")))
        self.assertIn("canadiantire.ca", hosts("CAD", "air fryer"))
        self.assertIn("ulta.com", hosts("USD", "mascara"))
        self.assertNotIn("bestbuy.com", hosts("USD", "women's slippers"))


if __name__ == "__main__":
    unittest.main()
