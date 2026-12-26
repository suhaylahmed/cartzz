# Cartzz

Cartzz helps shoppers decide whether to buy what’s already in their carts. Its Chrome extension syncs items from enabled retailers into one dashboard. **Find better deals** checks the exact item and variant, shows comparable offers, and includes delivery in the total when the retailer provides a charge.

## ForgeHacks December 2026

**Track** · Open Innovation

[Open the live Cartzz dashboard](https://web-production-05a278d7.up.railway.app/)

A lower price can mean a different size, a refurbished item, or a delivery fee that wipes out the difference. Cartzz starts with the item already in the shopper’s cart. The shopper can check the same product, compare similar options, or look for second-hand listings. Each result shows the retailer, what matched, the price and delivery details available, and when the page was checked.

### How Cartzz uses AI

1. The extension captures the product name, selected variant, observed price, and retailer link. The Next.js dashboard sends the selected item to the Python comparison service.
2. The model identifies the product and its variant, plans searches, proposes alternatives in Similar mode, and extracts candidate details from public listings.
3. The service checks those details against the retailer’s page. Missing or contradictory evidence affects whether a listing is shown as confirmed and eligible for a recommendation. The dashboard ranks eligible prices using the item price and any stated delivery charge.

The extension reads enabled carts from the shopper’s browser. Cartzz leaves ordering and payment with the retailer.

### Guided judge walkthrough

Open `/try` on the deployed dashboard. Four sample carts show products from Best Buy, Walmart, Amazon and IKEA in the Canadian market. The boxed notes explain where the item came from, how to start a check, and how to read the results. Start with the Sony WH-1000XM5 or Logitech M185 for an exact match. The IKEA lamp is a starting point for similar products.

Each comparison uses current retailer listings when the page can be read. Opening a card shows the modes. Selecting one starts the check. The sample page uses the deployed comparison service with server-side quotas and curated product IDs.

### Try the comparison UI locally

With Node.js 24 or newer, run these commands from a fresh checkout. The browser walkthrough uses sample offers and needs no retailer login or model API key.

```sh
npm ci
npx playwright install chromium
mkdir -p test-results/forgehacks
npm run test:deals-ui -- test-results/forgehacks
```

Open `test-results/forgehacks/deals-panel.png` to see the sample outcome. A ₹76,499 offer costs ₹77,498 with delivery, so a ₹76,999 offer with free delivery ranks first. The walkthrough also checks that an unusually low listing does not win the recommendation. Run `npm run demo` to open an empty local dashboard, then follow [the Chrome setup](#test-a-retailer-in-your-chrome-profile) to try cart capture.

### Built during ForgeHacks

Cartzz builds on an existing cart dashboard, extension, and early comparison agent. [Pre-event baseline, December 11, 2026](https://github.com/suhaylahmed/cartzz/commit/7cca8c6341c10e40ddf17328feda676ca0ef3755)

- Added the guided guest comparison at `/try`, including real sample products and live price checks without browser setup.
- Added a price breakdown to the result summary so shoppers can see the item cost and stated delivery charge used in the recommendation.
- Expanded comparison to saved-for-later items and more storefront currencies, added cross-retailer cart history, and added product-page delivery estimates for cart lines that are missing a date.
- Updated the Cartzz identity, landing page and extension package, and deployed the dashboard and comparison service on Railway.

The benchmark tests decisions on controlled fixtures. Live retailer coverage, delivery costs, and availability depend on the region and what each store exposes.

For setup and implementation details, see [the comparison agent](#research-agent-and-price-comparison), [the project checks](#checks), and [Railway deployment](#deploy-on-railway).

## Research agent and price comparison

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


Cartzz brings shopping carts into a signed-in web dashboard. It shows each item’s photo, variant, quantity, last observed price, and retailer-provided expected delivery date or date range. Open **History** to see synced additions, removals, and quantity changes from all retailers in one timeline. Use the retailer filter to narrow it to one storefront.

Search by product, variant, or retailer. Sort products within each retailer by price or soonest delivery, switch between grid and list views, and open a product’s details from its photo or delivery estimate.

## Test a retailer in your Chrome profile

The India storefront pilot includes Adidas, Nike, Reebok, and PUMA. Supported stores turn on after pairing. Open a retailer's bag to sync existing items. Cartzz also updates after **Add to Bag** or **Add to Cart** and when you edit the bag. The Reebok reader uses the bag step on its shared ABFRL host.

Install Node.js 24 or newer and open a terminal in this folder.

```sh
npm ci
npm run extension
npm run demo
```

1. Open [the dashboard](http://127.0.0.1:3000) in desktop Chrome or Brave.
2. In `chrome://extensions` or `brave://extensions`, click **Reload** on the previously loaded Cartzz extension. For a first installation, enable **Developer mode**, select **Load unpacked**, and choose `extension-dist/demo`.
3. Open **Cartzz** from Chrome’s Extensions menu. Select **Pair Chrome** if needed and enter the code on the pairing page. Supported stores are turned on automatically, and previously paused stores keep their settings. Approve Chrome's updated access if the browser requests it.
4. Refresh an open Amazon.in tab. Use **Add to cart** on a search result without opening its product page. Switch to Cartzz to see the add; an open dashboard tab updates without a reload. Try a second product, then open Amazon’s cart to confirm all lines and quantities, including any items already there before capture was enabled.
5. To test Nykaa, use **Add to Bag** on Nykaa. The dashboard updates from a background read of the shopping bag. Opening the bag also syncs existing items, quantity changes, and removals.

The dashboard starts empty and stores observations locally in Postgres through PGlite under the ignored `.demo-data` directory. Amazon India and Flipkart can sync a confirmed add from the product or results page. Cartzz can also read the retailer’s cart in a temporary background tab after an add. Flipkart gets up to two follow-up reads to catch delayed updates, and a cart the shopper opens takes priority over background checks. Flipkart's cart page renders only after an animation frame, which Chrome never runs in a background tab. A small page-world script (`extension/reader-shim.ts`, registered for `/viewcart` only) runs those callbacks on a timer while the tab is hidden, so the background read can see the cart. Cart entries with no observed delivery estimate say **Estimate unavailable**. Most stores leave the date out of the cart, so the extension also reads it from the product page or results card and adds it to the matching cart line. Dates seen for products outside the cart stay in the browser session. Relative promises such as “Tomorrow” are recorded as calendar dates in the store’s time zone at capture, and dates are read in the store page’s language.

Amazon Canada is included under the Amazon switch. When Amazon is **Partially enabled** after an update, turn it on and allow access to the additional Amazon storefronts. Each storefront keeps its own cart, currency, and history. Local carts and saved lists from an earlier device are available here if its local database was transferred or they were saved to a hosted Cartzz account. You can also open the current carts on the retailer sites to import them into this dashboard.

Use **Sync enabled carts** in the extension to refresh retailers you already track. When a store shows **Waiting for the first cart read** or **Open the cart to refresh**, open the cart while signed in to that retailer and set a delivery location if the store requires one. Cartzz keeps your last confirmed cart when a shop requires verification or the cart page is incomplete.

The sidebar uses official brand assets from [Amazon India](https://www.amazon.in/favicon.ico), [Flipkart](https://www.flipkart.com/favicon.ico), and the published app listings for [Myntra](https://play.google.com/store/apps/details?id=com.myntra.android) and [Nykaa](https://play.google.com/store/apps/details?id=com.fsn.nykaa). Product photos use allowlisted retailer image URLs and load without a dashboard referrer. Landing page product photos in `public/products/` come from Unsplash under the [Unsplash License](https://unsplash.com/license).

## Google sign-in

Cartzz talks to Google directly, so sign-in works with the local database and needs no Supabase project.

1. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), choose or create a project and fill in the app name and support email. Choose **External** as the audience.
2. Under **Clients**, create a client of type **Web application**. Add `http://127.0.0.1:3000/api/auth/google/callback` as an authorized redirect URI. For a hosted site, also add its HTTPS origin followed by `/api/auth/google/callback`. The address must match exactly: `localhost` and `127.0.0.1` count as different addresses.
3. Put the client ID and secret in the ignored `.env.local` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. On a hosted site, also set `CARTFOLIO_SESSION_SECRET` to at least 32 random characters. Changing that secret signs everyone out.
4. Under **Audience**, an app in **Testing** only lets in the test users listed there. Select **Publish app** to let anyone with a Google account sign in. Google enables that button once **Branding** has a public home page and privacy policy link, so the site must be hosted first. Cartzz asks only for the account identifier and email.

**Continue with Google** appears once both values are set, and the local admin form moves behind **Use the admin account instead**. Each Google account has its own carts and paired Chrome profile, separate from the admin account. A session lasts 30 days.

Run `npm run test:google` to check the whole flow in a browser against a stand-in for Google. It uses its own port and a temporary database. Stop other Next development servers in the same folder first, or use a separate working copy.

## Other stores (web stores)

**Popular stores** includes regional storefronts such as Nike, PUMA, IKEA, Reebok, Costco, eBay (Canada, UK, Australia, Germany, France, Italy and Spain), AliExpress US, and SHEIN, plus additional Amazon markets. Walmart, Target, Best Buy (US and Canada), Adidas (49 countries, with India as its own store) and Sephora (32 storefronts) have their own entries with regional cart links in the main store list. Cartzz stores each market's cart and currency separately. A retailer's selected country, sign-in, and delivery location determine which cart the site will show.

Besides the dedicated readers above, Cartzz can follow the cart on almost any shopping site. Each site is a *web store* with the id `web:<registrable domain>` (for example `web:ajio.com` or `web:plainstore.co.uk`).

- **Adding a new shop.** Turn on **New-store prompts** in the store extension and grant HTTPS access when Chrome asks. This lets Cartzz offer **Track this store** on unfamiliar shops. It checks shopping cues locally, and cart sync starts after you select **Track this store**. Choosing **Not now** hides that shop's prompt for 30 days. Turn off **New-store prompts** to stop the invitations. An account can track up to 120 additional web storefronts.
- **How the cart is read**, first match wins:
  1. The shop platform's own cart JSON, fetched from the shop's page with the shopper's session: Shopify `/cart.js`, WooCommerce Store API, Magento customer sections and BigCommerce storefront carts. Adds, quantity changes and removals are picked up without opening the cart.
  2. A cart recipe: declarative selectors (or a JSON endpoint) bundled in `extension/recipes/` or learned by the AI. AliExpress, IKEA, Best Buy, Adidas and Sephora have bundled recipes, shared by all the countries that use the same cart. A recipe can say that a row's price covers every unit (`priceIsTotal`), that quantities must add up to the store's own count (`units`), and that nothing else may read the cart while its markup is on the page (`owns`), so a cart that fails to load asks you to open it again and never records suggestions or an emptied cart. South Africa, Hungary, Romania, Hong Kong and the Gulf use a different Adidas cart, and Sephora's Gulf and India sites another, which the heuristic reads. A recipe can also name the cart page's saved-for-later rows (`saved`). IKEA's does, and the dashboard shows them under **Saved for later** inside the IKEA box, outside the cart count and subtotal. AliExpress loads long carts as you scroll, so its recipe also checks the cart's own item count and records nothing until every line has loaded.
  3. A heuristic reader on the cart page (`/cart`, `/bag`, `/basket`, `/trolley`, `/checkout/cart` and similar) that finds repeated product rows with a photo, name, price and quantity. When it can't find a confident cart it asks the shopper to check the page instead of recording a wrong one.
  Add-to-cart clicks on any page show the **Added … Syncing details** card from the page's product data, and trigger a fresh read.
- **AI recipe learning.** When the heuristic finds a likely cart it isn't sure of, the extension sends a masked outline of the cart's HTML (tags, classes and attribute names only; every text, price, link and image is replaced by a token) to `POST /api/extension/recipe/learn`. The server forwards it to the Python agent's `/cart-recipe` endpoint, which uses the provider in `CARTFOLIO_AI_PROVIDER` (`gemini` with `GEMINI_API_KEY`, or `openai` with `OPENAI_API_KEY`). A recipe is kept only if it reads the same number of lines locally, is shared by every account (it contains no personal data), and stops being served after 3 reported failures. Learning is limited per device, per store and per day (`CARTFOLIO_RECIPE_DAILY_LIMIT`).
- **Safety.** Product links are kept only on the store's own domain, with only product-identifying query parameters. Photos are kept only from the store's domain or a list of known image CDNs; anything else shows the placeholder. Prices keep the store's own currency.
- **Server switch.** In production, every web store needs the global `web` flag in `cartfolio.store_flags` set to `live_enabled = true` (migration `007_web_stores.sql` adds it switched off). Each web store also gets its own flag row, so a single store can be paused.

Run `npm run test:web-stores` against the isolated loopback pilot with the regular extension build (`CARTFOLIO_ORIGIN` and `CARTFOLIO_EXTENSION_DIR` set as for the Flipkart test). It serves a Shopify shop, a WooCommerce shop and an unknown shop locally, and checks the popular-store list, **Track this store**, existing-cart import, adds, the heuristic cart read, removals, an empty basket and the dashboard.

Run `npm run test:global-stores` with the same setup to check AliExpress, IKEA, Etsy and eBay UK. Its pages are cut down from the live carts. Etsy and eBay refuse automated browsers, so check those two by hand in your own Chrome after changing the reader.

Run `npm run test:retail` with the same setup to check Best Buy US and Canada, Adidas, and Sephora's five carts (US and Canada, Europe, UK, Asia-Pacific, Brazil and Mexico), including the traps their live pages showed: line totals, prices per 100 g, a quantity that lags behind the count, and an empty page for a cart that isn't empty. Add store ids such as `web:adidas.de` to run only those.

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

## Deploy on Railway

1. Create a Railway project with `web`, `agent`, and `Postgres` services. Deploy the repository root to both application services. The web service uses the root `Dockerfile`, `PORT=3000`, and a public HTTPS domain. Set the pre-deploy command to `node scripts/migrate.mjs` and the health check to `/api/health`. The migration command records applied migrations in Postgres.
2. Set the agent’s `RAILWAY_DOCKERFILE_PATH` to `shopping_agent/Dockerfile`, its `PORT` to `8090`, and its Railway health check to `/health`. Leave the agent on Railway’s private network. Configure `CARTFOLIO_AGENT_TOKEN` with a random secret and set the model and credentials for the selected `CARTFOLIO_AI_PROVIDER`.
3. On `web`, set `DATABASE_URL` to `${{Postgres.DATABASE_URL}}`, `CARTFOLIO_AGENT_URL` to `http://${{agent.RAILWAY_PRIVATE_DOMAIN}}:8090`, and `CARTFOLIO_AGENT_TOKEN` to `${{agent.CARTFOLIO_AGENT_TOKEN}}`. Set `CARTFOLIO_COMPARE_ENABLED=1` to enable price comparisons. Set the HTTPS `NEXT_PUBLIC_APP_ORIGIN`, Google client ID and secret, and a stable `CARTFOLIO_SESSION_SECRET` with at least 32 random characters. Add the HTTPS `/api/auth/google/callback` redirect to the Google client. Railway disables local admin sign-in and fixtures.
4. Set `CARTFOLIO_ORIGIN` to the HTTPS app origin and run `npm run extension -- --production`. ZIP the files inside `extension-dist/production` with `manifest.json` at the archive root. Upload the ZIP to the Chrome Web Store and set `CHROME_WEB_STORE_EXTENSION_ID` on `web` to the item ID assigned by Google. Use `CHROME_EXTENSION_ID` for an unpacked pilot with its own ID.
5. Review retailer terms and use an authorized desktop session for each live retailer test. Enable each reviewed integration in `cartfolio.store_flags` and check adds, quantity changes, removals, empty carts, and incomplete reads. Production retailer flags default to off. Pausing a flag causes the API to reject queued writes and the extension to stop reading that store on its next settings refresh.

## Capture and sync details

- Each profile opts in per store. The extension reads visible product and cart details in the browser. It does not poll a retailer API. Cart observations carry normalized delivery dates only, so raw shipping text and postal codes are never included in the payload.
- A confirmed add can sync before the shopper opens the cart. A complete snapshot establishes the baseline and confirms the active set; an explicit empty state is necessary to clear it. Incomplete pages keep the last observed cart and ask for a refresh.
- A confirmed add uploads immediately: the worker sends queued observations without first re-reading store settings (it refreshes those after the upload when they are a few minutes old, or at once if the server reports a paused store). After a change is saved, the worker signals open dashboard tabs in the same Chrome profile, and they refresh at once. In the local regression a search-result add reaches the dashboard in about 0.2–0.4 seconds. Dashboards elsewhere, such as on a phone, refresh every 5 seconds while visible and when they regain focus.
- When an add can only be confirmed by reading the cart, the background read starts as soon as the retailer acknowledges the add (its cart badge grows, it shows “Added to cart”, or Amazon opens its post-add page). A click with no acknowledgement still waits 1.6 seconds, and a later request never postpones an earlier read. The worker asks the hidden reader tab to read every 250 ms, because Chrome runs a background tab's own timers only about once a second. A cart page is never read while its HTML is still loading, so a partly parsed cart can't be recorded as removals.
- The moment a retailer acknowledges an add, open dashboards in the same profile show the product (name, price and photo from the page the shopper clicked) as an **Added … Syncing details** card, and mark the store **Updating…**. The card is display-only: it is not saved or added to history, and it is replaced when the store's cart read is saved, or removed after 25 seconds. With a 1-second cart page, the product shows about 0.1 seconds after the retailer's acknowledgement, and the complete cart is saved about 1.5 seconds after it.
- After a shopper uses an add or quantity control, that tab may report the change for 15 seconds even if they switch tabs before the retailer finishes updating, for example to check the dashboard.
- The extension queues up to 25 observations on disk. The worker retries on Chrome startup, popup refresh, new captures, and its one-minute timer. Pausing discards pending observations for that store. If the queue fills, reopen the cart after reconnecting. Older documents are ignored after a newer document is accepted; reload the retailer’s cart to refresh a stale tab.
- The web dashboard keeps its session in a signed, HTTP-only cookie. Extension credentials are stored separately and scoped to the paired Chrome profile. Disconnecting, replacing the profile, or deleting cart data invalidates the credential. Deleting cart data clears all captured items and history from active storage.

The private Amazon pilot and automated browser regression can run locally. Google sign-in on a hosted origin, the other retailer integrations, and the public rollout still require external verification and release approval.
