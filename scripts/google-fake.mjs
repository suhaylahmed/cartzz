// Loaded into the test server by google-smoke.mjs. Answers Google's token endpoint the way Google does: it checks the
// client, the redirect URI and the PKCE verifier. The test's fake account page packs what it needs into the code.
import { createHash } from "node:crypto";

const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (String(input instanceof Request ? input.url : input) !== "https://oauth2.googleapis.com/token") return real(input, init);
  const form = new URLSearchParams(String(init.body));
  const refuse = error => Response.json({ error }, { status: error === "invalid_client" ? 401 : 400 });
  if (form.get("client_id") !== "test-client" || form.get("client_secret") !== "test-client-secret") return refuse("invalid_client");
  const { sub, email, nonce, challenge, redirect } = JSON.parse(Buffer.from(form.get("code"), "base64url").toString());
  if (form.get("grant_type") !== "authorization_code" || form.get("redirect_uri") !== redirect
    || createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") !== challenge) return refuse("invalid_grant");
  const claims = { iss: "https://accounts.google.com", aud: "test-client", sub, email, email_verified: true, nonce,
    exp: Math.floor(Date.now() / 1000) + 3600 };
  return Response.json({ access_token: "unused", id_token: "e30." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".sig" });
};
