# Extension, dashboard and stores

[Back to the README](../README.md)

## Dashboard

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
2. In `chrome://extensions` or `brave://extensions`, click **Reload** on the previously loaded Cartzz extension. For a first installation, enable **Developer mode**, select **Load unpacked**, and choose `extension-dist/demo`. From version 0.7.15, a running local build reloads itself within about a minute of `npm run extension` producing a new version.
3. Open **Cartzz** from Chrome’s Extensions menu. Select **Pair Chrome** if needed and enter the code on the pairing page. Supported stores are turned on automatically, and previously paused stores keep their settings. Approve Chrome's updated access if the browser requests it.
4. Refresh an open Amazon.in tab. Use **Add to cart** on a search result without opening its product page. Switch to Cartzz to see the add; an open dashboard tab updates without a reload. Try a second product, then open Amazon’s cart to confirm all lines and quantities, including any items already there before capture was enabled.
5. To test Nykaa, use **Add to Bag** on Nykaa. The dashboard updates from a background read of the shopping bag. Opening the bag also syncs existing items, quantity changes, and removals.

The dashboard starts empty and stores observations locally in Postgres through PGlite under the ignored `.demo-data` directory. Amazon India and Flipkart can sync a confirmed add from the product or results page. Cartzz can also read the retailer’s cart in a temporary background tab after an add. Flipkart gets up to two follow-up reads to catch delayed updates, and a cart the shopper opens takes priority over background checks. Flipkart's cart page renders only after an animation frame, which Chrome never runs in a background tab. A small page-world script (`extension/reader-shim.ts`, registered for `/viewcart` only) runs those callbacks on a timer while the tab is hidden, so the background read can see the cart. Cart entries with no observed delivery estimate say **Estimate unavailable**. Most stores leave the date out of the cart, so the extension also reads it from the product page or results card and adds it to the matching cart line. Dates seen for products outside the cart stay in the browser session. Relative promises such as “Tomorrow” are recorded as calendar dates in the store’s time zone at capture, and dates are read in the store page’s language.

Amazon Canada is included under the Amazon switch. When Amazon is **Partially enabled** after an update, turn it on and allow access to the additional Amazon storefronts. Each storefront keeps its own cart, currency, and history. Local carts and saved lists from an earlier device are available here if its local database was transferred or they were saved to a hosted Cartzz account. You can also open the current carts on the retailer sites to import them into this dashboard.

Use **Sync enabled carts** in the extension to refresh retailers you already track. When a store shows **Waiting for the first cart read** or **Open the cart to refresh**, open the cart while signed in to that retailer and set a delivery location if the store requires one. Cartzz keeps your last confirmed cart when a shop requires verification or the cart page is incomplete.

The sidebar uses official brand assets from [Amazon India](https://www.amazon.in/favicon.ico), [Flipkart](https://www.flipkart.com/favicon.ico), and the published app listings for [Myntra](https://play.google.com/store/apps/details?id=com.myntra.android) and [Nykaa](https://play.google.com/store/apps/details?id=com.fsn.nykaa). Product photos use allowlisted retailer image URLs and load without a dashboard referrer. Landing page product photos in `public/products/` come from Unsplash under the [Unsplash License](https://unsplash.com/license).

## Other stores (web stores)

**Popular stores** includes regional storefronts such as Nike, PUMA, IKEA, Reebok, Costco, eBay (Canada, UK, Australia, Germany, France, Italy and Spain), AliExpress US, and SHEIN, plus additional Amazon markets. Walmart, Target, Best Buy (US and Canada), Adidas (49 countries, with India as its own store) and Sephora (32 storefronts) have their own entries with regional cart links in the main store list. Cartzz stores each market's cart and currency separately. A retailer's selected country, sign-in, and delivery location determine which cart the site will show.

Besides the dedicated readers above, Cartzz can follow the cart on almost any shopping site. Each site is a *web store* with the id `web:<registrable domain>` (for example `web:ajio.com` or `web:plainstore.co.uk`).

- **Adding a new shop.** Turn on **New-store prompts** in the store extension and grant HTTPS access when Chrome asks. This lets Cartzz offer **Track this store** on unfamiliar shops. It checks shopping cues locally, and cart sync starts after you select **Track this store**. Choosing **Not now** hides that shop's prompt for 30 days. Turn off **New-store prompts** to stop the invitations. An account can track up to 120 additional web storefronts.
- **How the cart is read**, first match wins:
  1. The shop platform's own cart JSON, fetched from the shop's page with the shopper's session: Shopify `/cart.js`, WooCommerce Store API, Magento customer sections and BigCommerce storefront carts. Adds, quantity changes and removals are picked up without opening the cart.
  2. A cart recipe: declarative selectors (or a JSON endpoint) bundled in `extension/recipes/`, or learned by the AI in local pilot builds. AliExpress, IKEA, Best Buy, Adidas and Sephora have bundled recipes, shared by all the countries that use the same cart. A recipe can say that a row's price covers every unit (`priceIsTotal`), that quantities must add up to the store's own count (`units`), and that nothing else may read the cart while its markup is on the page (`owns`), so a cart that fails to load asks you to open it again and never records suggestions or an emptied cart. South Africa, Hungary, Romania, Hong Kong and the Gulf use a different Adidas cart, and Sephora's Gulf and India sites another, which the heuristic reads. A recipe can also name the cart page's saved-for-later rows (`saved`). IKEA's does, and the dashboard shows them under **Saved for later** inside the IKEA box, outside the cart count and subtotal. AliExpress loads long carts as you scroll, so its recipe also checks the cart's own item count and records nothing until every line has loaded.
  3. A heuristic reader on the cart page (`/cart`, `/bag`, `/basket`, `/trolley`, `/checkout/cart` and similar) that finds repeated product rows with a photo, name, price and quantity. When it can't find a confident cart it asks the shopper to check the page instead of recording a wrong one.
  Add-to-cart clicks on any page show the **Added … Syncing details** card from the page's product data, and trigger a fresh read.
- **AI recipe learning (local pilot builds only).** The production extension uses the bundled recipes and never sends a cart outline. In a local pilot build, when the heuristic finds a likely cart it isn't sure of, the extension sends a masked outline of the cart's HTML (tags, classes and attribute names only; every text, price, link and image is replaced by a token) to `POST /api/extension/recipe/learn`. The server forwards it to the Python agent's `/cart-recipe` endpoint, which uses the provider in `CARTFOLIO_AI_PROVIDER` (`gemini` with `GEMINI_API_KEY`, or `openai` with `OPENAI_API_KEY`). A recipe is kept only if it reads the same number of lines locally, is shared by every account (it contains no personal data), and stops being served after 3 reported failures. Learning is limited per device, per store and per day (`CARTFOLIO_RECIPE_DAILY_LIMIT`).
- **Safety.** Product links are kept only on the store's own domain, with only product-identifying query parameters. Photos are kept only from the store's domain or a list of known image CDNs; anything else shows the placeholder. Prices keep the store's own currency.
- **Server switch.** In production, every web store needs the global `web` flag in `cartfolio.store_flags` set to `live_enabled = true` (migration `007_web_stores.sql` adds it switched off and `011_enable_stores.sql` turns it on). Each web store also gets its own flag row, so a single store can be paused.

Run `npm run test:web-stores` against the isolated loopback pilot with the regular extension build (`CARTFOLIO_ORIGIN` and `CARTFOLIO_EXTENSION_DIR` set as for the Flipkart test). It serves a Shopify shop, a WooCommerce shop and an unknown shop locally, and checks the popular-store list, **Track this store**, existing-cart import, adds, the heuristic cart read, removals, an empty basket and the dashboard.

Run `npm run test:global-stores` with the same setup to check AliExpress, IKEA, Etsy and eBay UK. Its pages are cut down from the live carts. Etsy and eBay refuse automated browsers, so check those two by hand in your own Chrome after changing the reader.

Run `npm run test:retail` with the same setup to check Best Buy US and Canada, Adidas, and Sephora's five carts (US and Canada, Europe, UK, Asia-Pacific, Brazil and Mexico), including the traps their live pages showed: line totals, prices per 100 g, a quantity that lags behind the count, and an empty page for a cart that isn't empty. Add store ids such as `web:adidas.de` to run only those.

To check the real sites, run `npm run test:live-stores` (optionally followed by store names, such as `ikea decathlon`) with the same isolated setup. It opens a visible Chromium window with the extension, searches each store, uses its own add button on a guest cart, opens the cart and reports what reached the dashboard. It never signs in, enters a location or buys anything, and reports bot protection as blocked. Screenshots and `results.json` go to `CARTFOLIO_PROBE_DIR` (default `probe-results`).

## Capture and sync details

- Each profile opts in per store. The extension reads visible product and cart details in the browser. It does not poll a retailer API. Cart observations carry normalized delivery dates only, so raw shipping text and postal codes are never included in the payload.
- A confirmed add can sync before the shopper opens the cart. A complete snapshot establishes the baseline and confirms the active set; an explicit empty state is necessary to clear it. Incomplete pages keep the last observed cart and ask for a refresh.
- A confirmed add uploads immediately: the worker sends queued observations without first re-reading store settings (it refreshes those after the upload when they are a few minutes old, or at once if the server reports a paused store). After a change is saved, the worker signals open dashboard tabs in the same Chrome profile, and they refresh at once. In the local regression a search-result add reaches the dashboard in about 0.2–0.4 seconds. Dashboards elsewhere, such as on a phone, refresh every 5 seconds while visible and when they regain focus.
- When an add can only be confirmed by reading the cart, the background read starts as soon as the retailer acknowledges the add (its cart badge grows, it shows “Added to cart”, or Amazon opens its post-add page). A click with no acknowledgement still waits 1.6 seconds, and a later request never postpones an earlier read. The worker asks the hidden reader tab to read every 250 ms, because Chrome runs a background tab's own timers only about once a second. A cart page is never read while its HTML is still loading, so a partly parsed cart can't be recorded as removals.
- The moment a retailer acknowledges an add, open dashboards in the same profile show the product (name, price and photo from the page the shopper clicked) as an **Added … Syncing details** card, and mark the store **Updating…**. The card is display-only: it is not saved or added to history, and it is replaced when the store's cart read is saved, or removed after 25 seconds. With a 1-second cart page, the product shows about 0.1 seconds after the retailer's acknowledgement, and the complete cart is saved about 1.5 seconds after it.
- After a shopper uses an add or quantity control, that tab may report the change for 15 seconds even if they switch tabs before the retailer finishes updating, for example to check the dashboard.
- The extension queues up to 25 observations on disk. The worker retries on Chrome startup, popup refresh, new captures, and its one-minute timer. Pausing discards pending observations for that store. If the queue fills, reopen the cart after reconnecting. Older documents are ignored after a newer document is accepted; reload the retailer’s cart to refresh a stale tab.
- The web dashboard keeps its session in a signed, HTTP-only cookie. Extension credentials are stored separately and scoped to the paired Chrome profile. Disconnecting, replacing the profile, or deleting cart data invalidates the credential. Deleting cart data clears all captured items and history from active storage.

The automated browser regressions use controlled retailer pages. Live capture varies by store, so check each retailer by hand after changing its reader.
