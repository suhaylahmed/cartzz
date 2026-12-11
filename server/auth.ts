import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { demoMode } from "./db";
import { HttpError } from "./repository";

const runtime = globalThis as typeof globalThis & { cartfolioDemoSecret?: string };
const demoCookie = "cartfolio-demo";

function signature(user: string) {
  const secret = process.env.CARTFOLIO_DEMO_SECRET ||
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
  if (demoMode()) {
    const cookie = (await cookies()).get(demoCookie)?.value ?? "";
    const [id, proof] = cookie.split(".");
    if (id && /^[a-f0-9-]{36}$/.test(id) && proof && /^[a-f0-9]{64}$/.test(proof)
        && timingSafeEqual(Buffer.from(proof), Buffer.from(signature(id)))) {
      return { id, email: null };
    }
  } else {
    // getClaims verifies the session JWT locally with the project's signing keys (and falls back to the
    // Auth server for legacy symmetric keys), so the dashboard's frequent refreshes avoid a network round trip.
    const { data } = await (await supabaseAuth()).auth.getClaims();
    const claims = data?.claims;
    if (claims?.sub) return { id: claims.sub, email: typeof claims.email === "string" ? claims.email : null };
  }
  throw new HttpError(401, "Sign in to open your carts.");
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
  if (demoMode()) (await cookies()).delete(demoCookie);
  else await (await supabaseAuth()).auth.signOut({ scope: "local" });
}

export function returnPath(value?: string | null) {
  return value && /^\/pair\/[0-9a-f-]{36}$/i.test(value) ? value : "/";
}
