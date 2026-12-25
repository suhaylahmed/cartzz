// Walks through Google sign-in in a real browser against a stand-in for Google. Uses its own port and a temporary
// database, so it never touches the real dashboard data.  Run:  node scripts/google-smoke.mjs [screenshot-dir]
// CARTFOLIO_TEST_PORT picks another port, and CARTFOLIO_TEST_PARTS=main,demo,secret,off runs only some parts.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const shots = process.argv[2];
const port = Number(process.env.CARTFOLIO_TEST_PORT ?? 3093);
const parts = process.env.CARTFOLIO_TEST_PARTS?.split(",");
const origin = "http://127.0.0.1:" + port;
const digest = input => createHash("sha256").update(input).digest("hex");
const shopper = { sub: "1001", email: "shopper@example.com" };
const friend = { sub: "2002", email: "friend@example.com" };

async function withServer(part, changes, run) {
  if (parts && !parts.includes(part)) return;
  const data = await mkdtemp(join(tmpdir(), "cartfolio-google-"));
  const env = { ...process.env, CARTFOLIO_DEMO: "0", CARTFOLIO_FIXTURES: "0", CARTFOLIO_ADMIN: "1", CARTFOLIO_ADMIN_EMAIL: "admin@test.local",
    CARTFOLIO_ADMIN_PASSWORD: "test-password", CARTFOLIO_DEMO_DATA: join(data, "db"), CARTFOLIO_SESSION_SECRET: randomBytes(32).toString("hex"),
    DATABASE_URL: "", NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "", NEXT_PUBLIC_APP_ORIGIN: origin,
    NEXT_TELEMETRY_DISABLED: "1", GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "test-client-secret",
    NODE_OPTIONS: "--import=" + pathToFileURL(resolve("scripts/google-fake.mjs")).href, ...changes };
  const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", String(port), "--webpack"],
    { env, stdio: ["ignore", "ignore", "inherit"] });
  const stopped = new Promise(done => app.once("exit", done));
  const browser = await chromium.launch({ headless: true });
  try {
    for (let n = 0; n < 240 && !(await fetch(origin + "/api/health").then(r => r.ok, () => false)); n++) {
      assert.equal(app.exitCode, null, "Test server stopped");
      await new Promise(done => setTimeout(done, 500));
    }
    await run(browser);
  } finally {
    await browser.close();
    app.kill();
    await stopped;
    await rm(data, { recursive: true, force: true });
  }
}

/** A browser whose accounts.google.com is a page with one link per outcome, so returning is a real cross-site click. */
async function visitor(browser, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", ...options });
  await context.route("https://accounts.google.com/**", route => {
    const ask = new URL(route.request().url()).searchParams;
    const back = values => {
      const url = new URL(ask.get("redirect_uri"));
      for (const [key, value] of Object.entries({ state: ask.get("state"), ...values })) url.searchParams.set(key, value);
      return url.href.replaceAll("&", "&amp;");
    };
    const code = changes => Buffer.from(JSON.stringify({ nonce: ask.get("nonce"), challenge: ask.get("code_challenge"),
      redirect: ask.get("redirect_uri"), ...changes })).toString("base64url");
    const links = { shopper: back({ code: code(shopper) }), friend: back({ code: code(friend) }), cancel: back({ error: "access_denied" }),
      forged: back({ code: code(shopper), state: "forged" }), replayed: back({ code: code({ ...shopper, nonce: "old" }) }),
      stolen: back({ code: code({ ...shopper, challenge: "other" }) }) };
    return route.fulfill({ contentType: "text/html",
      body: Object.entries(links).map(([id, href]) => `<p><a id="${id}" href="${href}">${id}</a></p>`).join("") });
  });
  const page = await context.newPage();
  const api = (path, data) => context.request.fetch(origin + "/api/" + path, data
    ? { method: "POST", data, headers: { origin } } : {});
  const google = () => page.getByRole("button", { name: "Continue with Google" });
  const choose = async outcome => {
    await google().click();
    await page.waitForURL("https://accounts.google.com/**");
    await page.click("#" + outcome);
    await page.waitForURL(origin + "/**");
  };
  const cookie = async name => (await context.cookies()).find(cookie => cookie.name === name);
  return { context, page, api, google, choose, cookie };
}

const signedInAs = async ({ api }) => {
  const response = await api("dashboard");
  return response.ok() ? (await response.json()).email : response.status();
};
const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, name + ".png") }); };

await withServer("main", {}, async browser => {
  const user = await visitor(browser);
  const { page, api, choose, google, cookie } = user;
  await page.goto(origin);
  await google().waitFor();
  assert.equal(await page.getByRole("textbox", { name: "Password" }).isVisible(), false, "Admin form starts closed");
  await shot(page, "landing");

  for (const [outcome, message] of [["cancel", "was cancelled"], ["forged", "expired"], ["replayed", "didn’t finish"], ["stolen", "didn’t finish"]]) {
    await choose(outcome);
    await page.getByRole("alert").filter({ hasText: message }).waitFor();
    assert.equal(page.url(), origin + "/", "The reason is removed from the address");
    assert.equal(await signedInAs(user), 401, outcome + " must not sign in");
    if (outcome === "cancel") await shot(page, "cancelled");
  }
  console.log("ok  cancelled, forged, replayed and stolen responses are refused with a message");

  // The admin session is checked first, so Google sign-in has to replace it.
  assert.equal((await api("auth/admin", { email: "admin@test.local", password: "test-password" })).status(), 200);
  assert.equal(await signedInAs(user), "admin@test.local");
  const { url } = await (await api("auth/google", {})).json();
  await page.goto(url);
  const accepted = await page.getAttribute("#shopper", "href");
  await page.click("#shopper");
  await page.waitForURL(origin + "/");
  assert.equal(await signedInAs(user), shopper.email);
  const session = await cookie("cartfolio-google");
  assert.ok(session.httpOnly && session.sameSite === "Lax" && session.expires > Date.now() / 1000 + 86400 * 29);
  assert.equal(await cookie("cartfolio-admin"), undefined);
  assert.equal(await cookie("cartfolio-google-flow"), undefined);
  await page.getByRole("button", { name: /settings/i }).first().click();
  await page.getByText(shopper.email).first().waitFor();
  await shot(page, "signed-in");
  console.log("ok  signs in, replaces the admin session and shows the Google email");

  await page.goto(accepted);
  await page.getByRole("alert").filter({ hasText: "expired" }).waitFor();
  console.log("ok  a used callback link can't be used again");

  const token = randomBytes(32).toString("hex");
  const pairing = await user.context.request.post(origin + "/api/extension/pair", {
    data: { tokenDigest: digest(token), codeDigest: digest("ABCDEF12") }, headers: { origin: "chrome-extension://" + "a".repeat(32) } });
  const { id } = await pairing.json();
  assert.equal((await api("auth/sign-out", {})).status(), 200);
  assert.equal(await signedInAs(user), 401);
  await page.goto(origin + "/pair/" + id);
  await google().waitFor();
  await shot(page, "pair");
  await choose("cancel");
  await page.getByRole("alert").filter({ hasText: "was cancelled" }).waitFor();
  assert.equal(page.url(), origin + "/pair/" + id);
  await choose("shopper");
  assert.equal(page.url(), origin + "/pair/" + id);
  await page.getByLabel("Pairing code").fill("ABCDEF12");
  await page.getByRole("button", { name: "Pair Chrome" }).click();
  await page.getByText("Chrome is paired.").waitFor();
  console.log("ok  signing in from a pairing link returns to it and pairs");

  const device = async visit => (await (await visit.api("dashboard")).json()).device;
  assert.ok(await device(user));
  const other = await visitor(browser);
  await other.page.goto(origin);
  await other.choose("friend");
  assert.equal(await signedInAs(other), friend.email);
  assert.equal(await device(other), null, "Another Google account sees none of it");
  const again = await visitor(browser);
  await again.page.goto(origin);
  await again.choose("shopper");
  assert.ok(await device(again), "The same Google account opens the same data in another browser");
  console.log("ok  each Google account keeps its own data across browsers");

  const { value } = await other.cookie("cartfolio-google");
  const [payload, proof] = value.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url")), id: randomUUID() })).toString("base64url");
  for (const fake of [forged + "." + proof, payload, payload + "." + "0".repeat(64), "%", ""]) {
    await other.context.addCookies([{ name: "cartfolio-google", value: fake, url: origin }]);
    assert.equal(await signedInAs(other), 401, "Tampered session accepted");
  }
  const foreign = await other.context.request.post(origin + "/api/auth/google", { data: {}, headers: { origin: "https://evil.example" } });
  assert.equal(foreign.status(), 403);
  const outside = await (await other.api("auth/google", { next: "//evil.example" })).json();
  await other.page.goto(outside.url);
  await other.page.click("#friend");
  await other.page.waitForURL(origin + "/");
  console.log("ok  refuses tampered sessions, other sites and outside return addresses");

  await page.goto(origin);
  await api("auth/sign-out", {});
  await page.goto(origin);
  await page.getByText("Use the admin account instead").click();
  await page.getByRole("textbox", { name: "Password" }).fill("test-password");
  await page.locator("#admin-email").fill("admin@test.local");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector("#admin-login"));
  assert.equal(await signedInAs(user), "admin@test.local");
  console.log("ok  admin sign-in still works");

  const phone = await visitor(browser, { viewport: { width: 375, height: 812 } });
  await phone.page.goto(origin);
  await phone.google().waitFor();
  assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "No sideways scrolling on a phone");
  await shot(phone.page, "landing-phone");
});

await withServer("demo", { CARTFOLIO_DEMO: "1" }, async browser => {
  const user = await visitor(browser);
  await user.page.goto(origin);
  await user.google().waitFor();
  await user.page.getByRole("button", { name: "Open local dashboard" }).click();
  await user.page.waitForFunction(() => !document.querySelector(".lp"));
  assert.equal(await signedInAs(user), null);
  await user.page.goto((await (await user.api("auth/google", {})).json()).url);
  await user.page.click("#shopper");
  await user.page.waitForURL(origin + "/");
  assert.equal(await signedInAs(user), shopper.email);
  console.log("ok  works alongside the local demo dashboard");
});

await withServer("secret", { GOOGLE_CLIENT_SECRET: "wrong" }, async browser => {
  const user = await visitor(browser);
  await user.page.goto(origin);
  await user.choose("shopper");
  await user.page.getByRole("alert").filter({ hasText: "didn’t finish" }).waitFor();
  console.log("ok  a wrong client secret is reported, not hidden");
});

await withServer("off", { GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" }, async browser => {
  const user = await visitor(browser);
  await user.page.goto(origin);
  await user.page.getByRole("textbox", { name: "Password" }).waitFor();
  assert.equal(await user.google().count(), 0);
  assert.equal((await user.api("auth/google", {})).status(), 503);
  console.log("ok  without credentials the page is as before");
});
console.log("Google sign-in passed.");
