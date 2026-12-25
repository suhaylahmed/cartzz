"""Stores whose owners gave Cartfolio written permission for automated price checks.

The registry is a JSON file named by CARTFOLIO_STORE_PERMISSIONS_FILE (see store_permissions.example.json). For a store
listed there, the price agent:

- reads its pages without consulting robots.txt, because the owner has allowed it directly;
- identifies itself honestly as AGENT_USER_AGENT, so the store can allowlist it;
- can open the store's own search page (search_url) to find listings the web search missed.

Permission never extends to defeating a store's bot protection: a CAPTCHA or challenge page is still reported as
blocked and skipped. If an approved store's protection blocks the agent, the store should allowlist the user agent or
the server's IP address, or provide API access.

Each entry must say approved: true and record when (granted_on) and how (evidence) permission was given. Anything
malformed is ignored, so a typo can never widen access. Only the exact host and its www. form are covered.
"""

import json
import os
import re
from datetime import date
from pathlib import Path
from urllib.parse import quote_plus

AGENT_USER_AGENT = "Cartfolio/1.0"
ALL_STORES_ENV = "CARTFOLIO_STORES_PERMITTED"
PERMISSIONS_FILE_ENV = "CARTFOLIO_STORE_PERMISSIONS_FILE"
MAX_STORE_SEARCHES = 4  # Store search pages usually need a browser render, so only a few run per check.

_loaded = {"key": None, "stores": {}}


def all_stores_permitted():
    """The operator states that every store the agent opens has given permission, so robots.txt isn't consulted.

    Set it only when that's true, and keep the written permissions. Like a registry entry, it never extends to
    CAPTCHAs, challenges or refused requests: those pages are still skipped.
    """
    return os.getenv(ALL_STORES_ENV) == "1"


def permission_entry(host, entry, today, clean_url, host_of):
    """A validated registry entry, or None when anything about it is missing or doesn't fit."""
    if not isinstance(host, str) or not isinstance(entry, dict) or entry.get("approved") is not True:
        return None
    host = host.strip().lower().removeprefix("www.")
    if "." not in host or clean_url(f"https://{host}/") != f"https://{host}/":
        return None
    try:
        granted = date.fromisoformat(str(entry.get("granted_on")))
    except ValueError:
        return None
    evidence = entry.get("evidence")
    if granted > today or not isinstance(evidence, str) or not 3 <= len(evidence.strip()) <= 300:
        return None
    search_url = entry.get("search_url")
    if search_url is not None:
        if not isinstance(search_url, str) or search_url.count("{query}") != 1:
            return None
        sample = clean_url(search_url.replace("{query}", "query"))
        if not sample or host_of(sample) != host:  # A store can only grant access to its own site.
            return None
    categories = entry.get("categories", [])
    if not isinstance(categories, list) or not all(isinstance(word, str) and word.strip() for word in categories):
        return None
    return {"host": host, "granted_on": granted.isoformat(), "evidence": evidence.strip(), "search_url": search_url,
            "categories": [word.strip().lower() for word in categories]}


def store_permissions(today, clean_url, host_of):
    """{host: entry} for every valid approved store; re-read when the file changes."""
    path = os.getenv(PERMISSIONS_FILE_ENV, "")
    try:
        key = (path, os.stat(path).st_mtime_ns) if path else None
    except OSError:
        key = None
    if key is None:
        return {}
    if _loaded["key"] == key:
        return _loaded["stores"]
    try:
        entries = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        entries = {}
    stores = {}
    for host, entry in entries.items() if isinstance(entries, dict) else ():
        parsed = permission_entry(host, entry, today, clean_url, host_of)
        if parsed:
            stores[parsed["host"]] = parsed
    _loaded.update(key=key, stores=stores)
    return stores


def search_pages(stores, query, product_text, clean_url, skip=()):
    """Search-page URLs of approved stores that sell this kind of product (all of them if no categories are set)."""
    text = " ".join(re.findall(r"[a-z0-9]+", product_text.lower()))
    pages = []
    for host, entry in stores.items():
        if not entry["search_url"] or host in skip:
            continue
        if entry["categories"] and not any(re.search(rf"\b{re.escape(word)}", text) for word in entry["categories"]):
            continue
        url = clean_url(entry["search_url"].replace("{query}", quote_plus(query)))
        if url:
            pages.append(url)
        if len(pages) >= MAX_STORE_SEARCHES:
            break
    return pages
