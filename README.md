# Cartzz

![Cartzz: every cart, one place, better deals](docs/images/cover.jpg)

**Cartzz checks the items already in your shopping carts for a better deal.** A Chrome extension brings carts from different stores into one dashboard. An AI agent then looks for the same item, something similar, or a second-hand listing, and code checks what it finds against the store's own page before recommending it.

**[Try a live comparison](https://web-production-05a278d7.up.railway.app/try)** (no sign-in or extension needed) · **[Add to Chrome](https://chromewebstore.google.com/detail/cartzz/fphgfconmfjpkihelnnnpodfdhdejkjf)** · [Open the dashboard](https://web-production-05a278d7.up.railway.app/)

**The Cartzz extension is published on the Chrome Web Store.** Judges can install it and try it here: **[Cartzz on the Chrome Web Store](https://chromewebstore.google.com/detail/cartzz/fphgfconmfjpkihelnnnpodfdhdejkjf)**

ForgeHacks December 2026 · **Track: Open Innovation**

## The problem

People leave items in carts across several stores, then try to work out by hand whether each one is worth buying. A lower price can be a different size, a refurbished unit, or an offer whose delivery fee wipes out the saving.

Cartzz is for online shoppers who compare before they buy. It starts from the exact item and variant in the cart, so the comparison answers one question: is there a better deal on this? Each result shows the store, what matched, the price and any stated delivery charge, and when the page was checked. Ordering and payment stay with the store.

![In this sample, the lowest listed price loses once delivery is added](docs/images/real-total.jpg)

## How Cartzz uses AI

```mermaid
flowchart LR
  cart[Store cart] --> ext[Chrome extension]
  ext --> web[Next.js dashboard and API]
  web <--> db[(Postgres)]
  web --> agent[Python comparison agent]
  agent <--> model[AI model: OpenAI or Gemini]
  agent <--> pages[Public store pages]
  agent --> checks[Price, variant, condition and stock checks]
  checks --> web
```

1. **Understand the item.** The model identifies the product, brand, model and variant from the cart line.
2. **Plan the search.** It writes different searches for each mode. For similar items it names rival products, and each one is then searched for by name.
3. **Read listings.** It extracts the price, condition, stock and delivery details from public store pages.
4. **Verify in code.** The agent checks those details against the page. Contradictory matches are excluded, missing details are labeled, and in same-product checks an unusually low price can't win a recommendation.
5. **Rank.** For the same product, eligible offers are ranked by item price plus any stated delivery charge. Similar items are scored on purpose, features, price, seller evidence and ratings.

The model proposes and the code decides, so an answer from the model that the page doesn't support is not recommended.

## Try it in two minutes

1. Open [the sample carts](https://web-production-05a278d7.up.railway.app/try). They hold real products from Best Buy, Walmart, Amazon and IKEA in Canada.
2. Select **Find better deals** on the Sony WH-1000XM5, then **Same product**. Results appear as pages are checked, and a check can take up to 75 seconds.
3. Expand the activity log to see which pages were checked, then compare the matched variant, stock and delivery charge on each result.

![Sample carts on the try page](docs/images/try-page.jpg)

These are live checks, so results depend on what each store shows at that moment.

### Try it with your own carts

1. Install [Cartzz from the Chrome Web Store](https://chromewebstore.google.com/detail/cartzz/fphgfconmfjpkihelnnnpodfdhdejkjf).
2. Open Cartzz from Chrome's Extensions menu, select **Pair Chrome**, and enter the code on the pairing page. Sign in with Google if asked.
3. Open your cart on a supported store. Its items appear in [the dashboard](https://web-production-05a278d7.up.railway.app/), ready to compare.

## Run it locally

You need Node.js 24 or newer. This walkthrough uses sample offers and needs no store login or API key. To run live comparisons, see [API keys and services](#api-keys-and-services).

```sh
npm ci
npx playwright install chromium
mkdir -p test-results/forgehacks
npm run test:deals-ui -- test-results/forgehacks
```

Open `test-results/forgehacks/deals-panel.png` to see the outcome. A ₹76,499 offer costs ₹77,498 with delivery, so a ₹76,999 offer with free delivery ranks first.

To try cart capture, run `npm run extension` and `npm run demo`, then follow [the Chrome setup](docs/extension-and-stores.md#test-a-retailer-in-your-chrome-profile).

## API keys and services

**Just trying Cartzz?** You need nothing. The [live demo](https://web-production-05a278d7.up.railway.app/try) works with no keys, account or extension.

**Running the AI agent yourself** needs one AI provider. Usage is billed to your own account.

| Option | Keys | How it finds listings |
| --- | --- | --- |
| **OpenAI** (simplest) | [`OPENAI_API_KEY`](https://platform.openai.com/api-keys) | OpenAI's built-in web search |
| **Gemini** | [`GEMINI_API_KEY`](https://aistudio.google.com/apikey) and [`BRAVE_SEARCH_API_KEY`](https://brave.com/search/api/) | Brave Search finds pages and Gemini reads them |

You don't need API keys from any store, because the agent reads public store pages. Google sign-in and a hosted Postgres database are only needed when you [deploy it](docs/setup-and-deploy.md).

### Set up the agent

You need Node.js 24 or newer and Python 3.12. These commands are for macOS and Linux.

1. Install everything:

   ```sh
   npm ci
   python3.12 -m venv .venv
   .venv/bin/python -m pip install -r shopping-agent.requirements.txt
   .venv/bin/python -m playwright install chromium
   .venv/bin/python -m patchright install chromium
   ```

2. Run `openssl rand -hex 32` to make a shared secret. The dashboard uses it to talk to the agent.

3. Create `.env.agent` in the project folder:

   ```sh
   CARTFOLIO_AI_PROVIDER=openai
   OPENAI_API_KEY=your-openai-key
   CARTFOLIO_AGENT_TOKEN=your-shared-secret
   ```

   For Gemini, set `CARTFOLIO_AI_PROVIDER=gemini` and use `GEMINI_API_KEY` and `BRAVE_SEARCH_API_KEY` instead of the OpenAI key.

4. Create `.env.local` in the same folder, with the same secret:

   ```sh
   CARTFOLIO_COMPARE_ENABLED=1
   CARTFOLIO_AGENT_URL=http://127.0.0.1:8090
   CARTFOLIO_AGENT_TOKEN=your-shared-secret
   ```

5. Run `npm run agent` in one terminal and `npm run dev` in another, then open `http://127.0.0.1:3000/try`.

Git ignores both files, so your keys stay on your machine. See [the agent docs](docs/comparison-agent.md) for models, limits and other settings.

## What was built during ForgeHacks

Cartzz builds on an existing project. Building opened on December 20, 2026 at 12:00 PM ET.

**Before the event**

- The cart dashboard, the Chrome extension, saved lists, and a first comparison agent that already had exact, similar and second-hand modes. See the [December 11 baseline](https://github.com/suhaylahmed/cartzz/commit/7cca8c6341c10e40ddf17328feda676ca0ef3755).
- Work from December 18 and 19: Amazon Canada and regional storefronts, prompts for unfamiliar stores, the first product-matching and pricing modules, and the offline benchmark. It was first committed on December 25 in [`ff90b43`](https://github.com/suhaylahmed/cartzz/commit/ff90b43), together with event work.

**During the event (December 24 to 26)**

- **Smarter searches.** Rewritten AI search wording for each of the three modes, AI-named rival products, direct store searches, and a dedicated search of resale sites.
- **Stricter matching.** New product and option matching rules with tests, plus a script that evaluates live results across very different products.
- **A guided guest comparison** at `/try`, with real sample products and live checks.
- **A price breakdown** showing the item cost and stated delivery charge behind each recommendation.
- **More to compare.** Saved-for-later items, and comparisons in each store's own currency.
- **More cart context.** One history across all stores, and delivery estimates from product pages for cart lines with no date.
- **A public release.** Direct Google sign-in, deployment on Railway, and the Cartzz name, landing page and extension package.

## Tests

| Check | Command |
| --- | --- |
| Types and unit tests | `npm run typecheck` and `npm test` |
| Agent unit tests | `python -m unittest discover -s shopping_agent -t .` |
| 192 offline comparison decisions | `python -m shopping_agent.benchmark` |
| Comparison UI in a browser | `npm run test:deals-ui` |

The benchmark tests decisions on controlled fixtures, not real-world search coverage. Live coverage, delivery costs and stock depend on the region and on what each store exposes.

## Built with

Next.js, React and TypeScript · Chrome Manifest V3 · Python, FastAPI and Playwright · OpenAI or Gemini · Postgres · Railway

## More documentation

- [Comparison agent](docs/comparison-agent.md): setup, verification rules, ranking and store permissions
- [Extension, dashboard and stores](docs/extension-and-stores.md): Chrome setup, how carts are read, and what is stored
- [Checks, sign-in and deployment](docs/setup-and-deploy.md): the full test list, Google sign-in and Railway
