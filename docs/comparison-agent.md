# Comparison agent

[Back to the README](../README.md)

## Setup

The read-only research CLI uses Gemini and Brave Search. The dashboard uses the separate live comparison service described below. Start in the project folder and install `python -m pip install -r shopping-agent.requirements.txt` in an isolated virtual environment. Run `python -m playwright install chromium` for CLI browsing.

Set `GEMINI_API_KEY` and `BRAVE_SEARCH_API_KEY` in the ignored local `.env`. For a Vertex AI Express key, also set `GEMINI_BACKEND=vertex-express`. Choose a model with `GEMINI_MODEL`. Set `RESEARCH_DOMAINS` to a comma-separated set of exact public hostnames or supply `--allow` once per hostname. For example:

```powershell
python -m shopping_agent --allow www.python.org --pages 8 --json report.json --csv report.csv
```

The CLI prompts for a task when none is supplied. It follows links and reads approved public HTML in a fresh Chromium session. Pages that require logins, scripts, downloads or redirected URLs may be unavailable. The agent does not submit forms, change carts or buy anything. CSV output escapes spreadsheet formulas.

For the dashboard, set `CARTFOLIO_AGENT_TOKEN` to the same random secret of at least 32 characters in both services. Set `COMPARE_MERCHANTS_FILE` for the Python service to a JSON registry based on `shopping_agent/merchants.example.json`. Add only exact hostnames with approved access and comparison use. Keep `approved` false until verified. Brand and retailer entries require the merchant name and an HTTPS evidence URL. Marketplace entries use `kind: "marketplace"` and a `sellers` object keyed by the seller's source `@id` or URL, with `seller`, `verification` and `evidence_url` for each entry. The adapter reads single-product Schema.org offers with INR price and explicit in-stock evidence. Enable `new_only` only for a source reviewed as selling new items exclusively.

### Find better deals

The dashboard opens a three-way choice on synced cart items, wishlists and saved-for-later items from any store. Comparisons use the item’s cart currency. Opening or dismissing the dialog sends no search. Choosing a mode sends one NDJSON request to `/api/compare`. Switching back to a previously opened tab reuses its results.

- **Same product** checks the original item and other sellers for the same new product and selected attributes.
- **Something similar** checks compatible substitutes and other variants. The ranking combines purpose (40%), feature coverage (25%), price (20%), seller evidence (10%) and rating confidence (5%). Differences and missing specifications appear on each card.
- **Second-hand** requires explicit condition evidence. Used, refurbished, renewed and open-box listings keep separate labels. Shoppers should confirm condition and warranty with the seller.

For local development put `CARTFOLIO_AI_PROVIDER=openai`, `OPENAI_API_KEY` and the desired `OPENAI_MODEL` in the ignored `.env.agent`. Alternatively use `CARTFOLIO_AI_PROVIDER=gemini`, `GEMINI_MODEL`, `GEMINI_API_KEY` and `BRAVE_SEARCH_API_KEY`. Gemini interprets pages and Brave supplies discovery URLs. The separate legacy JSON comparison API remains available for existing clients.

Use the same random `CARTFOLIO_AGENT_TOKEN` of at least 32 characters in `.env.agent` and `.env.local`. In `.env.local` also set `CARTFOLIO_COMPARE_ENABLED=1` and `CARTFOLIO_AGENT_URL=http://127.0.0.1:8090`. Install the Python dependencies and both browser engines in the virtual environment with `python -m pip install -r shopping-agent.requirements.txt`, `python -m playwright install chromium` and `python -m patchright install chromium`. Run `npm run agent` and start the dashboard separately. Restart the agent after Python changes. Hosted installations can build `shopping_agent/Dockerfile` from the project root and serve it over HTTPS.

By default the agent follows each store's robots.txt. If every store it opens has given permission, set `CARTFOLIO_STORES_PERMITTED=1` in `.env.agent`. It then skips robots.txt and also searches the stores in `shopping_agent/stores.py` directly. Beside the general stores, that includes Best Buy, Canada Computers, Costco Canada, Canadian Tire, Staples, Ulta and Poorvika, depending on the product and country. Best Buy US is read from the products its results page describes in full (about six per search), since its product pages don't answer automated visits. Best Buy Canada refuses automated visits altogether, so its listings appear only as links. CAPTCHAs, challenges and refused requests are still skipped.

**Second-hand sites.** The Second-hand tab runs one extra web search limited to eBay, Facebook Marketplace and each market's other big resale sites (`RESALE` in `shopping_agent/stores.py`), and opens the search pages of those that have one listed there. Many of them block automated visits or need a sign-in, and the agent never signs in. Listings it finds but can't open appear as unchecked links under **More places to look**, next to one-tap searches for each site (`lib/resale.ts`).

**Similar products.** The Similar tab asks the AI to name rival products from other brands and other models from the cart's brand (`Gemini.alternatives`), then searches for each by name (`named_prompt` in `shopping_agent/wording.py`). The names only steer the search: every result still has to pass the product, price and stock checks. Any still missing are searched for once more. If the AI can't name any, the tab searches by kind of product.

**Stores that refuse the agent.** Matching products found at a store that refuses the agent appear as unchecked links under **More places to look**. The agent's terminal prints why each page was skipped.

**Search wording.** Each tab asks a different question, defined in `shopping_agent/wording.py`. **Exact** searches for the brand, model, generation and variant, sold new. **Similar** searches for the kind of product (for example "smart speaker") and never the cart's own brand or model, and opens other brands and lower prices first. **Second-hand** searches for the model without its colour, used or refurbished. If the AI's plan is missing or doesn't fit the title, the same wording is built from the title. Run `python -m shopping_agent.eval_queries` to review the AI's wording. When the AI or web search is unavailable and nothing was found, the dashboard says so instead of showing 0 results.

The agent reads signed-out public pages in the source market. It prioritizes product pages and allowed merchant searches, checks up to 40 pages, and returns partial results at the 75-second deadline. Simultaneous identical streams share work in one worker. Closing the last reader cancels that work. Complete nonempty results can be replayed for ten minutes, as can partial results with at least three confirmed stores. A run counts as partial when the search is cut short or more than a quarter of its pages could not be read. Retrying bypasses the result cache.

**Verification and ranking**

The selected offer must support its price in the requested currency. Missing attributes, condition or stock are shown under Needs confirmation. A retailer page that states no condition and shows no sign of second-hand stock is labeled **New (not stated)** and can be ranked. Person-to-person and second-hand sites must state the condition. Contradictory matches are excluded. In **Something similar** only a different kind of product, audience, connection or compatibility excludes a listing. A size or capacity that differs is listed under Needs confirmation, and one the page leaves out becomes a note such as "Check that size M is available". Preorders, backorders, unavailable inventory, and unusually low prices cannot win recommendations. A confirmed total includes the stated delivery charge for one unit. Unknown shipping only qualifies for a listed-price comparison. A listed price more than 10% below the lowest confirmed total leads the results, labeled as before delivery, with the confirmed total shown beside it. Cart differences use the last captured unit price and exclude any unpublished checkout charges. Best overall requires independent seller evidence from the optional merchant registry.

**Testing**

Run `python -m shopping_agent.benchmark` to replay 192 offline decisions across 12 product families and two markets. These synthetic fixtures exercise verification with deliberately incorrect extraction responses. They do not measure real-world search coverage. Run `python -m unittest discover -s shopping_agent -t .`, `npm run typecheck`, `npm test` and `npm run test:deals-ui` with the browser paths configured. The UI test starts an isolated in-memory dashboard and fake agent. Stop other Next development servers in the same folder or use a separate working copy. The optional `python -m shopping_agent.eval_queries` calls the configured AI provider and consumes quota. The optional `python scripts/evaluate-live.py [case …]` runs real searches for very different products (slippers, a kurta, a chair, foundation, a used phone and more) and fails any that ends with fewer than two confirmed, in-stock listings.

The final stream event includes counts for checked pages, found offers, confirmed in-stock offers and rejected listings, plus `partial`, `firstOfferMs`, `durationMs` and, for a replay, `cachedAt`. Exclude replays from latency measurements. A missing first-offer time means no confirmed in-stock offer was found.

**Stores that gave permission.** Copy `shopping_agent/store_permissions.example.json` and point `CARTFOLIO_STORE_PERMISSIONS_FILE` at your copy. Add one entry per store whose owner gave you written permission, with `approved: true`, `granted_on` (the date) and `evidence` (for example the email and its reference). For listed stores, the agent:

- skips that store's robots.txt rules;
- identifies itself as `Cartfolio/1.0` instead of as a regular browser;
- opens the store's own search page if you set `search_url` (with `{query}` where the search words go). It runs only for products matching `categories`, or for every product if `categories` is empty. It's limited to 4 stores per check.

A store's search page is visited before the web-search results and still works when the web search is unavailable. An entry covers only the exact host and its `www.` form, and any malformed entry is ignored. The file is read again when it changes, without a restart. Permission does not include getting past bot protection. A CAPTCHA or challenge page is still skipped, and the step suggests asking the store to allowlist the `Cartfolio/1.0` user agent or the server's IP address. For high volumes, a store's product or affiliate API is more reliable than reading pages. Tests: `python -m unittest shopping_agent.test_permissions`.

**MobiYa product pages.** Set `CARTFOLIO_MOBIYA_CRAWL=1` on the agent when MobiYa has granted crawling permission. This covers public product detail pages on `mobiya.store` and `www.mobiya.store`. The agent checks each redirect destination independently. Other URLs follow their own robots.txt rules. HTTP access blocks and parked storefronts are skipped.

**Saved lists.** **Save** on any result adds it to a named list. Lists appear under **Saved** in the sidebar and keep a snapshot of the title, store, price, condition, variant and link from when it was saved. Saving the same listing again refreshes its snapshot. Lists are per account (up to 25 lists of 100 items), and **Delete cart data** removes them. Apply `supabase/migrations/002_saved_lists.sql` after `001_cartfolio.sql` in each Supabase project; the local pilot applies both automatically.
