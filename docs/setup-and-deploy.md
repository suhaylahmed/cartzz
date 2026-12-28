# Checks, sign-in and deployment

[Back to the README](../README.md)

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

## Google sign-in

Cartzz talks to Google directly, so sign-in works with the local database and needs no Supabase project.

1. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), choose or create a project and fill in the app name and support email. Choose **External** as the audience.
2. Under **Clients**, create a client of type **Web application**. Add `http://127.0.0.1:3000/api/auth/google/callback` as an authorized redirect URI. For a hosted site, also add its HTTPS origin followed by `/api/auth/google/callback`. The address must match exactly: `localhost` and `127.0.0.1` count as different addresses.
3. Put the client ID and secret in the ignored `.env.local` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. On a hosted site, also set `CARTFOLIO_SESSION_SECRET` to at least 32 random characters. Changing that secret signs everyone out.
4. Under **Audience**, an app in **Testing** only lets in the test users listed there. Select **Publish app** to let anyone with a Google account sign in. Google enables that button once **Branding** has a public home page and privacy policy link, so the site must be hosted first. Cartzz asks only for the account identifier and email.

**Continue with Google** appears once both values are set, and the local admin form moves behind **Use the admin account instead**. Each Google account has its own carts and paired Chrome profile, separate from the admin account. A session lasts 30 days.

Run `npm run test:google` to check the whole flow in a browser against a stand-in for Google. It uses its own port and a temporary database. Stop other Next development servers in the same folder first, or use a separate working copy.

## Deploy on Railway

1. Create a Railway project with `web`, `agent`, and `Postgres` services. Deploy the repository root to both application services. The web service uses the root `Dockerfile`, `PORT=3000`, and a public HTTPS domain. Set the pre-deploy command to `node scripts/migrate.mjs` and the health check to `/api/health`. The migration command records applied migrations in Postgres.
2. Set the agent’s `RAILWAY_DOCKERFILE_PATH` to `shopping_agent/Dockerfile`, its `PORT` to `8090`, and its Railway health check to `/health`. Leave the agent on Railway’s private network. Configure `CARTFOLIO_AGENT_TOKEN` with a random secret and set the model and credentials for the selected `CARTFOLIO_AI_PROVIDER`.
3. On `web`, set `DATABASE_URL` to `${{Postgres.DATABASE_URL}}`, `CARTFOLIO_AGENT_URL` to `http://${{agent.RAILWAY_PRIVATE_DOMAIN}}:8090`, and `CARTFOLIO_AGENT_TOKEN` to `${{agent.CARTFOLIO_AGENT_TOKEN}}`. Set `CARTFOLIO_COMPARE_ENABLED=1` to enable price comparisons. Set the HTTPS `NEXT_PUBLIC_APP_ORIGIN`, Google client ID and secret, and a stable `CARTFOLIO_SESSION_SECRET` with at least 32 random characters. Add the HTTPS `/api/auth/google/callback` redirect to the Google client. Railway disables local admin sign-in and fixtures.
4. Set `CARTFOLIO_ORIGIN` to the HTTPS app origin and run `npm run extension -- --production`. ZIP the files inside `extension-dist/production` with `manifest.json` at the archive root. Upload the ZIP to the Chrome Web Store and set `CHROME_WEB_STORE_EXTENSION_ID` on `web` to the item ID assigned by Google. Use `CHROME_EXTENSION_ID` for an unpacked pilot with its own ID.
5. Review retailer terms and use an authorized desktop session for each live retailer test. Check adds, quantity changes, removals, empty carts, and incomplete reads. Migration `011_enable_stores.sql` turns on every listed store in `cartfolio.store_flags`. A store added by a later migration starts off, so turn it on in that migration once it is reviewed; `tests/store-flags.test.ts` fails until you do. To pause a store, set its `live_enabled` to `false`. Pausing a flag causes the API to reject queued writes and the extension to stop reading that store on its next settings refresh.
