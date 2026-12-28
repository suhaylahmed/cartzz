import { isIP } from "node:net";
import { z } from "zod";
import { cartStore, historyScope, observationSchema } from "@/lib/cart";
import { comparisonInput, comparisonMode } from "@/lib/comparison";
import { deleteListInput, removeSavedInput, saveInput } from "@/lib/saved";
import { adminEmail, currentUser, finishGoogleSignIn, googleConfigured, returnPath, signInAdmin, signInDemo, signOut,
  startGoogleSignIn, supabaseAuth } from "@/server/auth";
import { adminAuthEnabled, appOrigin, database, demoMode, localDataMode } from "@/server/db";
import * as repo from "@/server/repository";
import { compareCartItem, compareTryProduct, openSavedProduct } from "@/server/comparison";
import { learnInput, learnRecipe, recipeFor, recordRecipeResult, resultInput } from "@/server/recipes";
import { regionalRetailers, webStoreId } from "@/lib/web-stores";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;
const hexDigest = z.string().regex(/^[a-f0-9]{64}$/);
const pairing = z.strictObject({ tokenDigest: hexDigest, codeDigest: hexDigest });
const approval = z.strictObject({ id: z.uuid(), code: z.string().regex(/^[A-F0-9]{8}$/) });
const consent = z.strictObject({ store: cartStore, enabled: z.boolean(), name: z.string().max(200).optional() });
const retailerConsent = z.strictObject({ retailer: z.enum(regionalRetailers), enabled: z.boolean() });
const pause = z.strictObject({ store: cartStore });
const redirect = z.strictObject({ next: z.string().max(55).optional() });
const adminLogin = z.strictObject({
  email: z.string().trim().min(3).max(200),
  password: z.string().min(1).max(200),
  next: z.string().max(55).optional()
});
const cursor = z.string().regex(/^\d{1,18}$/).optional();
const tryComparisonInput = z.strictObject({ product: z.string().regex(/^[a-z0-9-]{1,48}$/),
  mode: comparisonMode, fresh: z.boolean().optional() });

function json(value: unknown, status = 200, retryAfter?: number) {
  return Response.json(value, { status, headers: {
    "Cache-Control": "no-store", ...(retryAfter ? { "Retry-After": String(retryAfter) } : {}),
  } });
}

async function body<T>(request: Request, schema: z.ZodType<T>) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    throw new repo.HttpError(415, "A JSON request is required.");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new repo.HttpError(400, "A request body is required.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 220_000) {
      await reader.cancel();
      throw new repo.HttpError(413, "The cart observation is too large.");
    }
    chunks.push(value);
  }
  try { return schema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
  catch { throw new repo.HttpError(400, "The submitted values are invalid."); }
}

function deviceToken(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) throw new repo.HttpError(401, "Pair this Chrome profile to continue.");
  return token;
}

/** Extensions after 0.7.13 send their version, and know every storefront in the catalog. */
const listsAllStorefronts = (request: Request) => request.headers.has("x-cartzz-version");

function requireDashboardOrigin(request: Request) {
  if (request.headers.get("origin") !== appOrigin()) throw new repo.HttpError(403, "Invalid request origin.");
}

function requestSource(request: Request) {
  const header = process.env.RAILWAY_ENVIRONMENT_ID ? "x-real-ip"
    : process.env.VERCEL ? "x-vercel-forwarded-for" : null;
  const address = header && request.headers.get(header)?.trim();
  return address && isIP(address) ? address : "local";
}

function requireExtensionOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if ((demoMode() || localDataMode()) && (!origin || /^chrome-extension:\/\/[a-p]{32}$/.test(origin))) return;
  const allowed = [process.env.CHROME_EXTENSION_ID, process.env.CHROME_WEB_STORE_EXTENSION_ID]
    .filter((id): id is string => !!id && /^[a-p]{32}$/.test(id));
  if (!allowed.length || (origin && !allowed.some(id => origin === "chrome-extension://" + id))) {
    throw new repo.HttpError(403, "This extension build is unavailable.");
  }
}

type Context = { params: Promise<{ action: string[] }> };
async function handle(request: Request, context: Context) {
  const path = (await context.params).action.join("/");
  const url = new URL(request.url);
  try {
    if (request.method === "GET" && path === "config") return json({
      demo: demoMode(), admin: adminAuthEnabled(), google: googleConfigured(),
      ...(adminAuthEnabled() ? { adminEmail: adminEmail() } : {})
    });
    if (request.method === "GET" && path === "health") {
      await (await database()).query("select 1 from cartfolio.store_flags limit 1");
      return json({ ok: true });
    }
    if (request.method === "GET" && path === "auth/callback") {
      const code = url.searchParams.get("code");
      if (code && !demoMode()) {
        const { error } = await (await supabaseAuth()).auth.exchangeCodeForSession(code);
        if (!error) return Response.redirect(appOrigin() + returnPath(url.searchParams.get("next")), 303);
      }
      return Response.redirect(appOrigin() + "/?sign-in=failed", 303);
    }
    if (request.method === "GET" && path === "auth/google/callback") {
      const next = await finishGoogleSignIn(url.searchParams);
      return new Response(null, { status: 303, headers: { Location: appOrigin() + next, "Cache-Control": "no-store" } });
    }
    if (path.startsWith("extension/")) {
      requireExtensionOrigin(request);
      if (request.method === "GET" && path === "extension/state") {
        return json(await repo.deviceState(deviceToken(request), listsAllStorefronts(request)));
      }
      if (request.method === "GET" && path === "extension/recipe") {
        return json(await recipeFor(deviceToken(request), webStoreId.parse(url.searchParams.get("store"))));
      }
      if (request.method === "POST") {
        if (path === "extension/pair") {
          const { tokenDigest, codeDigest } = await body(request, pairing);
          const source = (process.env.RAILWAY_ENVIRONMENT_ID ? request.headers.get("x-real-ip") :
            request.headers.get("x-vercel-forwarded-for"))?.trim();
          return json(await repo.startPairing(tokenDigest, codeDigest, source && isIP(source) ? source : "local"), 201);
        }
        const token = deviceToken(request);
        if (path === "extension/defaults") return json(await repo.enableDefaultStores(token, listsAllStorefronts(request)));
        if (path === "extension/retailer-consent") {
          const { retailer, enabled } = await body(request, retailerConsent);
          return json(await repo.setRetailerConsent(token, retailer, enabled));
        }
        if (path === "extension/consent") {
          const { store, enabled, name } = await body(request, consent);
          return json(await repo.setConsent(store, enabled, { token }, name));
        }
        if (path === "extension/observe") return json(await repo.applyObservation(token, await body(request, observationSchema)));
        if (path === "extension/recipe/learn") return json(await learnRecipe(token, await body(request, learnInput)));
        if (path === "extension/recipe/result") return json(await recordRecipeResult(token, await body(request, resultInput)));
      }
      throw new repo.HttpError(404, "Endpoint unavailable.");
    }
    if (request.method === "POST") {
      requireDashboardOrigin(request);
      if (path === "try/compare") {
        const { product, mode, fresh } = await body(request, tryComparisonInput);
        const result = await compareTryProduct(requestSource(request), product, mode, fresh ?? false, request.signal);
        if (result instanceof Response) return result;
        throw new repo.HttpError(503, "The price comparison stream is unavailable.");
      }
      if (path === "auth/sign-in") {
        const { next } = await body(request, redirect);
        if (demoMode()) {
          await signInDemo();
          return json({ url: returnPath(next) });
        }
        return json({ url: await startGoogleSignIn(next) });
      }
      if (path === "auth/google") {
        const { next } = await body(request, redirect);
        return json({ url: await startGoogleSignIn(next) });
      }
      if (path === "auth/admin") {
        if (!adminAuthEnabled()) throw new repo.HttpError(404, "Endpoint unavailable.");
        const { email, password, next } = await body(request, adminLogin);
        await signInAdmin(email, password);
        return json({ url: returnPath(next) });
      }
      if (path === "auth/sign-out") {
        await signOut();
        return json({ ok: true });
      }
    }
    const user = await currentUser();
    if (request.method === "GET") {
      if (path === "dashboard") return json({ ...(await repo.dashboard(user.id)), email: user.email });
      if (path === "saved/product") {
        const productUrl = await openSavedProduct(user.id, z.uuid().parse(url.searchParams.get("itemId")), request.signal);
        return new Response(null, { status: 303, headers: { Location: productUrl, "Cache-Control": "no-store" } });
      }
      if (path === "history") {
        const store = historyScope.parse(url.searchParams.get("store") ?? "all");
        return json(await repo.history(user.id, store, cursor.parse(url.searchParams.get("before") ?? undefined)));
      }
    }
    if (request.method === "POST") {
      if (path === "compare") {
        const result = await compareCartItem(user.id, await body(request, comparisonInput), request.signal,
          request.headers.get("accept")?.includes("application/x-ndjson"),
          request.headers.get("x-cartfolio-results") === "offers-only");
        return result instanceof Response ? result : json(result);
      }
      if (path === "saved/add") return json(await repo.saveOffer(user.id, await body(request, saveInput)), 201);
      if (path === "saved/remove") {
        await repo.removeSaved(user.id, (await body(request, removeSavedInput)).itemId);
        return json({ ok: true });
      }
      if (path === "saved/delete-list") {
        await repo.deleteList(user.id, (await body(request, deleteListInput)).listId);
        return json({ ok: true });
      }
      if (path === "device/approve") {
        const { id, code } = await body(request, approval);
        await repo.approvePairing(user.id, id, code);
        return json({ ok: true });
      }
      if (path === "stores/pause") {
        const { store } = await body(request, pause);
        return json(await repo.setConsent(store, false, { user: user.id }));
      }
      if (path === "device/disconnect" || path === "data/delete") {
        await repo.disconnect(user.id, path === "data/delete");
        return json({ ok: true });
      }
    }
    throw new repo.HttpError(404, "Endpoint unavailable.");
  } catch (error) {
    if (error instanceof repo.HttpError) return json({ error: error.message }, error.status, error.retryAfter);
    if (error instanceof z.ZodError) return json({ error: "Invalid request values." }, 400);
    console.error(JSON.stringify({ event: "request_failed", route: path, code: String((error as { code?: string }).code ?? "unknown") }));
    return json({ error: "Cartzz is temporarily unavailable. Try again." }, 503);
  }
}

export const GET = handle;
export const POST = handle;
