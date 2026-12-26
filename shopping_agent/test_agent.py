import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from .browser import Fetcher, browser_session, checked_url
from .offers import KEYS, compare, compatible_titles, matches, parse_offers
from .providers import AgentError, Budget, Providers
from .research import research, validate_result, write_csv
from .live_prices import LiveRun
from .service import app

HOST = "shop.example"
URL = f"https://{HOST}/phone"
EVIDENCE = f"https://{HOST}/about"
MERCHANT = {"kind": "retailer", "seller": "Trusted store", "evidence_url": EVIDENCE, "verification": "Vetted retailer"}
TITLE = "Acme Phone X Ultra Silver 256 GB"
IDENTITY = dict.fromkeys(KEYS, "") | {"brand": "Acme", "model": "Phone X Ultra", "color": "Silver", "storage": "256 GB"}


def markup(**changes):
    offer = {"@type": "Offer", "priceCurrency": "INR", "price": "12345.50",
             "availability": "https://schema.org/InStock", "itemCondition": "https://schema.org/NewCondition"}
    data = {"@type": "Product", "name": TITLE, "offers": offer | changes}
    return '<script type="application/ld+json">' + json.dumps(data) + "</script>"


class AgentTests(unittest.TestCase):
    def test_restrict_domains_ports_and_private_dns(self):
        for url in ("http://shop.example", "https://shop.example:443", "https://shop.example.evil.test"):
            with self.assertRaises(AgentError):
                checked_url(url, {HOST})
        with patch("socket.getaddrinfo", return_value=[(0, 0, 0, "", ("127.0.0.1", 443))]):
            with self.assertRaisesRegex(AgentError, "public internet"):
                Fetcher({HOST}, Budget(3, 2)).request(URL)

    def test_offers_require_signed_up_seller_price_condition_and_stock(self):
        offers = parse_offers(markup(), URL, MERCHANT)
        self.assertEqual(offers[0]["pricePaise"], 1234550)
        self.assertIsNone(offers[0]["shippingPaise"])
        for changes in ({"priceCurrency": "USD"}, {"availability": "OutOfStock"}, {"itemCondition": "UsedCondition"},
                        {"description": "Coupon required"}, {"url": "https://unknown.example/item"},
                        {"seller": {"name": "Spoof seller"}}):
            self.assertFalse(parse_offers(markup(**changes), URL, MERCHANT))
        market = {"kind": "marketplace", "sellers": {"known": MERCHANT | {"verification": "Platform verified seller"}}}
        self.assertFalse(parse_offers(markup(seller={"name": "Trusted store", "@id": "unverified"}), URL, market))
        self.assertTrue(parse_offers(markup(seller={"name": "Trusted store", "@id": "known"}), URL, market))

    def test_variant_guards_reject_other_capacity_accessory_and_pack(self):
        self.assertTrue(matches(IDENTITY, IDENTITY))
        for attr, value in (("storage", "512 GB"), ("color", "Black"), ("pack", "2 pack")):
            self.assertFalse(matches(IDENTITY, IDENTITY | {attr: value}))
        self.assertFalse(compatible_titles(TITLE, "Acme protective case for Phone X Ultra Silver 256 GB", None))
        self.assertFalse(compatible_titles(TITLE, "Acme Phone X Silver 256 GB", None))

    def test_compare_independently_reads_offer_and_deduplicates(self):
        def transport(request):
            if request.url.host == "api.search.brave.com":
                return httpx.Response(200, json={"web": {"results": [{"url": URL}, {"url": URL}]}})
            body = json.loads(request.content)
            identity_count = len(json.loads(body["contents"][0]["parts"][0]["text"]))
            return httpx.Response(200, json={"candidates": [{"content": {
                "parts": [{"text": json.dumps([IDENTITY] * identity_count)}]}}]})

        budget = Budget(8, 8)
        fetcher = Fetcher({HOST}, budget)
        with httpx.Client(transport=httpx.MockTransport(transport)) as client, \
                patch.object(fetcher, "page", return_value=markup()) as page:
            result = compare({"name": TITLE, "variant": "Silver", "url": None},
                             Providers(budget, client, "test-gemini", "test-brave"), fetcher, {HOST: MERCHANT})
        page.assert_called_once_with(URL)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["offers"][0]["evidenceUrl"], EVIDENCE)

    def test_research_rejects_unseen_links_and_escapes_csv_formulas(self):
        report = validate_result(json.dumps({"summary": "", "rows": [
            {"source_url": URL, "evidence": "direct source evidence", "name": "=1+1"},
            {"source_url": EVIDENCE, "evidence": "wrong page evidence", "name": "Unverified"},
        ]}), {URL: ["direct source evidence on the page"]})
        self.assertEqual(len(report["rows"]), 1)
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "report.csv"
            write_csv(path, report["rows"])
            self.assertIn("'=1+1", path.read_text(encoding="utf-8-sig"))

    def test_http_agent_auth(self):
        with patch.dict("os.environ", {"CARTFOLIO_AGENT_TOKEN": "a" * 32, "GEMINI_API_KEY": "", "BRAVE_SEARCH_API_KEY": ""}):
            client = TestClient(app)
            body = {"store": "flipkart", "name": TITLE}
            self.assertEqual(client.post("/compare", json=body).status_code, 401)
            self.assertEqual(client.post("/compare", json=body, headers={"Authorization": "Bearer " + "a" * 32}).status_code, 503)

    def test_nykaa_comparison_passes_the_selected_shade_and_size(self):
        item = {
            "store": "nykaa",
            "name": "Lakme Ice Ceramide Lip IV Cold Pressed Lip Balm",
            "variant": "Berry Boost · 8ml",
            "url": "https://www.nykaa.com/lakme-ice-ceramide-lip-iv-cold-pressed-lip-balm/p/30418457?skuId=29182928",
        }
        headers = {"Authorization": "Bearer " + "a" * 32, "Accept": "application/x-ndjson"}
        final = {"type": "done", "checked": 0, "found": 0}
        with patch.dict("os.environ", {"CARTFOLIO_AGENT_TOKEN": "a" * 32, "CARTFOLIO_AI_PROVIDER": "gemini",
                                      "GEMINI_API_KEY": "test"}), \
                patch("shopping_agent.service.live_price_events", return_value=iter([json.dumps(final) + "\n"])) as events:
            response = TestClient(app).post("/compare", json=item | {"mode": "exact"}, headers=headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), final)
        events.assert_called_once_with(item, "exact", None, False)

    def test_aliexpress_stream_uses_the_cart_currency_and_market(self):
        item = {
            "store": "web:aliexpress.com", "name": "Fishing Reel", "variant": "Left hand",
            "url": "https://www.aliexpress.com/item/1005009867517367.html",
            "pricePaise": 8396, "priceCurrency": "CAD",
            "market": {"country": "CA", "name": "Canada", "timeZone": "America/Toronto"},
        }
        headers = {"Authorization": "Bearer " + "a" * 32, "Accept": "application/x-ndjson"}
        final = {"type": "done", "checked": 0, "found": 0}
        with patch.dict("os.environ", {"CARTFOLIO_AGENT_TOKEN": "a" * 32, "CARTFOLIO_AI_PROVIDER": "gemini",
                                      "GEMINI_API_KEY": "test"}), \
                patch("shopping_agent.service.live_price_events", return_value=iter([json.dumps(final) + "\n"])) as events:
            response = TestClient(app).post("/compare", json=item, headers=headers)
        self.assertEqual(response.status_code, 200)
        events.assert_called_once_with(item, "exact", None, False)
        run = LiveRun(events.call_args.args[0])
        self.assertEqual((run.market, run.currency, run.locale, run.time_zone), ("Canada", "CAD", "en-CA", "America/Toronto"))


class BrowserTests(unittest.TestCase):
    def test_function_calls_use_chromium_to_follow_source_pages(self):
        class Fixture(Fetcher):
            def page(self, url):
                self.budget.spend()
                if url.endswith("/next"):
                    return b"<p>Trusted documented fact.</p>"
                return b'<a href="/next">Next source</a>'

        def action(name, args):
            return {"role": "model", "parts": [{"functionCall": {"name": name, "args": args}}]}

        responses = [
            action("search_web", {"query": "shop"}),
            action("open_page", {"url": URL}),
            action("follow_link", {"index": 0}),
            action("scroll_page", {"pixels": 300}),
            {"role": "model", "parts": [{"text": json.dumps({"summary": "One source.", "rows": [
                {"source_url": f"https://{HOST}/next", "evidence": "Trusted documented fact."}]})}]},
        ]
        from unittest.mock import Mock
        providers = Mock()
        providers.search.return_value = [URL]
        providers.gemini.side_effect = responses
        with browser_session(Fixture({HOST}, Budget(20, 4))) as browser:
            result = research("Find one documented fact", browser, providers)
        self.assertEqual(len(result["rows"]), 1)
        self.assertFalse(result["partial"])


if __name__ == "__main__":
    unittest.main()

