# ForgeHacks submission text

Paste these into Devpost. This file is a working note and does not need to be committed.

**Deadline:** Sunday, December 27, 2026, 12:00 PM ET (10:30 PM IST)

## Project title

Cartzz

## Short description

Cartzz checks the items already in your shopping carts for a better deal, and verifies each one against the store's own page.

## Track

Open Innovation

## Links

- Live demo: https://web-production-05a278d7.up.railway.app/try
- Code: https://github.com/suhaylahmed/cartzz
- Video: add your public YouTube or Vimeo link (3 minutes or less)

## Problem and target users

People leave items in carts across several stores, then try to work out by hand whether each one is worth buying. A lower price can be a different size, a refurbished unit, or an offer whose delivery fee wipes out the saving. Cartzz is for online shoppers who compare before they buy.

## What it does

A Chrome extension brings carts from different stores into one dashboard. For any item, the shopper can look for the same product, something similar, or a second-hand listing. Each result shows the store, what matched, the price, any stated delivery charge, and when the page was checked.

## Technical approach and how we used AI

The extension captures the product, variant and price from the cart. A Next.js app sends the item to a Python agent. The AI model identifies the exact product, writes different searches for each mode, names rival products for similar items, and reads the listings it finds.

The model proposes and the code decides. The agent checks price, variant, condition and stock against each store page. Contradictory matches are excluded, missing details are labeled, and in same-product checks an unusually low price can't win a recommendation. For the same product, eligible offers are ranked by item price plus any stated delivery charge. Similar items are scored on purpose, features, price, seller evidence and ratings.

An offline benchmark replays 192 comparison decisions with deliberately wrong AI answers, and all 192 come out correct. It tests decisions on fixtures, not live search coverage.

## Real-world impact

Shoppers can see when a cheaper-looking offer costs more after delivery, or isn't the same item. In our sample walkthrough, a ₹76,499 offer costs ₹77,498 with delivery, so a ₹76,999 offer with free delivery ranks first. A separate second-hand mode finds used and refurbished options and labels their condition. Anyone can try it without an account.

## What we added during the hackathon

Cartzz builds on an existing project. Before the event it had a cart dashboard, a Chrome extension, saved lists, and a first comparison agent that already had exact, similar and second-hand modes (December 11 baseline). On December 18 and 19, before building opened, we also added regional storefronts, prompts for unfamiliar stores, the first product-matching and pricing modules, and the offline benchmark.

During the event we added:

- Rewritten AI search wording for each of the three modes, AI-named rival products, direct store searches, and a search of resale sites
- New product and option matching rules with tests, and a script that evaluates live results across varied products
- A guided comparison at /try that works without an account
- A price breakdown showing the item cost and stated delivery charge behind each recommendation
- Comparisons for saved-for-later items and in each store's own currency
- One history across all stores, and delivery estimates from product pages
- Google sign-in, public deployment on Railway, and the Cartzz name and landing page

## Built with

Next.js, React, TypeScript, Chrome Extension (Manifest V3), Python, FastAPI, Playwright, OpenAI, Postgres, Railway

## Images to upload

Thumbnail: `forgehacks-thumbnail.png`. Gallery: the nine unedited website screenshots in `forgehacks-website-pictures/`.
