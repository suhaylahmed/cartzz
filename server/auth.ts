import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { adminAuthEnabled, appOrigin, demoMode, loopbackApp } from "./db";
import { googleAuthorizeUrl, googleClient, newGoogleFlow, redeemGoogleCode } from "./google";
import { HttpError } from "./repository";

const runtime = globalThis as typeof globalThis & {
  cartfolioDemoSecret?: string;
  cartfolioAdminLock?: { fails: number; until: number };
};
const demoCookie = "cartfolio-demo";
const adminCookie = "cartfolio-admin";
const googleCookie = "cartfolio-google";
const googleFlowCookie = "cartfolio-google-flow";
const sessionDays = 30;
const flowMinutes = 10;

/** Google sign-in handled by this server. Hosted sessions need a fixed secret, or every restart would sign people out. */
function directGoogle() {
  return loopbackApp() || (sessionSecret()?.length ?? 0) >= 32 ? googleClient() : null;
}

export function googleConfigured() {
  return Boolean(directGoogle()) || supabaseConfigured();
}

function supabaseConfigured() {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}

export function adminEmail() {
  return process.env.CARTFOLIO_ADMIN_EMAIL?.trim().toLowerCase() || "admin@cartfolio.local";
}

function adminPassword() {
  return process.env.CARTFOLIO_ADMIN_PASSWORD || "cartfolio-admin";
}

function adminUserId(email: string) {
  return stableUserId("cartfolio-admin-user:" + email);
}

/** The same input always gives the same account id. */
function stableUserId(name: string) {
  const hex = createHash("sha256").update(name).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(12, 15)}-8${hex.slice(15, 18)}-${hex.slice(18, 30)}`;
}

function sameSecret(left: string, right: string) {
  return timingSafeEqual(createHash("sha256").update(left).digest(), createHash("sha256").update(right).digest());
}

function sessionSecret() {
  return process.env.CARTFOLIO_SESSION_SECRET || process.env.CARTFOLIO_DEMO_SECRET;
}

function signature(user: string) {
  const secret = sessionSecret() ||
    (runtime.cartfolioDemoSecret ??= randomBytes(32).toString("hex"));
  return createHmac("sha256", secret).update(user).digest("hex");
}

export async function supabaseAuth() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new HttpError(503, "Google sign-in is not configured.");
  const jar = await cookies();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: changes => {
        for (const { name, value, options } of changes) jar.set(name, value, options);
      }
    },
    cookieOptions: { httpOnly: true, secure: true, sameSite: "lax", path: "/" }
  });
}

export async function currentUser(): Promise<{ id: string; email: string | null }> {
  const admin = await adminSession();
  if (admin) return admin;
  const google = await googleSession();
  if (google) return google;
  if (demoMode()) {
    const cookie = (await cookies()).get(demoCookie)?.value ?? "";
    const [id, proof] = cookie.split(".");
    if (id && /^[a-f0-9-]{36}$/.test(id) && proof && /^[a-f0-9]{64}$/.test(proof)
        && timingSafeEqual(Buffer.from(proof), Buffer.from(signature(id)))) {
      return { id, email: null };
    }
  } else if (supabaseConfigured() && !directGoogle()) {
    // getClaims verifies the session JWT locally with the project's signing keys (and falls back to the
    // Auth server for legacy symmetric keys), so the dashboard's frequent refreshes avoid a network round trip.
    const { data } = await (await supabaseAuth()).auth.getClaims();
    const claims = data?.claims;
    if (claims?.sub) return { id: claims.sub, email: typeof claims.email === "string" ? claims.email : null };
  }
  throw new HttpError(401, "Sign in to open your carts.");
}

export async function signInAdmin(email: string, password: string) {
  if (!adminAuthEnabled()) throw new HttpError(404, "Admin sign-in is unavailable.");
  const lock = runtime.cartfolioAdminLock ??= { fails: 0, until: 0 };
  if (lock.until > Date.now()) throw new HttpError(429, "Too many attempts. Wait a minute and try again.", 60);
  const normalized = email.trim().toLowerCase();
  if (!sameSecret(normalized, adminEmail()) || !sameSecret(password, adminPassword())) {
    lock.fails += 1;
    if (lock.fails >= 8) {
      lock.until = Date.now() + 60_000;
      lock.fails = 0;
    }
    throw new HttpError(401, "That email or password is incorrect.");
  }
  lock.fails = 0;
  lock.until = 0;
  const id = adminUserId(normalized);
  const payload = id + "." + Buffer.from(normalized).toString("base64url");
  const jar = await cookies();
  jar.delete(googleCookie);
  jar.set(adminCookie, payload + "." + signature("admin:" + payload), {
    httpOnly: true, maxAge: 86400 * 30, sameSite: "lax", path: "/"
  });
}

async function adminSession(): Promise<{ id: string; email: string } | null> {
  if (!adminAuthEnabled()) return null;
  const cookie = (await cookies()).get(adminCookie)?.value ?? "";
  const match = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]+)\.([a-f0-9]{64})$/.exec(cookie);
  if (!match) return null;
  const [, id, emailPart, proof] = match;
  const payload = id + "." + emailPart;
  const expected = signature("admin:" + payload);
  if (proof.length !== expected.length || !timingSafeEqual(Buffer.from(proof), Buffer.from(expected))) return null;
  const email = Buffer.from(emailPart, "base64url").toString("utf8");
  if (id !== adminUserId(email) || !sameSecret(email, adminEmail())) return null;
  return { id, email };
}

/** Returns the Google page to open. `next` is where the shopper lands after signing in. */
export async function startGoogleSignIn(next?: string) {
  const client = directGoogle();
  if (client) {
    const flow = { ...newGoogleFlow(), next: returnPath(next) };
    // Lax, not strict: Google's redirect back is a cross-site navigation and must still carry this cookie.
    (await cookies()).set(googleFlowCookie, seal("google-flow", flow, flowMinutes * 60), {
      ...cookieBase(), maxAge: flowMinutes * 60, path: "/api/auth/google"
    });
    return googleAuthorizeUrl(client, googleRedirectUri(), flow);
  }
  if (!supabaseConfigured()) throw new HttpError(503, "Google sign-in is not configured.");
  const callback = new URL("/api/auth/callback", appOrigin());
  callback.searchParams.set("next", returnPath(next));
  const { data, error } = await (await supabaseAuth()).auth.signInWithOAuth({
    provider: "google", options: { redirectTo: callback.href }
  });
  if (error || !data.url) throw new HttpError(503, "Google sign-in is unavailable.");
  return data.url;
}

/** Handles Google's redirect back and returns the path to open next. */
export async function finishGoogleSignIn(params: URLSearchParams) {
  const client = directGoogle();
  const jar = await cookies();
  const flow = unseal<{ state: string; nonce: string; verifier: string; next: string }>(
    "google-flow", jar.get(googleFlowCookie)?.value);
  const next = returnPath(flow?.next);
  const stop = (reason: "cancelled" | "expired" | "failed") => next + "?sign-in=" + reason;
  // Without this browser's own state, the redirect may belong to someone else's sign-in, so nothing here is trusted.
  if (!client || !flow || !sameSecret(params.get("state") ?? "", flow.state)) return stop("expired");
  jar.delete({ name: googleFlowCookie, path: "/api/auth/google" });
  if (params.get("error") === "access_denied") return stop("cancelled");
  const code = params.get("code");
  if (!code) return stop("failed");
  try {
    const { sub, email } = await redeemGoogleCode(client, googleRedirectUri(), code, flow);
    const lifetime = 86400 * sessionDays;
    jar.set(googleCookie, seal("google", { id: stableUserId("cartfolio-google-user:" + sub), email }, lifetime), {
      ...cookieBase(), maxAge: lifetime
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "google_sign_in_failed", reason: (error as Error).message.slice(0, 80) }));
    return stop("failed");
  }
  // An older local session would otherwise keep taking precedence over the Google account.
  jar.delete(adminCookie);
  jar.delete(demoCookie);
  return next;
}

async function googleSession() {
  if (!directGoogle()) return null;
  return unseal<{ id: string; email: string | null }>("google", (await cookies()).get(googleCookie)?.value);
}

/** Must match an authorized redirect URI of the Google OAuth client exactly. */
function googleRedirectUri() {
  return appOrigin() + "/api/auth/google/callback";
}

function cookieBase() {
  return { httpOnly: true, secure: appOrigin().startsWith("https://"), sameSite: "lax" as const, path: "/" };
}

/** Signs a small value for a cookie. `purpose` keeps one kind of cookie from being accepted as another. */
function seal(purpose: string, value: object, seconds: number) {
  const payload = Buffer.from(JSON.stringify({ ...value, expires: Date.now() + seconds * 1000 })).toString("base64url");
  return payload + "." + signature(purpose + ":" + payload);
}

function unseal<T extends object>(purpose: string, cookie = ""): T | null {
  const [payload, proof, extra] = cookie.split(".");
  if (!payload || !proof || extra !== undefined || !sameSecret(proof, signature(purpose + ":" + payload))) return null;
  const { expires, ...value } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  return expires > Date.now() ? value as T : null;
}

export async function signInDemo() {
  if (!demoMode()) throw new HttpError(404, "Demo is unavailable.");
  try { await currentUser(); return; } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 401) throw error;
  }
  const id = randomUUID();
  (await cookies()).set(demoCookie, id + "." + signature(id), {
    httpOnly: true, maxAge: 86400 * 30, sameSite: "lax", path: "/"
  });
}

export async function signOut() {
  const jar = await cookies();
  jar.delete(adminCookie);
  jar.delete(googleCookie);
  if (demoMode()) jar.delete(demoCookie);
  if (!demoMode() && supabaseConfigured() && !directGoogle()) await (await supabaseAuth()).auth.signOut({ scope: "local" });
}

export function returnPath(value?: string | null) {
  return value && /^\/pair\/[0-9a-f-]{36}$/i.test(value) ? value : "/";
}
