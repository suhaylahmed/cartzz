# Cartfolio

## Research agent and price comparison

The Python CLI and the dashboard use the same Gemini configuration. The CLI uses Brave Search for discovery. The dashboard can also show Google Search findings with citations when Brave or approved merchant sources are unavailable. These findings stay separate from merchant-verified offers and their source URLs aren’t used for scraping. Start in the project folder and install `python -m pip install -r shopping-agent.requirements.txt` in an isolated virtual environment. Run `python -m playwright install chromium` for CLI browsing.

Set `GEMINI_API_KEY` and `BRAVE_SEARCH_API_KEY` in the ignored local `.env`. For a Vertex AI Express key, also set `GEMINI_BACKEND=vertex-express`. Choose a model with `GEMINI_MODEL`. Set `RESEARCH_DOMAINS` to a comma-separated set of exact public hostnames or supply `--allow` once per hostname. For example:

```powershell
python -m shopping_agent --allow www.python.org --pages 8 --json report.json --csv report.csv
```

The CLI prompts for a task when none is supplied. It follows links and reads approved public HTML in a fresh Chromium session. Pages that require logins, scripts, downloads or redirected URLs may be unavailable. The agent does not submit forms, change carts or buy anything. CSV output escapes spreadsheet formulas.

For the dashboard, set `CARTFOLIO_AGENT_TOKEN` to the same random secret of at least 32 characters in both services. Set `COMPARE_MERCHANTS_FILE` for the Python service to a JSON registry based on `shopping_agent/merchants.example.json`. Add only exact hostnames with approved access and comparison use. Keep `approved` false until verified. Brand and retailer entries require the merchant name and an HTTPS evidence URL. Marketplace entries use `kind: "marketplace"` and a `sellers` object keyed by the seller's source `@id` or URL, with `seller`, `verification` and `evidence_url` for each entry. The adapter reads single-product Schema.org offers with INR price and explicit in-stock evidence. Enable `new_only` only for a source reviewed as selling new items exclusively.

Start the service with `python -m uvicorn shopping_agent.service:app --host 127.0.0.1 --port 8090`. Set `CARTFOLIO_COMPARE_ENABLED=1` and `CARTFOLIO_AGENT_URL=http://127.0.0.1:8090` for Next.js, then restart it. **Find better deals** opens a centered panel with product cards, prices, and delivery estimates. When verified merchant offers are unavailable, the panel can show Google Search price cards next to the original cart card, with the required source links and search suggestions. For hosted Cartfolio, build `shopping_agent/Dockerfile` from the project root and deploy the Python container separately behind HTTPS. Configure the URL and token in Next.js and keep provider keys on the Python service. The example registry has no approved live sources. Amazon and Flipkart stay excluded from independently verified offers until an approved source and its comparison display requirements are configured.

### Find better deals (live price agent)

**Find better deals** is available on cart items from Amazon India, Flipkart, Myntra, and Nykaa. It streams the agent's searches and the store pages it checks. Set `CARTFOLIO_AI_PROVIDER=openai` with `OPENAI_API_KEY` and `OPENAI_MODEL` (default `gpt-5-mini`), or set `CARTFOLIO_AI_PROVIDER=gemini` with `GEMINI_API_KEY` and `GEMINI_MODEL`. Restart the price agent after switching. Store both keys in the ignored local `.env`. This setting applies to the dashboard's live price agent. The research CLI uses Gemini. The agent lives in `shopping_agent/live_prices.py`:

1. Gemini with Google Search finds listings at any Indian store. Only the URLs Google cites are used, because links Gemini writes in its own text can be made up. Price trackers, reviews and news sites are skipped. The search prompts name specialist stores for the kind of product (for example Croma and Vijay Sales for electronics, Nykaa and Purplle for beauty), which only steers the search; every store still passes the same checks.
2. [Scrapling](https://github.com/D4Vinci/Scrapling) reads each page. It tries HTTP first and renders eligible JavaScript pages in a browser if needed. The agent favors distinct sellers, starting with up to 22 candidate pages and allowing up to 40 pages total within 90 seconds. Up to eight HTTP fetches and three browser renders run at once, with separate limits, so slow renders don't hold up quick pages. From a store's results or catalog page it opens up to five best-matching listings. When that page has fewer than two matches, it also opens the next results page (one extra page per store). Until six stores have confirmed in-stock prices, the agent searches again in up to two more rounds. First it looks for sellers beyond those already checked, starting right away if the first search found fewer than six stores. Then it searches with different wording: the product's model number (for example `SM-S931B`, kept only when the cart title contains it) or the cart's full title. Only individual product pages with matching evidence become offer cards. The same listing reached through two URLs is shown once. Without permission, stores' own search pages aren't used: most Indian stores disallow them in robots.txt, and the rest build results with JavaScript. See **Stores that gave permission** below.
3. Gemini reads the cleaned page text (Scrapling strips hidden prompt-injection text). A card is shown only when the page contains the price and the store's delivery wording, the MRP appears next to the price, and the image comes from the page itself. Most stores show a delivery date only after a pincode is entered, so many cards say **Delivery estimate unavailable**.

**Listing accuracy.** When a page's product data lists several variants at different prices, only the offer that names the cart's variant (for example "Navy 256 GB") counts. If no offer names it, the price must also be the one the page shows, so another variant's price can't slip onto the card. Stock comes from the page's product data when it states it, rather than from the AI's reading of the page. Ratings (scaled to five, ignored without a review count) and the offer's seller also come only from the product data. The panel shows them on the card and offers a **Top rated** sort, which weighs ratings by their number of reviews.

**Best deals.** A delivery charge is kept only when the page states it and the quoted words show the amount. "Free delivery" counts only when no order minimum above the item's price applies. The panel ranks results by total cost (price plus stated delivery). On Exact match, a price below half of the other stores' prices and the cart price is flagged **Unusually low price** and listed last, because fake shops often do this. A flagged listing is never shown as the cheapest. This logic is in `lib/deals.ts`.

**Reused work.** The agent process keeps short-lived caches: each title's search plan (24 hours, shared by all three tabs), robots.txt rules (1 hour), stores that answered with a challenge (skipped for 30 minutes), and finished checks that confirmed prices (10 minutes). Reopening the same search replays the finished check instantly, and the footnote offers **Check prices again**. **Try again** and edited searches always run fresh. `node scripts/deals-ui-smoke.mjs` renders the panel against a fake agent on an in-memory demo database.

Install the agent's dependencies in its virtual environment, including Scrapling, then the browsers: `python -m pip install -r shopping-agent.requirements.txt`, `python -m playwright install chromium` and `python -m patchright install chromium`. Run the service from that environment (for example `.venv\Scripts\python.exe -m uvicorn shopping_agent.service:app --host 127.0.0.1 --port 8090`) without `--reload`, because the browser needs uvicorn's default event loop on Windows. A run takes roughly 15–90 seconds. It makes 3–4 web searches and about 3–8 other Gemini calls. Run the tests with `python -m unittest shopping_agent.test_live_prices shopping_agent.test_quality shopping_agent.test_permissions`.

**Search wording.** Before searching, Gemini turns the cart title into the brand, model and the variant details that matter (storage, RAM, colour, size, pack), then writes a shorter shopping query, for example *Samsung Galaxy S25 256 GB Navy* instead of the full listing title. The plan is used only when its brand and model appear in the title; otherwise the agent searches with the title itself. The panel shows the wording, and **Edit** re-runs the search with the shopper's own words. Matching uses the same details: a page can only conflict on an attribute the cart title states.

**Stores that gave permission.** Copy `shopping_agent/store_permissions.example.json` and point `CARTFOLIO_STORE_PERMISSIONS_FILE` at your copy. Add one entry per store whose owner gave you written permission, with `approved: true`, `granted_on` (the date) and `evidence` (for example the email and its reference). For listed stores, the agent:

- skips that store's robots.txt rules;
- identifies itself as `Cartfolio/1.0` instead of as a regular browser;
- opens the store's own search page if you set `search_url` (with `{query}` where the search words go). It runs only for products matching `categories`, or for every product if `categories` is empty. It's limited to 4 stores per check.

A store's search page is visited before the web-search results and still works when the web search is unavailable. An entry covers only the exact host and its `www.` form, and any malformed entry is ignored. The file is read again when it changes, without a restart. Permission does not include getting past bot protection. A CAPTCHA or challenge page is still skipped, and the step suggests asking the store to allowlist the `Cartfolio/1.0` user agent or the server's IP address. For high volumes, a store's product or affiliate API is more reliable than reading pages. Tests: `python -m unittest shopping_agent.test_permissions`.

**MobiYa product pages.** Set `CARTFOLIO_MOBIYA_CRAWL=1` on the agent when MobiYa has granted crawling permission. This covers public product detail pages on `mobiya.store` and `www.mobiya.store`. The agent checks each redirect destination independently. Other URLs follow their own robots.txt rules. HTTP access blocks and parked storefronts are skipped.

**How search wording is chosen.** Gemini can't be retrained from this app, so its planning instructions include worked examples (`PLAN_INSTRUCTIONS` and `PLAN_EXAMPLES` in `shopping_agent/live_prices.py`). The code then checks its answer: the brand and any model must appear in the title, repeated or invented attributes are dropped, and a generic product's Similar query must name the product type without the brand. Bags, clothing, bedding, furniture and home decor are always treated as generic. To check wording on a set of real titles after changing the instructions, run `.venv\Scripts\python.exe -X utf8 -m shopping_agent.eval_queries`; it uses about 12 Gemini calls and prints each plan with what passed.

**How prices are checked.** The agent reads each page as a signed-out shopper at the store's default location. Discounts a store applies to a signed-in account (for example Flipkart's "₹240 off applied for you") and delivery to the shopper's pincode can differ, and the panel says so. Checks happen only on the listing itself: page text after the first "similar products" or ad strip is cut off.
- When the page's structured product data describes a single product, its price is used, even if Gemini read a different number.
- Otherwise Gemini must quote the price as written, and the quote must be in the listing.
- The variant's colour comes from the page's product data or its "Selected colour" label, not from colour swatches.
- A Wired item doesn't match a Wireless page, and a Pro or Ultra page doesn't match a base model.
- A lower "with offers" price (bank, card or coupon offers) is shown separately only when the page states it.

**Results layout.** On desktop, results show in a grid and can be sorted by lowest price, fastest delivery (Exact match) or biggest discount. On phones they stay in a swipeable row.

**Google Search grounding.** Gemini's Grounding with Google Search finds the store pages. Google's Gemini API terms list "using Links to identify destination pages for crawling or scraping" as a violation, and this agent opens the pages that grounding links to. That was a deliberate choice for now. The Brave Search API, already supported in `providers.py`, could replace grounding for discovery. The panel no longer shows Google's search suggestions.

**Tabs.** Each tab runs its own search the first time it's opened and keeps its results:

- **Exact match** finds the same item sold new. Used and refurbished listings are excluded.
- **Similar** depends on the product. For products with a model name (phones, keyboards, earbuds), it finds other colours, sizes or storage options of that model. For products without one (bags, clothing, home items), it searches by product type, for example *gym duffel bag*, and shows that type from any brand. It also opens up to three linked products of that type from category pages and "similar products" strips. A listing must be that type by both Gemini's reading and its title; a bag whose title names a rucksack or backpack first doesn't count as a duffel bag. When the shopper edits the wording, listings that match it are shown.
- **Second-hand** finds used listings (for example OLX and ORUphones) and refurbished sellers (for example Cashify and Amazon Renewed). When Google returns a classifieds results page, the agent opens up to three individual listings on it whose link text names the brand and model, checking robots.txt for each. A listing must say on the page that it's used or refurbished. Storage, RAM and model must match; a different colour is allowed and shown on the card. Only the price, title, condition and the area the listing shows are kept, never seller names or phone numbers. Classifieds listings show no delivery date. eBay blocks automated access and isn't searched.

**Saved lists.** **Save** on any result adds it to a named list. Lists appear under **Saved** in the sidebar and keep a snapshot of the title, store, price, condition, variant and link from when it was saved. Saving the same listing again refreshes its snapshot. Lists are per account (up to 25 lists of 100 items), and **Delete cart data** removes them. Apply `supabase/migrations/002_saved_lists.sql` after `001_cartfolio.sql` in each Supabase project; the local pilot applies both automatically.


Cartfolio brings Myntra, Flipkart, Amazon India, and Nykaa carts into a signed-in web dashboard. It shows each item’s photo, variant, quantity, last observed INR price, and retailer-provided expected delivery date or date range. A separate history records observed additions, removals, and quantity changes.

Search by product, variant, or retailer. Sort products within each retailer by price or soonest delivery, switch between grid and list views, and open a product’s details from its photo or delivery estimate.

## Test a retailer in your Chrome profile

The India storefront pilot includes Adidas, Nike, Reebok, and PUMA. Enable each store in the Chrome extension and accept its site access prompt. Cartfolio reads the existing bag and updates after **Add to Bag** or **Add to Cart**. Quantity changes and removals sync when you edit the retailer's bag. Reebok's opt-in includes its shared ABFRL bag host. Cartfolio reads Reebok items from the bag step.

Install Node.js 24 or newer and open a terminal in this folder.

```sh
npm ci
npm run extension
npm run demo
```

1. Open [the dashboard](http://127.0.0.1:3000) in desktop Chrome.
2. In `chrome://extensions`, click **Reload** on the previously loaded Cartfolio extension. For a first installation, enable **Developer mode**, select **Load unpacked**, and choose `extension-dist/demo`.
3. Open **Cartfolio** from Chrome’s Extensions menu. If needed, select **Pair Chrome**, then enter the displayed code on the pairing page. Enable the retailer you want to test and allow access to that site in Chrome.
4. Refresh an open Amazon.in tab. Use **Add to cart** on a search result without opening its product page. Switch to Cartfolio to see the add; an open dashboard tab updates without a reload. Try a second product, then open Amazon’s cart to confirm all lines and quantities, including any items already there before capture was enabled.
5. To test Nykaa, enable **Nykaa** in the extension and use **Add to Bag** on Nykaa. The dashboard updates from a background read of the shopping bag. Opening the bag also syncs existing items, quantity changes, and removals.

The dashboard starts empty and stores observations locally in Postgres through PGlite under the ignored `.demo-data` directory. Amazon India and Flipkart can sync a confirmed add from the product or results page. Cartfolio can also read the retailer’s cart in a temporary background tab after an add. Flipkart gets up to two follow-up reads to catch delayed updates, and a cart the shopper opens takes priority over background checks. Flipkart's cart page renders only after an animation frame, which Chrome never runs in a background tab. A small page-world script (`extension/reader-shim.ts`, registered for `/viewcart` only) runs those callbacks on a timer while the tab is hidden, so the background read can see the cart. Cart entries with no observed delivery estimate say **Estimate unavailable**. Relative promises such as “Tomorrow” are recorded as calendar dates in India time at capture.

The sidebar uses official brand assets from [Amazon India](https://www.amazon.in/favicon.ico), [Flipkart](https://www.flipkart.com/favicon.ico), and the published app listings for [Myntra](https://play.google.com/store/apps/details?id=com.myntra.android) and [Nykaa](https://play.google.com/store/apps/details?id=com.fsn.nykaa). Product photos use allowlisted retailer image URLs and load without a dashboard referrer.

## Other stores (web stores)

Besides the dedicated readers above, Cartfolio can follow the cart on almost any shopping site. Each site is a *web store* with the id `web:<registrable domain>` (for example `web:ajio.com` or `web:plainstore.co.uk`).

- **Turning a store on.** Open the Cartfolio popup on the shop's page and choose **Track this store**, or switch on one of the **Popular stores** (AJIO, Tata CLiQ, Croma, Reliance Digital, JioMart, Snapdeal, FirstCry, Lenskart, Decathlon, IKEA, Blinkit, Zepto, Swiggy Instamart, BigBasket, Walmart, Target, Best Buy, Etsy, AliExpress, Shein, noon and Costco). Chrome asks for access to that one site; the manifest lists `https://*/*` only as an optional permission, so installing the extension grants no site access. Turning the store off removes the access again. An account can track up to 60 web stores.
- **How the cart is read**, first match wins:
  1. The shop platform's own cart JSON, fetched from the shop's page with the shopper's session: Shopify `/cart.js`, WooCommerce Store API, Magento customer sections and BigCommerce storefront carts. Adds, quantity changes and removals are picked up without opening the cart.
  2. A cart recipe: declarative selectors (or a JSON endpoint) bundled in `extension/recipes/` or learned by the AI.
  3. A heuristic reader on the cart page (`/cart`, `/bag`, `/basket`, `/trolley`, `/checkout/cart` and similar) that finds repeated product rows with a photo, name, price and quantity. When it can't find a confident cart it asks the shopper to check the page instead of recording a wrong one.
  Add-to-cart clicks on any page show the **Added … Syncing details** card from the page's product data, and trigger a fresh read.
- **AI recipe learning.** When the heuristic finds a likely cart it isn't sure of, the extension sends a masked outline of the cart's HTML (tags, classes and attribute names only; every text, price, link and image is replaced by a token) to `POST /api/extension/recipe/learn`. The server forwards it to the Python agent's `/cart-recipe` endpoint, which uses the provider in `CARTFOLIO_AI_PROVIDER` (`gemini` with `GEMINI_API_KEY`, or `openai` with `OPENAI_API_KEY`). A recipe is kept only if it reads the same number of lines locally, is shared by every account (it contains no personal data), and stops being served after 3 reported failures. Learning is limited per device, per store and per day (`CARTFOLIO_RECIPE_DAILY_LIMIT`).
- **Safety.** Product links are kept only on the store's own domain, with only product-identifying query parameters. Photos are kept only from the store's domain or a list of known image CDNs; anything else shows the placeholder. Prices keep the store's own currency.
- **Server switch.** In production, every web store needs the global `web` flag in `cartfolio.store_flags` set to `live_enabled = true` (migration `007_web_stores.sql` adds it switched off). Each web store also gets its own flag row, so a single store can be paused.

Run `npm run test:web-stores` against the isolated loopback pilot with the regular extension build (`CARTFOLIO_ORIGIN` and `CARTFOLIO_EXTENSION_DIR` set as for the Flipkart test). It serves a Shopify shop, a WooCommerce shop and an unknown shop locally, and checks the popular-store list, **Track this store**, existing-cart import, adds, the heuristic cart read, removals, an empty basket and the dashboard.

To check the real sites, run `npm run test:live-stores` (optionally followed by store names, such as `ikea decathlon`) with the same isolated setup. It opens a visible Chromium window with the extension, searches each store, uses its own add button on a guest cart, opens the cart and reports what reached the dashboard. It never signs in, enters a location or buys anything, and reports bot protection as blocked. Screenshots and `results.json` go to `CARTFOLIO_PROBE_DIR` (default `probe-results`).

## Checks

```sh
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:amazon
```

Run the Amazon regression with the local pilot server running and the extension rebuilt. It serves controlled Amazon markup inside a temporary Chromium profile and verifies the full extension-to-dashboard flow. The separate multi-retailer fixture test requires a loopback server started with `CARTFOLIO_DEMO=1` and `CARTFOLIO_FIXTURES=1`, plus a build from `npm run extension -- --fixtures`. Fixture pages are unavailable in the normal local pilot.

The Flipkart and Myntra adapter checks use the real capture code with controlled retailer pages inside an isolated Chromium profile. Run `npm run test:flipkart` against a separate loopback pilot server. Set `NEXT_PUBLIC_APP_ORIGIN` on the server, and set `CARTFOLIO_ORIGIN` and `CARTFOLIO_EXTENSION_DIR` when building a pilot extension into a separate directory and running the test. The test intercepts retailer and photo requests locally. It covers Myntra listing and product adds, distinct sizes, quantity changes, incomplete bags, and removals. Before enabling Myntra in production, complete the retailer review and verify it against the live bag.

Run `npm run test:nykaa` against the same isolated pilot setup. It checks the switch, background shopping-bag reads after product and listing adds, shade variants, unit prices, quantity changes, removals, and preservation of the last cart when the bag fails to load.

Run `npm run test:athletic` against the isolated loopback pilot with the regular extension build. It exercises existing bags, automatic adds, quantities, removals, and the Reebok brand and checkout-step boundaries.

## Deploy to staging and production

1. Create distinct Supabase projects with the Mumbai region selected. Apply the SQL files in `supabase/migrations/` in numeric order. Set up Google OAuth in Supabase and Google Cloud. Add the deployed dashboard origin and `/api/auth/callback` to the Supabase redirect configuration. Use OAuth test users for the staging beta.
2. Import the app into Vercel. The included config selects Mumbai compute. Set the values from `.env.example` and keep `DATABASE_URL` server-side. Use the Supabase transaction pooler/database credentials with TLS and pooler-compatible settings. The server connection needs query and write rights in the private `cartfolio` schema. Deploy with the demo environment disabled. Confirm `/api/health` returns 200 and exercise account sign-in and callback handling on the deployed origin.
3. Set `CARTFOLIO_ORIGIN` to the HTTPS app origin and build with `npm run extension -- --production`. Package the contents of `extension-dist/production` for Chrome Web Store. Set `CHROME_EXTENSION_ID` in Vercel to the ID assigned to that build's Chrome Web Store item. For an unpacked private test build, use its installed extension ID in the staging deployment.
4. Review retailer terms and obtain authorization where required. In staging, enable a reviewed adapter by setting that retailer’s `live_enabled` to `true` in `cartfolio.store_flags`. Test a real authorized desktop session for each retailer, including variants, a confirmed add, quantity changes, a removal, an empty cart, missing estimates, single dates, ranges, and blocked or unavailable carts. Verify the displayed price is the retailer’s unit price and that captured delivery dates are scoped to the correct line and current shipping selection. Adjust the versioned selectors as required by that evidence.
5. Run a private beta. Confirm backups and restore in staging, rehearse rollback, set an uptime check on `/api/health`, and alert on sustained `request_failed` and per-store `cart_confirmation_needed` log events. Before submission, review the privacy policy for the actual operator, add a support contact, document retention in backups and logs, verify store listing disclosures and permission justifications, and provide the reviewer with test credentials and steps.
6. Release publicly only after all four integrations clear retailer review, pass real end-to-end testing, and Chrome Web Store review succeeds. Production retailer flags default to off. To pause a faulty integration, set only that store’s `live_enabled` to `false`. The API rejects its queued writes and the extension removes its registered script when it next refreshes.

## Capture and sync details

- Each profile opts in per store. The extension reads visible product and cart details in the browser. It does not poll a retailer API. Cart observations carry normalized delivery dates only, so raw shipping text and postal codes are never included in the payload.
- A confirmed add can sync before the shopper opens the cart. A complete snapshot establishes the baseline and confirms the active set; an explicit empty state is necessary to clear it. Incomplete pages keep the last observed cart and ask for a refresh.
- A confirmed add uploads immediately: the worker sends queued observations without first re-reading store settings (it refreshes those after the upload when they are a few minutes old, or at once if the server reports a paused store). After a change is saved, the worker signals open dashboard tabs in the same Chrome profile, and they refresh at once. In the local regression a search-result add reaches the dashboard in about 0.2–0.4 seconds. Dashboards elsewhere, such as on a phone, refresh every 5 seconds while visible and when they regain focus.
- When an add can only be confirmed by reading the cart, the background read starts as soon as the retailer acknowledges the add (its cart badge grows, it shows “Added to cart”, or Amazon opens its post-add page). A click with no acknowledgement still waits 1.6 seconds, and a later request never postpones an earlier read. The worker asks the hidden reader tab to read every 250 ms, because Chrome runs a background tab's own timers only about once a second. A cart page is never read while its HTML is still loading, so a partly parsed cart can't be recorded as removals.
- The moment a retailer acknowledges an add, open dashboards in the same profile show the product (name, price and photo from the page the shopper clicked) as an **Added … Syncing details** card, and mark the store **Updating…**. The card is display-only: it is not saved or added to history, and it is replaced when the store's cart read is saved, or removed after 25 seconds. With a 1-second cart page, the product shows about 0.1 seconds after the retailer's acknowledgement, and the complete cart is saved about 1.5 seconds after it.
- After a shopper uses an add or quantity control, that tab may report the change for 15 seconds even if they switch tabs before the retailer finishes updating, for example to check the dashboard.
- The extension queues up to 25 observations on disk. The worker retries on Chrome startup, popup refresh, new captures, and its one-minute timer. Pausing discards pending observations for that store. If the queue fills, reopen the cart after reconnecting. Older documents are ignored after a newer document is accepted; reload the retailer’s cart to refresh a stale tab.
- The web dashboard uses Supabase authentication. Extension credentials are stored separately and scoped to the paired Chrome profile. Disconnecting, replacing the profile, or deleting cart data invalidates the credential. Deleting cart data clears all captured items and history from active storage.

The private Amazon pilot and automated browser regression can run locally. The hosted Supabase/Google flow, the other retailer integrations, and the public rollout still require external verification and release approval.
