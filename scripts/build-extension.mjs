import { build } from "esbuild";
import { copyFile, cp, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { storeIds, storePermissionPatterns } from "../lib/cart.ts";
import { defaultWebStores, webPermissionPatterns } from "../lib/web-stores.ts";

const production = process.argv.includes("--production");
const fixtures = process.argv.includes("--fixtures");
const localPilot = !production && !fixtures;
const version = "0.7.18";
if (production && fixtures) throw new Error("Select either production or fixtures.");
const origin = new URL(process.env.CARTFOLIO_ORIGIN || "http://127.0.0.1:3000");
if (origin.pathname !== "/" || origin.search || origin.hash || origin.username || origin.password) {
  throw new Error("CARTFOLIO_ORIGIN must be an origin without a path or credentials.");
}
if (production ? origin.protocol !== "https:" || !!origin.port
  : origin.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(origin.hostname)) {
  throw new Error("Use a public HTTPS origin for production or a loopback HTTP origin for the demo.");
}
// Keep the original unpacked directory so an installed pilot can reload and keep its pairing.
const output = resolve(process.env.CARTFOLIO_EXTENSION_DIR || "extension-dist/" + (production ? "production" : fixtures ? "fixtures" : "demo"));
await mkdir(output, { recursive: true });
const storePermissions = fixtures ? [] : [...new Set([
  ...storeIds.flatMap(storePermissionPatterns), ...defaultWebStores.flatMap(webPermissionPatterns)
])];
const manifest = {
  manifest_version: 3, version, minimum_chrome_version: "120", incognito: "not_allowed",
  name: fixtures ? "Cartzz Fixtures" : "Cartzz",
  description: "View your shopping carts, cart history and retailer delivery estimates in one dashboard.",
  action: { default_title: "Cartzz", default_popup: "popup.html", default_icon: { 16: "icon-16.png", 48: "icon-48.png" } },
  icons: { 16: "icon-16.png", 48: "icon-48.png", 128: "icon.png" },
  background: { service_worker: "worker.js", type: "module" },
  permissions: ["storage", "scripting", "alarms"],
  host_permissions: [origin.protocol + "//" + origin.hostname + "/*", ...storePermissions, ...(localPilot ? ["https://*/*"] : [])],
  // The store build asks for broader access when the shopper turns on new-store prompts.
  ...(production ? { homepage_url: origin.origin, optional_host_permissions: ["https://*/*"] } : {}),
  ...(localPilot ? { commands: { "enable-amazon-india": {
    suggested_key: { default: "Ctrl+Shift+Y" }, description: "Enable Amazon cart capture"
  } } } : {})
};
const define = {
  __APP_ORIGIN__: JSON.stringify(origin.origin),
  __DEMO__: JSON.stringify(fixtures),
  __LOCAL_PILOT__: JSON.stringify(localPilot),
  __CARTFOLIO_VERSION__: JSON.stringify(version)
};
await Promise.all([
  build({ entryPoints: ["extension/worker.ts", "extension/popup.ts"], outdir: output,
    bundle: true, format: "esm", platform: "browser", target: "chrome120", minify: production, define }),
  build({ entryPoints: ["extension/content.ts", "extension/reader-shim.ts", "extension/store-discovery.ts"], outdir: output,
    bundle: true, format: "iife", platform: "browser", target: "chrome120", minify: production, define }),
  ...["popup.html", "popup.css"].map(file => copyFile("extension/" + file, resolve(output, file))),
  cp("public/retailers", resolve(output, "retailers"), { recursive: true }),
  copyFile("public/brand/wordmark.svg", resolve(output, "wordmark.svg")),
  copyFile("app/theme.css", resolve(output, "theme.css")),
  copyFile("node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2", resolve(output, "inter-latin-wght-normal.woff2")),
  copyFile("node_modules/@fontsource-variable/inter/LICENSE", resolve(output, "Inter-OFL.txt")),
  ...[16, 48, 128].map(size => {
    const padded = production && size === 128;
    const icon = sharp(size === 16 ? "extension/icon-16.svg" : "extension/icon.svg").resize(padded ? 96 : size);
    if (padded) icon.extend({ top: 16, bottom: 16, left: 16, right: 16, background: "#00000000" });
    return icon.png().toFile(resolve(output, size === 128 ? "icon.png" : "icon-" + size + ".png"));
  })
]);
// Last, because a running local pilot reloads itself as soon as it sees a new version here.
await writeFile(resolve(output, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log("Extension built at " + output);
