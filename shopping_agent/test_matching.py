"""Cases from live runs where good offers were demoted or a single slow page spoiled the result."""
import unittest

from .live_prices import LiveRun, page_evidence, presumed_new, reset_caches, verified_offer
from .products import assess, contains, profile, selected_options, suffixed_code
from .test_live_prices import FakePage, ITEM, URL, page, row
from .test_quality import NAMED, ld, offer

SONY = "Sony WH-1000XM5 Wireless Noise Cancelling Headphones, Black"
DUFFEL = "Nike Brasilia Training Duffel Bag (Medium, 41L)"


class ModelNumberTests(unittest.TestCase):
    def test_hyphens_in_model_numbers_do_not_matter(self):
        for text, value in [("WH1000XM5/B", "WH-1000XM5"), ("Sony WH-1000XM5", "WH1000XM5"),
                            ("Samsung SMS931B", "SM-S931B"), ("Sony WH 1000XM5", "WH-1000XM5")]:
            self.assertTrue(contains(text, value), (text, value))

    def test_different_models_and_ranges_stay_different(self):
        for text, value in [("WH1000XM4", "WH-1000XM5"), ("WF1000XM5", "WH-1000XM5"), ("WH1000XM5B", "WH-1000XM5"),
                            ("Acme Phone X 2 Pack", "Phone X2"), ("Ages 5-6", "56"), ("T Shirt", "T-Shirt XL2"),
                            ("Galaxy S25", "Galaxy S2"), ("", "S25"), ("S25", "")]:
            self.assertFalse(contains(text, value), (text, value))

    def test_unhyphenated_bluetooth_listing_is_the_same_headphones(self):
        plan = {"brand": "Sony", "model": "WH-1000XM5", "model_number": "WH-1000XM5", "color": "Black"}
        intent = profile(SONY, plan, "exact")
        review, problem = assess(SONY, "Sony Over-Ear Bluetooth Headphones - Black (WH1000XM5/B)", intent["required"],
                                 "exact", intent, True)
        self.assertIsNone(problem)
        self.assertEqual(review["missing"], [])
        review, _ = assess(SONY, "Sony Bluetooth Headphones - Black (WH1000XM4/B)", intent["required"], "exact", intent, True)
        self.assertIn("model", review["missing"])


    def test_only_a_single_selected_option_counts(self):
        for text, expected in [("Color :  Black", ["Black"]), ("Choose Your Colour: Black\n| Colour | Black |", ["Black"]),
                               ("Color: Black, Silver", []), ("Color: Black\nColor: Pink", []), ("Colour: Select", []),
                               ("Black", []), ("Size: Size guide", [])]:
            self.assertEqual(selected_options(text), expected, text)

    def test_a_colour_letter_on_a_long_code_needs_the_page_to_name_the_plain_code(self):
        self.assertTrue(suffixed_code("WH-1000XM5", "Sony Headphones (WH1000XM5B)", "Sony WH1000XM5 Headphones"))
        for model, heading, name in [("WH-1000XM5", "Sony Headphones (WH1000XM5B)", "Sony Headphones"),
                                     ("WH-1000XM5", "Sony WH1000XM4C", "Sony WH1000XM5"),
                                     ("iPhone 16", "Apple iPhone 16e", "Apple iPhone 16"), ("S25", "Galaxy S25E", "Galaxy S25")]:
            self.assertFalse(suffixed_code(model, heading, name), (model, heading))

    def listing(self, html, price, url="https://shop.example/product/headphones"):
        plan = {"brand": "Sony", "model": "WH-1000XM5", "model_number": "WH-1000XM5", "color": "Black"}
        intent = profile(SONY, plan, "exact")
        evidence = page_evidence(FakePage(html), url, {"name": SONY, "currency": "CAD"})
        found = row(price_inr=price, price_text=f"CAD {price}", condition="unknown")
        return verified_offer(found, evidence, url, "http", "", "exact", intent["required"], False, SONY, "CAD", intent)[0]

    def test_listings_from_the_live_run_are_confirmed(self):
        brand_store = self.listing("<h1>Sony WH1000XM5/B</h1><p>Color : Black</p><p>CAD 349.99</p><p>Add to cart</p>", 349.99)
        self.assertEqual(brand_store["match"], "confirmed", brand_store["missing"])
        name = "<meta property='og:title' content='Sony WH1000XM5 Wireless Headphones - Black'>"
        retailer = (name + "<h1>Sony Bluetooth Headphones - Black (WH1000XM5B)</h1><p>CAD 348.00</p><p>Add to cart</p>")
        result = self.listing(retailer + "<p>Open box available CAD 328.00</p>", 348)
        self.assertEqual((result["match"], result["conditionAssumed"]), ("confirmed", True), result["missing"])
        for page_text in ("<p>Open box available CAD 348.00</p>", "<p>This is an open box unit</p>"):
            self.assertIn("condition", self.listing(retailer + page_text, 348)["missing"], page_text)


class ConditionTests(unittest.TestCase):
    def verify(self, extra="", url=URL, **options):
        markup = ld([offer(77999, "Navy 256 GB", availability="InStock", **options.pop("ld", {}))])
        evidence = page_evidence(page("<p>₹77,999</p>" + extra, markup), url, ITEM)
        return verified_offer(row(**options.pop("row", {})), evidence, url, "http", "", named=NAMED, **options)[0]

    def test_retailer_silence_about_condition_is_labelled_and_usable(self):
        result = self.verify()
        self.assertEqual((result["condition"], result["conditionAssumed"], result["match"]), ("unknown", True, "confirmed"))

    def test_stated_condition_is_not_an_assumption(self):
        result = self.verify(ld={"itemCondition": "NewCondition"})
        self.assertEqual((result["condition"], result["conditionAssumed"]), ("new", False))

    def test_marketplaces_and_second_hand_hints_must_state_the_condition(self):
        for url in ("https://www.ebay.ca/itm/123", "https://www.poshmark.ca/listing/phone-1", "https://m.olx.in/item/phone-1",
                    "https://refurbkart.example/product/phone"):
            result = self.verify(url=url)
            self.assertEqual((result["match"], result["conditionAssumed"]), ("needs_confirmation", False), url)
            self.assertIn("condition", result["missing"])
        for hint in ("<p>Certified refurbished units ship today</p>", "<p>Grade A unit</p>",
                     "<p>Pre-owned phone</p>", "<p>Condition: see photos</p>"):
            self.assertIn("condition", self.verify(hint)["missing"], hint)

    def test_second_hand_words_outside_the_page_text_count_too(self):
        clean = {"url": URL, "heading": "Acme Phone X", "og": "", "label": "Navy 256 GB"}
        for change in ({"url": "https://shop.example/refurbished-acme-phone-x/p/1"}, {"heading": "Acme Phone X Renewed"},
                       {"og": "Pre-owned Acme Phone X"}, {"label": "Navy 256 GB Open Box"}, {}):
            use = clean | change
            evidence = {"focus": "Add to cart", "title": "", "heading": use["heading"], "og_title": use["og"]}
            found = presumed_new(use["url"], evidence, [{"label": use["label"], "seller": ""}], 7_799_900, "INR")
            self.assertEqual(found, not change, change)

    def test_part_numbers_match_across_punctuation_but_not_across_colours(self):
        for source, mpn, allowed in [("WH-1000XM5", "WH1000XM5/B", True), ("WH1000XM5/B", "WH-1000XM5", True),
                                     ("WH1000XM5/B", "WH1000XM5/S", False), ("WH-1000XM5", "WH-1000XM4", False)]:
            markup = ld([offer(77999, "Navy 256 GB")], mpn=mpn)
            evidence = page_evidence(page("<p>₹77,999</p>", markup), URL, ITEM)
            product = {"brand": "Acme", "source_number": source}
            result, reason = verified_offer(row(), evidence, URL, "http", "", named=NAMED, product=product)
            self.assertEqual(result is not None, allowed, (source, mpn, reason))

    def test_used_mode_never_assumes(self):
        self.assertIsNone(self.verify(mode="used"))


class BagSizeTests(unittest.TestCase):
    def check(self, title, plan_size, conflicts=()):
        plan = {"brand": "Nike", "product_type": "training duffel bag", "size": plan_size, "dimensions": "41L"}
        intent = profile(DUFFEL, plan, "similar")
        evidence = page_evidence(FakePage(f"<h1>{title}</h1><p>₹2,499</p><p>Add to cart</p>"), URL, {"name": DUFFEL})
        found = row(price_inr=2499, same_model=False, variant_conflict=bool(conflicts), conflicts=list(conflicts),
                    page_product_type="duffel bag")
        return verified_offer(found, evidence, URL, "http", "", "similar", intent["required"] | intent["preferred"],
                              "training duffel bag", DUFFEL, product=intent)

    def test_close_capacities_match_however_the_plan_writes_the_size(self):
        for plan_size in ("Medium, 41L", "Medium", "41L", ""):
            for title in ("Puma Training Duffel Bag 40L", "Adidas Training Duffel Bag 45 L"):
                result, reason = self.check(title, plan_size, ["size"])
                self.assertIsNotNone(result, (plan_size, title, reason))
                self.assertEqual(result["match"], "confirmed", result["missing"])

    def test_far_or_unstated_capacities_are_not_confirmed(self):
        far = self.check("Puma Training Duffel Bag 60L", "Medium, 41L", ["size"])[0]
        self.assertEqual((far["match"], far["missing"]), ("needs_confirmation", ["capacity"]))
        self.assertIn("60L instead of 41L", far["differences"])
        self.assertIn("capacity", self.check("Puma Training Duffel Bag", "Medium, 41L", ["size"])[0]["missing"])

    def test_clothing_and_shoe_sizes_stay_strict(self):
        self.assertEqual(profile("Brand Running Shoes UK 9", {}, "similar")["required"]["size"], "UK 9")


class PartialRunTests(unittest.TestCase):
    def setUp(self):
        reset_caches()

    def run_with(self, opened, missed, confirmed=0, partial=False):
        run = LiveRun(ITEM)
        run.seen = {f"https://s{i}.example/p/1" for i in range(opened)}
        run.missed, run.partial, run.offers = missed, partial, 1
        run.verified_sellers = {f"s{i}.example" for i in range(confirmed)}
        return run

    def test_a_few_slow_pages_do_not_make_a_run_partial(self):
        for opened, missed, expected in [(24, 1, False), (24, 6, False), (24, 7, True), (1, 1, True), (0, 0, False)]:
            self.assertEqual(self.run_with(opened, missed).summary()["partial"], expected, (opened, missed))
        self.assertTrue(self.run_with(24, 0, partial=True).summary()["partial"])

    def test_partial_runs_replay_only_with_several_confirmed_stores(self):
        for confirmed, replayed in [(2, False), (3, True)]:
            reset_caches()
            run = self.run_with(24, 0, confirmed, partial=True)
            run.remember(run.summary())
            again = LiveRun(ITEM)
            self.assertEqual(again.replay(), replayed)
            if replayed:
                self.assertTrue(again.log[-1]["partial"])


if __name__ == "__main__":
    unittest.main()
