import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { googleAuthorizeUrl, googleIdentity, newGoogleFlow } from "../server/google";

const now = Date.UTC(2026, 11, 25);
const valid = { iss: "https://accounts.google.com", aud: "client", nonce: "n", sub: "1234567890",
  email: "Shopper@Example.com", email_verified: true, exp: now / 1000 + 3600 };
const token = (claims: unknown) => ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");
const read = (changes: object) => googleIdentity(token({ ...valid, ...changes }), "client", "n", now);

test("asks Google for the least it needs, with a fresh state, nonce and PKCE challenge", () => {
  const flow = newGoogleFlow();
  assert.notDeepEqual(flow, newGoogleFlow());
  const url = new URL(googleAuthorizeUrl({ id: "client", secret: "hidden" }, "http://127.0.0.1:3000/api/auth/google/callback", flow));
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("scope"), "openid email");
  assert.equal(url.searchParams.get("state"), flow.state);
  assert.equal(url.searchParams.get("nonce"), flow.nonce);
  assert.equal(url.searchParams.get("code_challenge"), createHash("sha256").update(flow.verifier).digest("base64url"));
  assert.ok(!url.href.includes("hidden") && !url.href.includes(flow.verifier));
});

test("accepts a valid identity and keeps only a verified email", () => {
  assert.deepEqual(read({}), { sub: "1234567890", email: "shopper@example.com" });
  assert.equal(read({ email_verified: false }).email, null);
});

test("rejects identities issued by, for or at the wrong place or time", () => {
  assert.throws(() => read({ iss: "https://evil.example" }), /wrong_issuer/);
  assert.throws(() => read({ aud: "another-app" }), /wrong_audience/);
  assert.throws(() => read({ nonce: "replayed" }), /wrong_nonce/);
  assert.throws(() => read({ nonce: undefined }), /wrong_nonce/);
  assert.throws(() => read({ exp: now / 1000 - 3600 }), /expired_token/);
  assert.throws(() => read({ sub: "" }), /invalid_token/);
  for (const broken of ["", "a.b.c", token(null)]) assert.throws(() => googleIdentity(broken, "client", "n", now), /invalid_token/);
});
