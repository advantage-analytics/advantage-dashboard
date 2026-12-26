// The page while it loads, for scripts/eyes-on/capture.mjs: its settled
// screenshot shows what a page became, never the skeleton it came from.

/** Longest to wait for a skeleton to show, then for the page to replace it. */
const LOAD_TIMEOUT = 20_000;
/** With no skeleton for this long after one was seen, the page is in. */
const QUIET_MS = 1_500;
/** A page that shows none at all is given this long after it has loaded. */
const NONE_MS = 1_500;

/** How many skeleton bars are on screen. Runs in the page. */
function barsOnScreen() {
  return [...document.querySelectorAll("[data-pending-bar]")].filter((bar) => {
    const box = bar.getBoundingClientRect();
    return (
      box.width > 0 &&
      box.height > 0 &&
      box.top < innerHeight &&
      box.bottom > 0 &&
      bar.checkVisibility()
    );
  }).length;
}

/**
 * Open `url` in `page` and screenshot it as it loads. A page can go through
 * more than one skeleton (the route's, then a tab's), so every change is
 * shot and the fullest one kept. Returns the PNG and how many bars it shows,
 * or null when no skeleton was on screen long enough to be seen.
 */
export async function loadingFrame(page, url) {
  await page.goto(url, { waitUntil: "commit", timeout: 90_000 });
  const count = () => page.evaluate(barsOnScreen).catch(() => 0);
  const deadline = Date.now() + LOAD_TIMEOUT;
  let loaded = false;
  page
    .waitForLoadState("load", { timeout: LOAD_TIMEOUT })
    .then(() => (loaded = true))
    .catch(() => {});
  let best = null;
  let lastShot = 0;
  let quietSince = 0;
  while (Date.now() < deadline) {
    const before = await count();
    if (before === 0) {
      if (loaded || best) quietSince ||= Date.now();
      if (quietSince && Date.now() - quietSince > (best ? QUIET_MS : NONE_MS))
        break;
      await page.waitForTimeout(25);
      continue;
    }
    quietSince = 0;
    if (before !== lastShot) {
      const png = await page.screenshot({ animations: "allow" });
      // The page may have landed while the picture was taken: what is left
      // afterwards is the least it can be showing.
      const bars = Math.min(before, await count());
      lastShot = before;
      if (bars > (best?.bars ?? 0)) best = { png, bars };
    } else await page.waitForTimeout(25);
  }
  return best;
}
