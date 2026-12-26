import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

test("a retailer click in an invalidated extension context stops the old content script", async () => {
  const { outputFiles } = await build({
    entryPoints: ["extension/content.ts"], bundle: true, write: false, format: "iife",
    define: { __DEMO__: "false", __LOCAL_PILOT__: "true", __APP_ORIGIN__: '"http://127.0.0.1:3000"', __CARTFOLIO_VERSION__: '"test"' },
  });
  class Button {
    innerText = "Add to Bag";
    parentElement = null;
    getClientRects() { return [{}]; }
    getAttribute() { return null; }
    closest() { return null; }
    matches() { return false; }
  }
  let click: ((event: object) => void) | undefined;
  let signal: AbortSignal | undefined;
  let disconnected = false;
  let sends = 0;
  const timers = new Set<number>();
  let nextTimer = 0;
  runInNewContext(outputFiles[0].text, {
    Error, URL, AbortController, performance,
    Element: Button, HTMLElement: Button, HTMLAnchorElement: class {},
    location: new URL("https://www.myntra.com/shirts"),
    document: {
      querySelectorAll: () => [],
      addEventListener(type: string, callback: (event: object) => void, options?: { signal: AbortSignal }) {
        if (type === "click") { click = callback; signal = options?.signal; }
      },
    },
    window: { addEventListener() {} },
    getComputedStyle: () => ({ visibility: "visible" }),
    MutationObserver: class { observe() {} disconnect() { disconnected = true; } },
    setTimeout() { timers.add(++nextTimer); return nextTimer; },
    clearTimeout(id: number) { timers.delete(id); },
    chrome: { runtime: {
      id: "old-context",
      sendMessage() { sends++; throw new Error("Extension context invalidated."); },
      onMessage: { addListener() {}, removeListener() {} },
    } },
  });
  assert(click);
  assert.doesNotThrow(() => click!({ isTrusted: true, target: new Button() }));
  assert.equal(sends, 1);
  assert.equal(signal?.aborted, true);
  assert.equal(disconnected, true);
  assert.equal(timers.size, 0);
});
