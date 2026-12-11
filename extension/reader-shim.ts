import { cartReaderStore } from "./config";

// Some cart pages wait on requestAnimationFrame before rendering their items. Chrome
// does not run those frames in inactive tabs.
// While the tab is hidden, animation frame callbacks run from a message channel instead, which
// background timer throttling does not slow down. Visible tabs keep native frames.
const context = globalThis as typeof globalThis & { cartfolioFrames?: true };
if (!context.cartfolioFrames && cartReaderStore(location.href)) {
  context.cartfolioFrames = true;
  const request = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  const channel = new MessageChannel();
  const cancelled = new Set<number>();
  let queue: [number, FrameRequestCallback][] = [];
  let scheduled = false;
  let next = 0;
  // Rendering the cart needs a handful of frames. Past this budget (for example an animation that
  // keeps requesting frames), frames fall back to a timer, which a hidden tab runs about once a second.
  let budget = 600;
  const run = () => {
    scheduled = false;
    const now = performance.now();
    const batch = queue;
    queue = [];
    for (const [id, callback] of batch) if (!cancelled.delete(id)) callback(now);
  };
  channel.port1.onmessage = run;
  window.requestAnimationFrame = callback => {
    if (!document.hidden) return request(callback);
    // Negative IDs never collide with the browser's own positive frame IDs.
    const id = --next;
    queue.push([id, callback]);
    if (!scheduled) {
      scheduled = true;
      if (budget > 0) {
        budget--;
        channel.port2.postMessage(0);
      } else setTimeout(run, 16);
    }
    return id;
  };
  window.cancelAnimationFrame = id => {
    if (id >= 0) cancel(id);
    else cancelled.add(id);
  };
}
