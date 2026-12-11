# Product

<!-- impeccable:product-schema 1 -->
## Platform
web

## Stack
Next.js, Supabase Postgres and Google sign-in, Vercel, and a TypeScript Manifest V3 extension for desktop Chrome.

## Users
People shopping across Myntra, Flipkart, Amazon India, and Nykaa who want to check their carts later without revisiting four stores.

## Product Purpose
Show the latest observed cart and change history per store. Capture the expected delivery date or range for an item when the retailer shows it.

## Operating Context
One active capture profile per account. The signed-in dashboard works on phones and desktop browsers. Indian storefronts and INR. Explicit store opt-in and read-only capture. Release only after all four real integrations clear review and pass testing.

## Product Principles
- Put store, product, quantity, price, and expected delivery in the same scan.
- Distinguish confirmed, incomplete, paused, and unavailable cart data.
- Make pairing, pausing, and deleting available without asking for retailer credentials.
