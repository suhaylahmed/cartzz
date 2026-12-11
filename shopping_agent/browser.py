import http.client
import ipaddress
import os
import re
import socket
import ssl
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urljoin, urlsplit, urlunsplit
from urllib.robotparser import RobotFileParser

from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright

from .providers import AgentError

AGENT = "CartfolioResearch"
MAX_BODY = 2_000_000


def checked_url(url, domains):
    try:
        parsed = urlsplit(url)
        if len(url) > 1500 or re.search(r"[\x00-\x20\\]", url):
            raise ValueError()
        if (parsed.scheme != "https" or parsed.hostname not in domains or parsed.username is not None
                or parsed.password is not None or parsed.port is not None):
            raise ValueError()
        return urlunsplit(("https", parsed.hostname, parsed.path or "/", parsed.query, ""))
    except (TypeError, ValueError):
        raise AgentError("URL is outside the approved HTTPS domains.") from None


class PinnedConnection(http.client.HTTPSConnection):
    """Keep TLS hostname verification while connecting to the validated address."""
    def __init__(self, host, address, timeout):
        super().__init__(host, timeout=timeout, context=ssl.create_default_context())
        self.address = address

    def connect(self):
        raw = socket.create_connection((self.address, 443), self.timeout)
        try:
            self.sock = self._context.wrap_socket(raw, server_hostname=self.host)
        except BaseException:
            raw.close()
            raise


class Fetcher:
    def __init__(self, domains, budget, interval=0.65):
        self.domains = frozenset(domains)
        self.budget = budget
        self.interval = interval
        self.robots = {}
        self.last_request = {}

    def request(self, url):
        parsed = urlsplit(checked_url(url, self.domains))
        host = parsed.hostname
        delay = self.last_request.get(host, 0) + self.interval - time.monotonic()
        if delay > 0:
            time.sleep(min(delay, self.budget.remaining()))
        self.budget.remaining()
        try:
            addresses = {entry[4][0] for entry in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)}
        except OSError:
            raise AgentError("Website DNS is unavailable.") from None
        if not addresses or any(not ipaddress.ip_address(ip).is_global or ipaddress.ip_address(ip).is_multicast
                                for ip in addresses):
            raise AgentError("Website resolves outside the public internet.")
        address = min(addresses, key=lambda ip: (":" in ip, ip))
        connection = PinnedConnection(host, address, self.budget.remaining(5))
        try:
            self.last_request[host] = time.monotonic()
            target = parsed.path + ("?" + parsed.query if parsed.query else "")
            connection.request("GET", target, headers={"User-Agent": AGENT, "Accept-Encoding": "identity"})
            reply = connection.getresponse()
            if reply.getheader("Content-Encoding", "identity").lower() != "identity":
                raise AgentError("Unsupported response encoding.")
            payload = bytearray()
            while True:
                self.budget.remaining()
                chunk = reply.read1(65536)
                if not chunk:
                    break
                payload.extend(chunk)
                if len(payload) > MAX_BODY:
                    raise AgentError("Website response exceeds the size limit.")
            return reply.status, reply.getheader("Content-Type", ""), bytes(payload)
        except (OSError, http.client.HTTPException):
            raise AgentError("Website request failed.") from None
        finally:
            connection.close()

    def page(self, url):
        url = checked_url(url, self.domains)
        host = urlsplit(url).hostname
        self.budget.spend()
        if host not in self.robots:
            status, _, body = self.request(f"https://{host}/robots.txt")
            if status not in (200, 404, 410):
                raise AgentError("Could not confirm this website's crawling rules.")
            rules = RobotFileParser()
            rules.parse(body.decode("utf-8", errors="replace").splitlines() if status == 200 else [])
            self.robots[host] = rules
        if not self.robots[host].can_fetch(AGENT, url):
            raise AgentError("This website blocks automated access to that page.")
        delay = max(self.robots[host].crawl_delay(AGENT) or 0, self.robots[host].crawl_delay("*") or 0)
        self.budget.remaining()
        if delay > self.interval:
            wait = self.last_request.get(host, 0) + delay - time.monotonic()
            if wait > 0:
                time.sleep(min(wait, self.budget.remaining()))
        status, mime, body = self.request(url)
        if status != 200 or mime.split(";")[0].lower() not in ("text/html", "application/xhtml+xml"):
            raise AgentError(f"Website did not return an accessible HTML page (HTTP {status}).")
        return body


class Browser:
    def __init__(self, page, fetcher):
        self.page = page
        self.fetcher = fetcher
        self.documents = {}
        self.links = []
        self.soup = None

    def navigate(self, url):
        url = checked_url(url, self.fetcher.domains)
        html = self.fetcher.page(url)
        soup = BeautifulSoup(html, "html.parser")
        # Chromium receives the document through a local route. Page scripts and every network request are disabled.
        self.documents.clear()
        self.documents[url] = html
        try:
            self.page.goto(url, wait_until="domcontentloaded", timeout=int(self.fetcher.budget.remaining() * 1000))
        finally:
            self.documents.clear()
        self.soup = soup
        return self.read()

    def read(self):
        if self.soup is None:
            raise AgentError("Open a page first.")
        links = []
        for link in self.soup.select("a[href]"):
            try:
                url = checked_url(urljoin(self.page.url, link["href"]), self.fetcher.domains)
            except AgentError:
                continue
            label = link.get_text(" ", strip=True)
            if label and url not in {entry["url"] for entry in links}:
                links.append({"url": url, "label": label[:160], "index": len(links)})
            if len(links) == 50:
                break
        self.links = links
        clean = BeautifulSoup(str(self.soup), "html.parser")
        for tag in clean(["script", "style", "template", "noscript"]):
            tag.decompose()
        # Scroll changes the window of text available to the model on long pages.
        offset, height = self.page.evaluate("() => [scrollY, document.documentElement.scrollHeight]")
        value = clean.get_text(" ", strip=True)
        start = int(len(value) * offset / max(1, height))
        return {"url": self.page.url, "text": value[start:start + 9000], "links": links}

    def click(self, index):
        if type(index) is not int or not 0 <= index < len(self.links):
            raise AgentError("Select a link index from the current page.")
        # Follow the anchor's navigation only. Buttons, forms, and site event handlers have no tool.
        return self.navigate(self.links[index]["url"])

    def scroll(self, pixels):
        if self.soup is None:
            raise AgentError("Open a page first.")
        if type(pixels) is not int or not -3000 <= pixels <= 3000:
            raise AgentError("Scroll must be between -3000 and 3000 pixels.")
        self.page.evaluate("(pixels) => window.scrollBy(0, pixels)", pixels)
        return self.read()


@contextmanager
def browser_session(fetcher):
    installed = Path(sys.prefix) / "browsers"
    if installed.is_dir():
        os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", str(installed))
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        try:
            context = browser.new_context(java_script_enabled=False, service_workers="block", accept_downloads=False)
            page = context.new_page()
            scraper = Browser(page, fetcher)

            def route_request(route):
                request = route.request
                html = scraper.documents.get(request.url)
                if (html is not None and request.method == "GET" and request.is_navigation_request()
                        and request.frame == page.main_frame):
                    route.fulfill(
                        status=200, content_type="text/html", body=html,
                        headers={"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"},
                    )
                else:
                    route.abort()

            context.route("**/*", route_request)
            context.route_web_socket("**/*", lambda connection: connection.close())
            yield scraper
        finally:
            browser.close()

