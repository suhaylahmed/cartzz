import hmac
import json
import os
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from scrapling.parser import Selector

from .browser import Fetcher, checked_url
from .live_prices import catalog_url, clean_url, listing_links, live_price_events, page_evidence, price_market, product_words
from .offers import compare, compare_steps
from .providers import AgentError, Budget, Providers

load_dotenv()
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


class Item(BaseModel):
    model_config = ConfigDict(extra="forbid")
    store: Literal["amazon", "flipkart", "myntra", "nykaa", "adidas", "nike", "reebok", "puma", "culture-circle",
                   "shopsy", "amazon-us", "ebay", "ozon", "desertcart", "meesho", "temu"]
    name: str = Field(min_length=1, max_length=220)
    variant: str | None = Field(default=None, max_length=120)
    url: str | None = Field(default=None, max_length=550)
    # Live price agent only: which search to run, and the shopper's own search wording if they edited it.
    mode: Literal["exact", "similar", "used"] = "exact"
    query: str | None = Field(default=None, min_length=2, max_length=200)
    fresh: bool = False  # Skip a recent result for the same search ("Try again").


class ProductLink(BaseModel):
    model_config = ConfigDict(extra="forbid")
    url: str = Field(min_length=1, max_length=2000)
    title: str = Field(min_length=1, max_length=300)


def require_token(authorization):
    secret = os.getenv("CARTFOLIO_AGENT_TOKEN", "")
    if len(secret) < 32 or not hmac.compare_digest(authorization.encode(), ("Bearer " + secret).encode()):
        raise HTTPException(status_code=401, detail="Unauthorized.")


def merchant_registry():
    path = os.getenv("COMPARE_MERCHANTS_FILE")
    if not path:
        raise AgentError("Configure an approved merchant registry.")
    try:
        entries = json.loads(Path(path).read_text(encoding="utf-8"))
        if not isinstance(entries, dict):
            raise ValueError()
        approved = {}
        for host, source in entries.items():
            if source.get("approved") is not True:
                continue
            if checked_url(f"https://{host}/", {host}) != f"https://{host}/":
                raise ValueError()
            kind = source.get("kind")
            if kind == "marketplace":
                sellers = source["sellers"]
                if not isinstance(sellers, dict) or not sellers:
                    raise ValueError()
                for seller in sellers.values():
                    check_evidence(seller, {"Brand authorized reseller", "Platform verified seller"})
            elif kind in ("brand", "retailer"):
                check_evidence(source, {"Official brand store", "Vetted retailer"})
            else:
                raise ValueError()
            approved[host] = source
        if not approved:
            raise ValueError()
        return approved
    except (AgentError, AttributeError, KeyError, OSError, TypeError, ValueError):
        raise AgentError("No valid approved merchant registry is configured.") from None


def check_evidence(entry, labels):
    if not isinstance(entry["seller"], str) or not 1 <= len(entry["seller"]) <= 120 or entry["verification"] not in labels:
        raise ValueError()
    url = entry["evidence_url"]
    checked_url(url, {urlsplit(url).hostname})


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/compare")
def search_offers(item: Item, authorization: str = Header(default=""), accept: str = Header(default=""),
                  x_cartfolio_results: str = Header(default="")):
    require_token(authorization)
    streaming = "application/x-ndjson" in accept
    if streaming and x_cartfolio_results != "offers-only":
        provider = os.getenv("CARTFOLIO_AI_PROVIDER", "gemini")
        if provider not in ("gemini", "openai"):
            raise HTTPException(status_code=503, detail="Set CARTFOLIO_AI_PROVIDER to gemini or openai.")
        if not os.getenv("OPENAI_API_KEY" if provider == "openai" else "GEMINI_API_KEY"):
            raise HTTPException(status_code=503, detail="The selected AI provider’s API key is not configured.")
        # "Find live prices": Gemini finds listings, Scrapling reads each store page, progress streams as NDJSON.
        return activity_response(live_price_events(item.model_dump(exclude={"mode", "query", "fresh"}), item.mode, item.query, item.fresh))
    if price_market(item.store)[1] != "INR":
        raise HTTPException(status_code=400, detail="This market uses the live price comparison stream.")
    if not os.getenv("GEMINI_API_KEY"):
        raise HTTPException(status_code=503, detail="The Gemini API key is not configured.")
    try:
        merchants = merchant_registry() if os.getenv("BRAVE_SEARCH_API_KEY") else {}
    except AgentError:
        merchants = {}
    if not merchants and x_cartfolio_results == "offers-only":
        return {"status": "empty", "offers": []}
    try:
        if streaming:
            return activity_response(stream(item, merchants) if merchants else grounded_activity(item))
        budget = Budget(23, 8)
        with httpx.Client(follow_redirects=False) as client:
            providers = Providers(budget, client)
            if not merchants:
                result, _ = providers.grounded_prices(product_title(item), store_name(item))
                return {"status": "grounded", "offers": [], "grounded": result}
            result = compare(item.model_dump(exclude={"mode", "query", "fresh"}), providers, Fetcher(merchants, budget), merchants)
            if not result["offers"] and x_cartfolio_results != "offers-only":
                try:
                    findings, _ = providers.grounded_prices(product_title(item), store_name(item))
                    return {"status": "grounded", "offers": [], "grounded": findings}
                except AgentError:
                    pass
            return result
    except AgentError as error:
        raise HTTPException(status_code=503, detail=str(error)) from None


@app.post("/product-link")
def product_link(item: ProductLink, authorization: str = Header(default="")):
    require_token(authorization)
    url = clean_url(item.url)
    words = product_words(item.title)
    if not url or not catalog_url(url) or not words:
        raise HTTPException(status_code=404, detail="No individual product page confirmed.")
    host = urlsplit(url).hostname
    fetcher = Fetcher({host}, Budget(15, 7))
    try:
        shop = Selector(fetcher.page(url).decode("utf-8", "replace"))
    except AgentError:
        raise HTTPException(status_code=404, detail="The seller’s product page could not be verified.") from None
    for link in listing_links(shop, url, words[:3], False, item.title)[:5]:
        try:
            # Only follow an explicit link on the saved seller's own catalog.
            page = Selector(fetcher.page(link).decode("utf-8", "replace"))
        except AgentError:
            continue
        evidence = page_evidence(page, link, {"name": item.title})
        if evidence["product_page"] and not evidence["blocked"] and any(
                product_words(title) == words for title in (evidence["title"], evidence["heading"], evidence["og_title"])):
            return {"url": link}
    raise HTTPException(status_code=404, detail="No individual product page confirmed.")


def activity_response(events):
    return StreamingResponse(events, media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store, no-transform"})


def line(event_type, **data):
    return json.dumps({"type": event_type, **data}, ensure_ascii=False) + "\n"


def product_title(item):
    return " ".join(filter(None, (item.name, item.variant)))

def store_name(item):
    return {"amazon": "Amazon India", "flipkart": "Flipkart", "myntra": "Myntra", "nykaa": "Nykaa",
            "adidas": "Adidas", "nike": "Nike", "reebok": "Reebok", "puma": "PUMA",
            "culture-circle": "Culture Circle", "shopsy": "Shopsy", "amazon-us": "Amazon US", "ebay": "eBay US",
            "ozon": "Ozon", "desertcart": "Desertcart India", "meesho": "Meesho", "temu": "Temu US"}[item.store]


def grounded_activity(item):
    title = product_title(item)
    yield line("progress", message="Cartfolio is searching the web for current listings in India for " + title + ".")
    try:
        with httpx.Client(follow_redirects=False) as client:
            result, queries = Providers(Budget(23, 8), client).grounded_prices(title, store_name(item))
        for query in queries:
            yield line("progress", message="Search query: " + query)
        for source in result["sources"]:
            yield line("progress", message="Cartfolio found a source: " + source["title"], url=source["url"])
        yield line("result", result={"status": "grounded", "offers": [], "grounded": result})
    except AgentError:
        yield line("error", message="Cartfolio couldn’t confirm a price from the web. Try again.")


def stream(item, merchants):
    try:
        budget = Budget(23, 8)
        with httpx.Client(follow_redirects=False) as client:
            steps = compare_steps(item.model_dump(exclude={"mode", "query", "fresh"}), Providers(budget, client), Fetcher(merchants, budget), merchants)
            while True:
                try:
                    message = next(steps)
                except StopIteration as finished:
                    yield line("result", result=finished.value)
                    break
                yield line("progress", **(message if isinstance(message, dict) else {"message": message}))
    except AgentError:
        yield line("error", message="The agent could not finish checking prices.")

