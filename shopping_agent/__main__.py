import argparse
import json
import os
import sys

import httpx
from dotenv import load_dotenv
from playwright.sync_api import Error as BrowserError

from .browser import Fetcher, browser_session
from .providers import AgentError, Budget, Providers
from .research import research, write_csv


def main():
    load_dotenv()
    parser = argparse.ArgumentParser(description="Read-only public web research with Gemini.")
    parser.add_argument("task", nargs="?", help="Prompt; omit to enter it interactively.")
    parser.add_argument("--allow", action="append", default=[], help="Exact domain to browse; repeat for more.")
    parser.add_argument("--pages", type=int, default=12)
    parser.add_argument("--turns", type=int, default=16)
    parser.add_argument("--seconds", type=int, default=90)
    parser.add_argument("--csv", help="Optional output path for CSV.")
    parser.add_argument("--json", dest="json_path", help="Optional output path for JSON.")
    args = parser.parse_args()
    domains = set(args.allow) | {host.strip().lower() for host in os.getenv("RESEARCH_DOMAINS", "").split(",") if host.strip()}
    if not domains:
        parser.error("Supply at least one exact hostname using --allow or RESEARCH_DOMAINS.")
    if not (1 <= args.pages <= 40 and 1 <= args.turns <= 30 and 5 <= args.seconds <= 180):
        parser.error("Use 1–40 pages, 1–30 turns, and a 5–180 second deadline.")
    try:
        task = args.task if args.task is not None else input("Research task: ")
        if not os.getenv("GEMINI_API_KEY"):
            raise AgentError("Configure GEMINI_API_KEY in .env before running research.")
        budget = Budget(args.seconds, args.pages)
        with httpx.Client(follow_redirects=False) as client, browser_session(Fetcher(domains, budget)) as browser:
            result = research(task, browser, Providers(budget, client), turns=args.turns)
        report = json.dumps(result, ensure_ascii=False, indent=2)
        if args.json_path:
            from pathlib import Path
            Path(args.json_path).write_text(report + "\n", encoding="utf-8")
        if args.csv:
            write_csv(args.csv, result["rows"])
        print(report)
    except EOFError:
        return 2
    except BrowserError:
        print("Chromium could not open the page. Check the local Playwright installation and browsing time limits.", file=sys.stderr)
        return 2
    except (AgentError, OSError) as error:
        print(str(error), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

