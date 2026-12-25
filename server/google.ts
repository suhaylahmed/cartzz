import { createHash, randomBytes } from "node:crypto";

// Google's OpenID Connect endpoints: https://accounts.google.com/.well-known/openid-configuration
const authorizeEndpoint = "https://accounts.google.com/o/oauth2/v2/auth";
const tokenEndpoint = "https://oauth2.googleapis.com/token";
const issuers = ["https://accounts.google.com", "accounts.google.com"];
const clockSkew = 60;

export type GoogleClient = { id: string; secret: string };
export type GoogleFlow = { state: string; nonce: string; verifier: string };
export type GoogleIdentity = { sub: string; email: string | null };

export function googleClient(): GoogleClient | null {
  const id = process.env.GOOGLE_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  return id && secret ? { id, secret } : null;
}

export function newGoogleFlow(): GoogleFlow {
  const random = () => randomBytes(32).toString("base64url");
  return { state: random(), nonce: random(), verifier: random() };
}

export function googleAuthorizeUrl(client: GoogleClient, redirectUri: string, flow: GoogleFlow) {
  const url = new URL(authorizeEndpoint);
  url.search = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email",
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"),
    code_challenge_method: "S256",
    prompt: "select_account"
  }).toString();
  return url.href;
}

/** Trades the one-time code for the shopper's identity. Google's access token is discarded: sign-in is all we need. */
export async function redeemGoogleCode(client: GoogleClient, redirectUri: string, code: string, flow: GoogleFlow) {
  const response = await fetch(tokenEndpoint, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code", code, redirect_uri: redirectUri,
      client_id: client.id, client_secret: client.secret, code_verifier: flow.verifier
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000)
  });
  const result = await response.json().catch(() => null) as { id_token?: unknown; error?: unknown } | null;
  if (!response.ok || typeof result?.id_token !== "string") {
    // For example invalid_client (wrong secret) or invalid_grant (expired code). Never includes the code itself.
    const reason = typeof result?.error === "string" && /^[a-z_]{1,40}$/.test(result.error) ? result.error : "http_" + response.status;
    throw new Error(reason);
  }
  return googleIdentity(result.id_token, client.id, flow.nonce);
}

/**
 * Checks the ID token's claims. It comes straight from Google's token endpoint over TLS, which OpenID Connect
 * (Core 3.1.3.7) accepts in place of checking the signature. Never pass a token received from a browser.
 */
export function googleIdentity(idToken: string, clientId: string, nonce: string, now = Date.now()): GoogleIdentity {
  let claims: Record<string, unknown> | null;
  try { claims = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")); }
  catch { throw new Error("invalid_token"); }
  if (!claims || typeof claims !== "object") throw new Error("invalid_token");
  if (!issuers.includes(claims.iss as string)) throw new Error("wrong_issuer");
  if (claims.aud !== clientId) throw new Error("wrong_audience");
  if (claims.nonce !== nonce) throw new Error("wrong_nonce");
  if (typeof claims.exp !== "number" || claims.exp + clockSkew < now / 1000) throw new Error("expired_token");
  if (typeof claims.sub !== "string" || !/^[\x21-\x7e]{1,255}$/.test(claims.sub)) throw new Error("invalid_token");
  const email = claims.email_verified === true && typeof claims.email === "string" ? claims.email.toLowerCase() : null;
  return { sub: claims.sub, email };
}
