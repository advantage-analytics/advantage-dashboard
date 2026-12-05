// Preloaded into `next start` by measure.mjs (NODE_OPTIONS --import): appends
// one character to SPEED_FETCH_LOG per request the server makes to Supabase,
// so a page's database cost is counted rather than guessed. Nothing about the
// request is recorded, only that there was one.
import { appendFileSync } from "node:fs";

const log = process.env.SPEED_FETCH_LOG;
const host = (() => {
  try {
    return new URL(process.env.SPEED_FETCH_HOST).host;
  } catch {
    return null;
  }
})();

if (log && host) {
  const real = globalThis.fetch;
  globalThis.fetch = function countedFetch(input, init) {
    try {
      const url = typeof input === "string" ? input : (input?.url ?? input);
      if (new URL(String(url)).host === host) appendFileSync(log, ".");
    } catch {
      // Counting must never change what the app does.
    }
    return real.call(this, input, init);
  };
}
