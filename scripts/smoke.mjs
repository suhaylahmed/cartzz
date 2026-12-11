import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";

const origin = process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000";
const extension = resolve("extension-dist/fixtures");
const screenshots = process.env.CARTFOLIO_QA_DIR;
async function until(predicate, label) {
  const deadline = Date.now() + 22000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error("Timed out waiting for " + label);
}
const context = await chromium.launchPersistentContext("", {
  channel: "chromium", headless: true, viewport: { width: 1400, height: 960 },
  args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension]
});
context.setDefaultTimeout(12000);

try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const extensionOrigin = new URL(worker.url()).origin === "null"
    ? worker.url().split("/").slice(0, 3).join("/") : new URL(worker.url()).origin;
  const web = context.pages()[0] ?? await context.newPage();
  await web.goto(origin);
  await web.getByRole("button", { name: "Open local dashboard" }).click();
  await web.getByRole("heading", { name: "Shopping carts" }).waitFor();

  const popup = await context.newPage();
  await popup.goto(extensionOrigin + "/popup.html");
  await popup.getByRole("button", { name: "Pair Chrome", exact: true }).click();
  await popup.locator("#code").filter({ hasText: /[A-F0-9]{8}/ }).waitFor();
  const code = (await popup.locator("#code").textContent()).trim();
  const opened = context.waitForEvent("page");
  await popup.getByRole("button", { name: "Open pairing page" }).click();
  const pair = await opened;
  await pair.getByLabel("Pairing code").fill(code);
  await pair.getByRole("button", { name: "Pair Chrome", exact: true }).click();
  await pair.getByRole("heading", { name: "Chrome is paired." }).waitFor();
  await popup.getByRole("switch", { name: "Myntra", checked: false }).waitFor();

  const seeds = [
    ["myntra", "Myntra", "Weekend Linen Shirt"],
    ["flipkart", "Flipkart", "Studio Desk Lamp"],
    ["amazon", "Amazon", "Pocket Notebook Set"],
    ["nykaa", "Nykaa", "Mineral Sunscreen SPF 50"]
  ];
  const itemIn = async (id, name, assertion) =>
    until(async () => {
      const response = await context.request.get(origin + "/api/dashboard");
      const cart = (await response.json()).carts?.find(cart => cart.store === id);
      const item = cart?.items.find(row => row.name === name);
      return assertion === "date" ? item?.delivery?.from && item?.delivery?.to
        : assertion === "no-date" ? item && item.delivery === null
        : assertion === "quantity" ? item?.quantity === 2 : cart?.baseline && !item;
    }, id + " " + name + " " + assertion);
  const shop = await context.newPage();
  for (const [store, label, item] of seeds) {
    await popup.getByRole("switch", { name: label, checked: false }).click();
    await popup.getByRole("switch", { name: label, checked: true }).waitFor();
    await shop.bringToFront();
    await shop.goto(origin + "/demo/" + store + "/shop");
    if (store === "myntra") {
      await shop.getByRole("button", { name: "Simulate failed add" }).click();
      const response = await context.request.get(origin + "/api/dashboard");
      assert.equal((await response.json()).carts[0].items.length, 0);
    }
    await shop.getByRole("button", { name: "Add to bag" }).first().click();
    await itemIn(store, item, "date");
    await shop.getByRole("link", { name: "Open bag" }).click();
    await shop.getByRole("button", { name: "Increase " + item }).waitFor();
    await until(async () => (await (await context.request.get(origin + "/api/dashboard")).json()).carts
      ?.find(cart => cart.store === store)?.baseline, store + " baseline");
  }
  await shop.bringToFront();
  await shop.goto(origin + "/demo/flipkart/shop");
  await shop.getByRole("button", { name: "Add to bag" }).nth(1).click();
  await itemIn("flipkart", "Compact Wireless Keyboard", "no-date");
  await shop.goto(origin + "/demo/myntra");
  await shop.getByRole("button", { name: "Increase Weekend Linen Shirt" }).click();
  await itemIn("myntra", "Weekend Linen Shirt", "quantity");
  await shop.getByRole("button", { name: "Remove Weekend Linen Shirt" }).click();
  await itemIn("myntra", "Weekend Linen Shirt", "removed");
  const history = await context.request.get(origin + "/api/history?store=myntra");
  assert.deepEqual((await history.json()).entries.map(entry => entry.kind), ["removed", "quantity", "added"]);

  await shop.goto(origin + "/demo/myntra/shop");
  await context.setOffline(true);
  await shop.getByRole("button", { name: "Add to bag" }).nth(1).click();
  await popup.getByText(/sync is offline|waiting to sync/i).waitFor();
  await context.setOffline(false);
  await popup.reload();
  await itemIn("myntra", "City Canvas Tote", "date");

  await web.bringToFront();
  await web.reload();
  await web.getByRole("button", { name: "Expand Amazon cart", exact: true }).waitFor();
  await web.getByRole("button", { name: "Expand Flipkart cart", exact: true }).click();
  await web.getByText("Estimate unavailable", { exact: true }).first().waitFor();
  if (screenshots) {
    await mkdir(screenshots, { recursive: true });
    await web.screenshot({ path: resolve(screenshots, "dashboard-desktop.png"), animations: "disabled", fullPage: true });
    await web.setViewportSize({ width: 390, height: 844 });
    await web.screenshot({ path: resolve(screenshots, "dashboard-mobile.png"), animations: "disabled" });
    assert(await web.evaluate(() => document.documentElement.scrollWidth === innerWidth), "Mobile dashboard overflows");
    await web.setViewportSize({ width: 320, height: 740 });
    assert(await web.evaluate(() => document.documentElement.scrollWidth === innerWidth), "Narrow dashboard overflows");
    await popup.setViewportSize({ width: 340, height: 440 });
    await popup.screenshot({ path: resolve(screenshots, "extension-popup.png"), animations: "disabled" });
  }
  await web.getByRole("button", { name: "Expand Nykaa cart", exact: true }).click();
  await web.getByRole("region", { name: "Nykaa" }).getByRole("button", { name: "Pause capture" }).click();
  await web.getByRole("region", { name: "Nykaa" }).getByText("Paused", { exact: true }).waitFor();
  await popup.reload();
  await popup.getByRole("switch", { name: "Nykaa", checked: false }).waitFor();
  await shop.bringToFront();
  await shop.goto(origin + "/demo/nykaa/shop");
  await shop.getByRole("button", { name: "Add to bag" }).nth(1).click();
  await new Promise(resolve => setTimeout(resolve, 850));
  const paused = await context.request.get(origin + "/api/dashboard");
  assert.deepEqual((await paused.json()).carts.find(cart => cart.store === "nykaa").items.map(item => item.name),
    ["Mineral Sunscreen SPF 50"]);
  await web.getByRole("navigation", { name: "Dashboard", exact: true }).getByRole("button", { name: "Settings" }).click();
  await web.getByRole("button", { name: "Delete cart data" }).click();
  await web.getByRole("button", { name: "Delete data", exact: true }).click();
  await web.getByRole("button", { name: "Connect Chrome" }).waitFor();
  const after = await context.request.get(origin + "/api/dashboard");
  assert((await after.json()).carts.every(cart => !cart.enabled && cart.items.length === 0));
  await popup.reload();
  await popup.getByRole("button", { name: "Pair Chrome", exact: true }).waitFor();
  console.log("Verified browser flow for all four sample stores, date/range/unknown, failed add, history, offline retry, pause, and deletion.");
} finally {
  await context.close();
}
