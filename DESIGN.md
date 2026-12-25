---
name: Cartzz
description: A product-first workspace for browsing shopping carts and checking their delivery estimates.
colors:
  paper: "#f7f8fa"
  surface: "#ffffff"
  ink: "#0c1a3d"
  muted: "#4c5563"
  divider: "#dfe4eb"
  blue: "#066dff"
  blue-ink: "#164fab"
  blue-tint: "#edf4ff"
  navy: "#0c1a3d"
  navy-muted: "#c6d8f4"
  green: "#aef51a"
  green-ink: "#22652c"
  green-tint: "#eff9dd"
  on-primary: "#ffffff"
typography:
  display:
    fontFamily: "Inter Variable, Segoe UI, sans-serif"
    fontSize: "2.75rem"
    fontWeight: 700
    lineHeight: 1.08
    letterSpacing: "-0.04em"
  body:
    fontFamily: "Inter Variable, Segoe UI, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  control: "10px"
  panel: "14px"
spacing:
  control: "8px"
  retailer-gap: "25px"
components:
  button-primary:
    backgroundColor: "{colors.blue}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.control}"
    padding: "8px 13px"
  product-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
---

# Cartzz

## Overview

The dashboard opens on a cart overview with a direct link to the next expected delivery. Retailer navigation stays separate from the workspace. The Chrome popup shares the palette, typeface, and button treatment.

## Colors

Use a light blue wash for All carts and the Chrome popup. On an individual cart, use orange for Amazon India, soft blue and yellow for Flipkart, rose and peach for Myntra, and pink and lilac for Nykaa. Paint the wash across the workspace while keeping text and cart controls on the centered content grid. Transition the colors on retailer selection and apply them immediately for reduced motion. Use navy for onboarding, saturated blue for primary actions, and pale blue for selection and focus. Darker green identifies observed delivery estimates and tracking states. Keep status labels next to their indicators and use official brand marks beside retailer names on the dashboard and in the popup.

## Typography

Use Inter for headings, navigation, prices, dates, and item details. Keep quantities and monetary values tabular.

## Layout

Keep products grouped by retailer. Place search, sorting, and the view switch above the products. Use a photo-led grid by default and offer a compact list for scanning larger carts. Move navigation above the workspace on smaller screens and place store actions under the sync timestamp when space is tight. Group history by day in India time.

## Elevation & Depth

Separate the workspace, navigation, and panels with surface colors and one-pixel borders.

## Components

A product photo or delivery control opens a keyboard-accessible details panel. The product title links to the retailer when a URL is available. Display missing estimates as text. Pairing and destructive actions have explicit confirmation steps.

Primary buttons use a vertical blue gradient, a `#045ede` edge, a subtle top highlight, white labels, and a 10 px radius. The rounded profile and blue endpoints come from the supplied sign-up screenshot. The center is darker to improve white-label contrast. Use this style for Open cart, pairing, and the popup’s retailer actions and dashboard link. Secondary buttons use the same shape with white surfaces and a neutral border.

The public Dropmax homepage provided the reference for the Inter typography, near-black text, white surfaces, lime `#aef51a` brand accent, and bright blue calls to action. Cartzz applies those choices to retailer navigation, the product workspace, and its own cart mark. [Dropmax homepage](https://dropmax.io/)

## Logo

The icon is one shopping cart with more nested behind it, like parked trolleys: every store’s cart in one place. The carts are white and fade back on a blue tile, with lime wheels. The wordmark is lowercase “cartzz” in rounded geometric letters based on Outfit (SIL Open Font License). “cart” is navy, and the two z’s are blue and lighter blue, fading back like the carts. Files live in `public/brand/`, and the app draws them from `app/ui/brand.tsx`.

On blue or dark backgrounds use the `-reversed` files, where the letters are white and the tile has a thin light outline. Use the `-mono` files when only one color is available. At 16 px use `icon-16`, which nests one cart instead of two.

Blue leads. Headings and text share the wordmark’s navy. Lime is an accent for the wheels, deals and live status, so avoid large lime areas.
