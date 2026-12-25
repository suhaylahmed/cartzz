"""Merchant evidence, independent of crawling permission."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from .browser import checked_url
from .providers import AgentError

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


def verified_seller(registry, url, offers):
    source = registry.get(urlsplit(url).hostname)
    if not source or len(offers) != 1:
        return None
    offer = offers[0]
    if source["kind"] == "marketplace":
        source = source["sellers"].get(offer["seller_id"])
        if not source or not offer["seller"]:
            return None
    if offer["seller"] and source["seller"].casefold() != offer["seller"].casefold():
        return None
    return source
