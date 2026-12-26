# Product

<!-- impeccable:product-schema 1 -->
## Platform
web

## Stack
Next.js, Postgres, Google sign-in, a Python comparison agent, Railway, and a TypeScript Manifest V3 extension for desktop Chrome.

## Users
People shopping across several online stores who want to see their carts in one place and check whether an item has a better deal before they buy.

## Product Purpose
Show the latest observed cart and change history per store. Capture the expected delivery date or range for an item when the retailer shows it. Check a cart item against the same product, similar options and second-hand listings, with any stated delivery charge included.

## Operating Context
One active capture profile per account. The signed-in dashboard works on phones and desktop browsers. Storefronts in several countries, each with its own cart and currency. Supported stores turn on after pairing and can be paused, and capture is read-only.

## Product Principles
- Put store, product, quantity, price, and expected delivery in the same scan.
- Distinguish confirmed, incomplete, paused, and unavailable cart data.
- Make pairing, pausing, and deleting available without asking for retailer credentials.
